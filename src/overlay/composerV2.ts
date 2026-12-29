import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import {
  CompositionResult,
  fixMp4Duration,
  fixWebmDuration,
  getSupportedMimeType,
  isMp4Blob,
} from './composer';
import { AtomicBackpressureController, TimestampMapper } from './synchronizer';
import {
  calculateCropRect,
  computeTargetBitrate,
  createBrandingCanvas,
  createScaledCaptionCanvas,
  getExportDimensions,
  getSplitLayoutRects,
  selectSupportedH264Config,
} from './renderMath';
import { ensureArchivoFontLoaded } from '../shared/archivoFont';
import { ExportFps, ExportResolution, RenderCompositionOptions } from '../shared/types';
import { findActiveAiCaption } from '../ai/captionSegmenter';
import { renderAiCaptionCanvas } from './aiCaptionRenderer';
import {
  analyzeAudioLoudness,
  applyNormalizationWithLimiter,
  computeNormalizationGain,
} from './audioProcessing';

export class UnsupportedEncoderConfigError extends Error {
  public readonly requestedResolution: ExportResolution;
  public readonly requestedFps: ExportFps;
  public readonly width: number;
  public readonly height: number;

  constructor(
    message: string,
    requestedResolution: ExportResolution,
    requestedFps: ExportFps,
    width: number,
    height: number
  ) {
    super(message);
    this.name = 'UnsupportedEncoderConfigError';
    this.requestedResolution = requestedResolution;
    this.requestedFps = requestedFps;
    this.width = width;
    this.height = height;
  }
}

export interface CanvasEncodeRunnerOptions {
  sourceBlob: Blob;
  canvas: HTMLCanvasElement;
  drawFrame: (sourceVideo: HTMLVideoElement, frameTimeSeconds?: number) => void;
  width: number;
  height: number;
  fps: ExportFps;
  bitrate: number;
  resolution: ExportResolution;
  trimStart?: number;
  trimEnd?: number;
  durationHintSeconds?: number;
  isDirectElement?: boolean;
  onProgress?: (progress: number) => void;
  captureThumbnail?: boolean;
  signal?: AbortSignal;
  normalizeAudio?: boolean;
}

/**
 * Shared WebCodecs + mp4-muxer (with MediaRecorder fallback) encoding runner.
 * Used by both composerV2.ts and remaster.ts so A/V sync, backpressure,
 * codec probing, and cleanup are never duplicated.
 */
export async function encodeCanvasStreamToMp4(
  runnerOpts: CanvasEncodeRunnerOptions
): Promise<CompositionResult> {
  const {
    sourceBlob,
    canvas,
    drawFrame,
    width,
    height,
    fps,
    bitrate,
    resolution,
    isDirectElement = false,
    onProgress,
    captureThumbnail = false,
    signal,
  } = runnerOpts;

  onProgress?.(5);

  const h264Support = await selectSupportedH264Config(width, height, fps, bitrate);
  if (!h264Support.supported && resolution === '2k') {
    throw new UnsupportedEncoderConfigError(
      h264Support.reason || `2K QHD (${width}×${height} @ ${fps} FPS) is not supported by your browser/GPU encoder.`,
      resolution,
      fps,
      width,
      height
    );
  }

  const sourceVideo = document.createElement('video');
  sourceVideo.muted = false;
  sourceVideo.volume = 1.0;
  sourceVideo.playsInline = true;
  sourceVideo.preload = 'auto';
  sourceVideo.style.position = 'fixed';
  sourceVideo.style.bottom = '0px';
  sourceVideo.style.right = '0px';
  sourceVideo.style.width = '320px';
  sourceVideo.style.height = '180px';
  sourceVideo.style.opacity = '0.02';
  sourceVideo.style.pointerEvents = 'none';
  sourceVideo.style.zIndex = '-1';

  const sourceBlobUrl = URL.createObjectURL(sourceBlob);
  sourceVideo.src = sourceBlobUrl;
  document.body.appendChild(sourceVideo);

  let renderAudioContext: AudioContext | null = null;
  let audioTrack: MediaStreamTrack | null = null;
  let decodedAudioBuffer: AudioBuffer | null = null;
  let muxer: Muxer<ArrayBufferTarget> | null = null;
  let videoEncoder: VideoEncoder | null = null;
  let audioEncoder: AudioEncoder | null = null;
  let audioProcessorReader: any = null;
  let isAudioProcessing = false;
  let backpressure: AtomicBackpressureController | null = null;
  let canvasStream: MediaStream | null = null;
  let masterRecorder: MediaRecorder | null = null;
  let previousVideoFrame: VideoFrame | null = null;

  try {
    await new Promise<void>((resolve, reject) => {
      sourceVideo.onloadedmetadata = () => resolve();
      sourceVideo.onerror = () => reject(new Error('Failed to load source video metadata'));
      setTimeout(() => resolve(), 3000);
    });

    const rawDur = sourceVideo.duration;
    const rawDuration =
      typeof rawDur === 'number' && isFinite(rawDur) && rawDur > 0
        ? rawDur
        : typeof runnerOpts.durationHintSeconds === 'number' && runnerOpts.durationHintSeconds > 0
        ? runnerOpts.durationHintSeconds
        : 5;

    const defaultStart = isDirectElement ? 0 : Math.min(0.12, rawDuration * 0.05);
    const clipStart =
      typeof runnerOpts.trimStart === 'number' && runnerOpts.trimStart >= 0
        ? Math.min(runnerOpts.trimStart, Math.max(0, rawDuration - 0.3))
        : defaultStart;
    const clipEnd =
      typeof runnerOpts.trimEnd === 'number' && runnerOpts.trimEnd > clipStart + 0.2
        ? Math.min(runnerOpts.trimEnd, rawDuration)
        : rawDuration;
    const sourceDuration = Math.max(0.2, clipEnd - clipStart);

    try {
      renderAudioContext = new AudioContext();
      if (renderAudioContext.state === 'suspended') {
        await renderAudioContext.resume();
      }
      try {
        const rawArrayBuffer = await sourceBlob.arrayBuffer();
        decodedAudioBuffer = await renderAudioContext.decodeAudioData(rawArrayBuffer);
      } catch {
        decodedAudioBuffer = null;
      }

      if (!decodedAudioBuffer) {
        const mediaElementSource = renderAudioContext.createMediaElementSource(sourceVideo);
        const audioDest = renderAudioContext.createMediaStreamDestination();
        mediaElementSource.connect(audioDest);
        audioTrack = audioDest.stream.getAudioTracks()[0] || null;
      }
    } catch (audioErr) {
      console.warn('Clipnu ComposerV2: AudioContext routing warning:', audioErr);
    }

    const hasAudio = Boolean(decodedAudioBuffer && decodedAudioBuffer.length > 0) || Boolean(audioTrack);
    const sampleRate = decodedAudioBuffer
      ? decodedAudioBuffer.sampleRate
      : renderAudioContext
      ? renderAudioContext.sampleRate
      : 48000;
    const timestampMapper = new TimestampMapper({ targetFps: fps, expectedSampleRate: sampleRate });

    let useWebCodecs = false;
    if (h264Support.supported && h264Support.config && typeof VideoEncoder !== 'undefined') {
      try {
        muxer = new Muxer({
          target: new ArrayBufferTarget(),
          video: {
            codec: 'avc',
            width,
            height,
            frameRate: fps,
          },
          audio: hasAudio
            ? {
                codec: 'aac',
                sampleRate,
                numberOfChannels: 2,
              }
            : undefined,
          fastStart: 'in-memory',
          firstTimestampBehavior: 'offset',
        });

        videoEncoder = new VideoEncoder({
          output: (chunk, meta) => muxer!.addVideoChunk(chunk, meta),
          error: (e) => console.error('Clipnu ComposerV2: VideoEncoder error:', e),
        });
        videoEncoder.configure(h264Support.config);

        backpressure = new AtomicBackpressureController(videoEncoder, {
          highWatermark: 6,
          lowWatermark: 2,
        });

        if (hasAudio) {
          try {
            audioEncoder = new AudioEncoder({
              output: (chunk, meta) => muxer!.addAudioChunk(chunk, meta),
              error: (e) => console.error('Clipnu ComposerV2: AudioEncoder error:', e),
            });
            audioEncoder.configure({
              codec: 'mp4a.40.2',
              sampleRate,
              numberOfChannels: 2,
              bitrate: 192_000,
            });
          } catch (audioEncErr) {
            console.warn('Clipnu ComposerV2: AudioEncoder init warning:', audioEncErr);
          }
        }

        useWebCodecs = true;
      } catch (wcErr) {
        if (resolution === '2k') {
          throw new UnsupportedEncoderConfigError(
            `Failed to initialize 2K H.264 encoder (${width}×${height} @ ${fps} FPS).`,
            resolution,
            fps,
            width,
            height
          );
        }
        console.warn('Clipnu ComposerV2: WebCodecs init failed, falling back to MediaRecorder:', wcErr);
        useWebCodecs = false;
      }
    }

    if (useWebCodecs && decodedAudioBuffer) {
      sourceVideo.muted = true;
      sourceVideo.playbackRate = fps >= 50 ? 0.5 : 0.75;
    }

    const encodeDecodedAudio = () => {
      if (!decodedAudioBuffer || !audioEncoder || audioEncoder.state !== 'configured') return;
      const totalSamples = decodedAudioBuffer.length;
      const leftChannel = decodedAudioBuffer.getChannelData(0);
      const rightChannel =
        decodedAudioBuffer.numberOfChannels > 1 ? decodedAudioBuffer.getChannelData(1) : leftChannel;

      const startSample = Math.max(0, Math.min(totalSamples, Math.floor(clipStart * sampleRate)));
      const endSample = Math.max(startSample, Math.min(totalSamples, Math.ceil(clipEnd * sampleRate)));
      if (endSample <= startSample) return;

      const sampleRanges = [{ startSample, endSample }];
      let normGainLinear = 1;
      let shouldNormalize = false;
      if (runnerOpts.normalizeAudio !== false) {
        const loudness = analyzeAudioLoudness([leftChannel, rightChannel], sampleRanges);
        const plan = computeNormalizationGain(loudness);
        shouldNormalize = plan.shouldApply;
        normGainLinear = plan.gainLinear;
      }

      const CHUNK_FRAMES = 4096;
      let sampleOffset = 0;

      for (const range of sampleRanges) {
        for (let pos = range.startSample; pos < range.endSample; pos += CHUNK_FRAMES) {
          const chunkFrames = Math.min(CHUNK_FRAMES, range.endSample - pos);
          const leftChunk = new Float32Array(chunkFrames);
          const rightChunk = new Float32Array(chunkFrames);
          leftChunk.set(leftChannel.subarray(pos, pos + chunkFrames));
          rightChunk.set(rightChannel.subarray(pos, pos + chunkFrames));

          if (shouldNormalize) {
            applyNormalizationWithLimiter(leftChunk, rightChunk, normGainLinear);
          }

          const planarBuffer = new Float32Array(chunkFrames * 2);
          planarBuffer.set(leftChunk, 0);
          planarBuffer.set(rightChunk, chunkFrames);

          const { ptsUs } = timestampMapper.calculateAudioChunkPts(sampleOffset, chunkFrames, sampleRate);
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate,
            numberOfFrames: chunkFrames,
            numberOfChannels: 2,
            timestamp: ptsUs,
            data: planarBuffer,
          });
          audioEncoder.encode(audioData);
          audioData.close();
          sampleOffset += chunkFrames;
        }
      }
    };

    let liveAudioSampleOffset = 0;
    const startAudioProcessing = () => {
      if (decodedAudioBuffer) {
        encodeDecodedAudio();
        return;
      }
      if (!audioTrack || !audioEncoder || isAudioProcessing) return;
      const TrackProcessor = (window as any).MediaStreamTrackProcessor;
      if (typeof TrackProcessor !== 'undefined') {
        try {
          const processor = new TrackProcessor({ track: audioTrack });
          audioProcessorReader = processor.readable.getReader();
          isAudioProcessing = true;
          (async () => {
            try {
              while (isAudioProcessing) {
                const { done, value } = await audioProcessorReader!.read();
                if (done || !value) break;
                if (audioEncoder && audioEncoder.state === 'configured') {
                  const frames = value.numberOfFrames;
                  const sr = value.sampleRate || sampleRate;
                  const channels = Math.min(2, value.numberOfChannels || 1);
                  const { ptsUs } = timestampMapper.calculateAudioChunkPts(liveAudioSampleOffset, frames, sr);
                  const planar = new Float32Array(frames * 2);
                  const ch0 = new Float32Array(frames);
                  value.copyTo(ch0, { planeIndex: 0, format: 'f32-planar' });
                  planar.set(ch0, 0);
                  if (channels > 1) {
                    const ch1 = new Float32Array(frames);
                    value.copyTo(ch1, { planeIndex: 1, format: 'f32-planar' });
                    planar.set(ch1, frames);
                  } else {
                    planar.set(ch0, frames);
                  }
                  const normalizedAudio = new AudioData({
                    format: 'f32-planar',
                    sampleRate: sr,
                    numberOfFrames: frames,
                    numberOfChannels: 2,
                    timestamp: ptsUs,
                    data: planar,
                  });
                  audioEncoder.encode(normalizedAudio);
                  normalizedAudio.close();
                  liveAudioSampleOffset += frames;
                }
                value.close();
              }
            } catch {}
          })();
        } catch (err) {
          console.warn('Clipnu ComposerV2: Audio processor init warning:', err);
        }
      }
    };

    const chunks: Blob[] = [];
    const mimeType = getSupportedMimeType();
    if (!useWebCodecs) {
      canvasStream = canvas.captureStream(fps);
      const videoTrack = canvasStream.getVideoTracks()[0];
      const outputTracks: MediaStreamTrack[] = [videoTrack];
      if (audioTrack) outputTracks.push(audioTrack);
      const outputStream = new MediaStream(outputTracks);
      masterRecorder = new MediaRecorder(outputStream, {
        mimeType,
        videoBitsPerSecond: bitrate,
        audioBitsPerSecond: 128_000,
      });
      masterRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
    }

    let encodedFrameCount = 0;
    let lastEncodedSlot = -1;
    let pendingVideoFrames = 0;
    let isExportComplete = false;
    let encodeQueue: Promise<void> = Promise.resolve();

    const enqueueVideoFrame = (slot: number, videoFrame: VideoFrame) => {
      pendingVideoFrames++;
      encodeQueue = encodeQueue.then(async () => {
        try {
          if (!videoEncoder || videoEncoder.state !== 'configured') return;
          if (backpressure) {
            await backpressure.executeEncode(() => {
              videoEncoder!.encode(videoFrame, { keyFrame: slot % fps === 0 });
            });
          } else {
            videoEncoder.encode(videoFrame, { keyFrame: slot % fps === 0 });
          }
          encodedFrameCount++;
        } catch (vfErr) {
          console.warn('Clipnu ComposerV2: VideoFrame encode warning:', vfErr);
        } finally {
          pendingVideoFrames = Math.max(0, pendingVideoFrames - 1);
          try { videoFrame.close(); } catch {}
          if (pendingVideoFrames <= 1 && !isExportComplete && sourceVideo.paused && useWebCodecs && decodedAudioBuffer) {
            sourceVideo.play().catch(() => {});
          }
        }
      });
    };

    const emitVideoSlot = (slot: number, source: CanvasImageSource | VideoFrame) => {
      if (!videoEncoder || videoEncoder.state !== 'configured') return;
      const { ptsUs, durationUs } = timestampMapper.calculateRationalVideoPts(slot);
      try {
        const videoFrame = new VideoFrame(source, {
          timestamp: ptsUs,
          duration: durationUs,
        });
        enqueueVideoFrame(slot, videoFrame);
      } catch (vfErr) {
        console.warn('Clipnu ComposerV2: VideoFrame snapshot warning:', vfErr);
      }
    };

    const encodeNextVideoFrame = (mediaTimeSeconds: number, skipDuplicateFill: boolean = false) => {
      if (!useWebCodecs || !videoEncoder || videoEncoder.state !== 'configured') return;
      const targetSlot = timestampMapper.quantizeMediaTimeToSlot(mediaTimeSeconds);
      if (targetSlot <= lastEncodedSlot) return;

      const { ptsUs, durationUs } = timestampMapper.calculateRationalVideoPts(targetSlot);
      let incomingFrame: VideoFrame;
      try {
        incomingFrame = new VideoFrame(canvas, {
          timestamp: ptsUs,
          duration: durationUs,
        });
      } catch (vfErr) {
        console.warn('Clipnu ComposerV2: VideoFrame capture warning:', vfErr);
        return;
      }

      if (!skipDuplicateFill) {
        while (lastEncodedSlot < targetSlot - 1) {
          lastEncodedSlot++;
          emitVideoSlot(lastEncodedSlot, previousVideoFrame || incomingFrame);
        }
      }

      lastEncodedSlot = targetSlot;
      if (previousVideoFrame) {
        try { previousVideoFrame.close(); } catch {}
      }
      try {
        previousVideoFrame = incomingFrame.clone();
      } catch {
        previousVideoFrame = null;
      }
      enqueueVideoFrame(lastEncodedSlot, incomingFrame);
    };

    drawFrame(sourceVideo);

    let thumbnailDataUrl = '';
    let thumbnailCaptured = false;
    const captureThumbnailSnapshot = () => {
      if (!captureThumbnail || thumbnailCaptured) return;
      try {
        const shortSide = 270;
        const thumbW = width <= height ? shortSide : Math.round((width / height) * shortSide);
        const thumbH = height < width ? shortSide : Math.round((height / width) * shortSide);
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = thumbW;
        thumbCanvas.height = thumbH;
        const tCtx = thumbCanvas.getContext('2d');
        if (tCtx) {
          tCtx.drawImage(canvas, 0, 0, thumbW, thumbH);
          thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.88);
          thumbnailCaptured = true;
        }
      } catch {}
    };

    if (renderAudioContext && renderAudioContext.state === 'suspended') {
      try {
        await renderAudioContext.resume();
      } catch {}
    }

    if (clipStart > 0) {
      sourceVideo.currentTime = clipStart;
      await new Promise<void>((resolveSeek) => {
        if (sourceVideo.readyState >= 2 && sourceVideo.currentTime === clipStart) {
          resolveSeek();
          return;
        }
        const onSeeked = () => {
          sourceVideo.removeEventListener('seeked', onSeeked);
          resolveSeek();
        };
        sourceVideo.addEventListener('seeked', onSeeked);
        setTimeout(resolveSeek, 250);
      });
    }

    await new Promise<void>((resolve) => {
      let hasStarted = false;
      const triggerStart = () => {
        if (hasStarted) return;
        hasStarted = true;
        startAudioProcessing();
        resolve();
      };

      if (typeof (sourceVideo as any).requestVideoFrameCallback === 'function') {
        (sourceVideo as any).requestVideoFrameCallback(() => triggerStart());
      } else {
        sourceVideo.addEventListener('playing', triggerStart, { once: true });
      }

      sourceVideo.play().catch((playErr: any) => {
        if (playErr?.name === 'NotAllowedError' && !sourceVideo.muted) {
          sourceVideo.muted = true;
          sourceVideo.play().catch(() => triggerStart());
          return;
        }
        triggerStart();
      });

      setTimeout(triggerStart, 200);
    });

    if (!useWebCodecs && masterRecorder) {
      masterRecorder.start();
    }
    onProgress?.(10);

    await new Promise<void>((resolve) => {
      let isComplete = false;
      let animId: number | null = null;
      let rfcId: number | null = null;
      let safetyTimeout: any = null;
      let lastReportedProgress = 10;

      const finish = async () => {
        if (isComplete) return;
        isComplete = true;
        isExportComplete = true;
        if (animId !== null) cancelAnimationFrame(animId);
        if (rfcId !== null && typeof (sourceVideo as any).cancelVideoFrameCallback === 'function') {
          try { (sourceVideo as any).cancelVideoFrameCallback(rfcId); } catch {}
        }
        if (safetyTimeout) clearTimeout(safetyTimeout);
        sourceVideo.onended = null;

        if (!thumbnailCaptured) {
          drawFrame(sourceVideo);
          captureThumbnailSnapshot();
        }

        if (useWebCodecs && encodedFrameCount === 0 && videoEncoder && videoEncoder.state === 'configured') {
          drawFrame(sourceVideo);
          emitVideoSlot(0, canvas);
        }

        await encodeQueue;

        if (useWebCodecs && videoEncoder && videoEncoder.state === 'configured') {
          try {
            await videoEncoder.flush();
          } catch {}
          if (backpressure) {
            await backpressure.drain();
          }
        }

        resolve();
      };

      const runLoop = (_now?: DOMHighResTimeStamp, metadata?: any) => {
        if (isComplete) return;
        if (signal?.aborted) {
          finish();
          return;
        }
        if (sourceVideo.ended || (clipEnd > 0 && sourceVideo.currentTime >= clipEnd - 0.05)) {
          finish();
          return;
        }

        const mediaTime =
          metadata && typeof metadata.mediaTime === 'number' && metadata.mediaTime > 0
            ? metadata.mediaTime
            : sourceVideo.currentTime;

        drawFrame(sourceVideo, mediaTime);

        if (
          captureThumbnail &&
          !thumbnailCaptured &&
          sourceVideo.readyState >= 2 &&
          (sourceVideo.currentTime >= clipStart + 0.08 || sourceDuration <= 0.15)
        ) {
          captureThumbnailSnapshot();
        }

        encodeNextVideoFrame(Math.max(0, mediaTime - clipStart));

        if (useWebCodecs && decodedAudioBuffer && pendingVideoFrames >= 4 && !sourceVideo.paused) {
          sourceVideo.pause();
        }

        const progress = Math.min(
          95,
          Math.max(10, Math.round(((sourceVideo.currentTime - clipStart) / sourceDuration) * 90) + 5)
        );
        if (progress - lastReportedProgress >= 5) {
          lastReportedProgress = progress;
          onProgress?.(progress);
        }

        if (typeof (sourceVideo as any).requestVideoFrameCallback === 'function') {
          rfcId = (sourceVideo as any).requestVideoFrameCallback(runLoop);
        } else {
          animId = requestAnimationFrame(runLoop);
        }
      };

      sourceVideo.onended = finish;
      if (typeof (sourceVideo as any).requestVideoFrameCallback === 'function') {
        rfcId = (sourceVideo as any).requestVideoFrameCallback(runLoop);
      } else {
        animId = requestAnimationFrame(runLoop);
      }

      const effectiveRate = useWebCodecs && decodedAudioBuffer ? sourceVideo.playbackRate || 0.5 : 1;
      const timeoutMs = Math.min(360_000, Math.max(4_000, Math.round((sourceDuration / effectiveRate + 6) * 1000)));
      safetyTimeout = setTimeout(finish, timeoutMs);
    });

    if (signal?.aborted) {
      throw new DOMException('Render cancelled', 'AbortError');
    }

    onProgress?.(95);

    let masterBlob: Blob;
    if (useWebCodecs && muxer && videoEncoder) {
      isAudioProcessing = false;
      if (audioProcessorReader) {
        try { await audioProcessorReader.cancel(); } catch {}
      }
      if (videoEncoder.state === 'configured') {
        try { await videoEncoder.flush(); } catch {}
      }
      if (audioEncoder && audioEncoder.state === 'configured') {
        try { await audioEncoder.flush(); } catch {}
      }
      muxer.finalize();
      masterBlob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
    } else if (masterRecorder) {
      await new Promise<void>((res) => {
        masterRecorder!.onstop = () => res();
        try {
          if ('requestData' in masterRecorder! && masterRecorder!.state === 'recording') {
            (masterRecorder as any).requestData();
          }
          masterRecorder!.stop();
        } catch {
          res();
        }
      });
      masterBlob = new Blob(chunks, { type: masterRecorder.mimeType || mimeType });
      if (sourceDuration > 0) {
        if (masterBlob.type?.includes('mp4') || isMp4Blob(masterBlob)) {
          masterBlob = await fixMp4Duration(masterBlob, sourceDuration);
        } else {
          masterBlob = await fixWebmDuration(masterBlob, sourceDuration);
        }
      }
    } else {
      throw new Error('Encoding failed: no encoder available');
    }

    onProgress?.(100);
    return {
      highResBlob: masterBlob,
      previewBlob: masterBlob,
      thumbnailDataUrl,
      duration: sourceDuration,
    };
  } finally {
    isAudioProcessing = false;
    if (audioProcessorReader) {
      try { await audioProcessorReader.cancel(); } catch {}
      audioProcessorReader = null;
    }
    const lingeringFrame = previousVideoFrame as VideoFrame | null;
    if (lingeringFrame) {
      try { lingeringFrame.close(); } catch {}
      previousVideoFrame = null;
    }
    if (videoEncoder && videoEncoder.state !== 'closed') {
      try { videoEncoder.close(); } catch {}
    }
    videoEncoder = null;
    if (audioEncoder && audioEncoder.state !== 'closed') {
      try { audioEncoder.close(); } catch {}
    }
    audioEncoder = null;
    if (backpressure) {
      try { backpressure.abort(); } catch {}
      backpressure = null;
    }
    sourceVideo.pause();
    if (sourceVideo.parentNode) {
      sourceVideo.parentNode.removeChild(sourceVideo);
    }
    URL.revokeObjectURL(sourceBlobUrl);
    if (renderAudioContext) {
      try { renderAudioContext.close(); } catch {}
    }
    if (canvasStream) {
      canvasStream.getTracks().forEach((t) => t.stop());
    }
  }
}

/**
 * Clipki 2.0 ComposerV2: Multi-aspect-ratio (9:16, 1:1, 4:5, 16:9),
 * 1080p/2K, 30/60 FPS, quality-tiered, and creator-branding-enabled MP4 renderer.
 */
export async function renderCompositionV2(
  sourceBlob: Blob,
  options: RenderCompositionOptions,
  onProgress?: (progress: number) => void
): Promise<CompositionResult> {
  const aspectRatio = options.aspectRatio || '9:16';
  const resolution = options.resolution || '1080p';
  const fps: ExportFps = options.fps === 60 ? 60 : 30;
  const qualityPreset = options.qualityPreset || 'standard';

  const { width, height } = getExportDimensions(aspectRatio, resolution);
  const bitrate = computeTargetBitrate(qualityPreset, resolution, fps);

  if (
    (options.captionText && options.captionText.trim()) ||
    options.branding?.enabled ||
    (options.aiCaptions && options.aiCaptions.segments.length > 0)
  ) {
    try {
      await ensureArchivoFontLoaded();
    } catch {}
  }

  const masterCanvas = document.createElement('canvas');
  masterCanvas.width = width;
  masterCanvas.height = height;
  const masterCtx = masterCanvas.getContext('2d', { alpha: false })!;
  masterCtx.imageSmoothingEnabled = true;
  masterCtx.imageSmoothingQuality = 'high';

  const topFrame = options.swapOrder ? options.frame2 : options.frame1;
  const bottomFrame = options.swapOrder ? options.frame1 : options.frame2;
  const { rect1, rect2 } = getSplitLayoutRects(
    aspectRatio,
    width,
    height,
    options.splitPercent,
    options.ratio,
    Boolean(topFrame),
    Boolean(bottomFrame)
  );

  const captionCanvas = createScaledCaptionCanvas(
    options.captionText,
    options.captionColor,
    options.captionY,
    width,
    height
  );
  const brandingCanvas = createBrandingCanvas(options.branding, width, height);
  let cachedAiKey: string | null = null;
  let cachedAiCanvas: HTMLCanvasElement | null = null;

  let cachedVW = 0;
  let cachedVH = 0;
  let crop1 = null as ReturnType<typeof calculateCropRect>;
  let crop2 = null as ReturnType<typeof calculateCropRect>;

  const drawFrame = (sourceVideo: HTMLVideoElement, frameTimeSeconds?: number) => {
    const vW = sourceVideo.videoWidth || 1920;
    const vH = sourceVideo.videoHeight || 1080;
    if (vW !== cachedVW || vH !== cachedVH) {
      cachedVW = vW;
      cachedVH = vH;
      crop1 = rect1
        ? calculateCropRect(topFrame, rect1.dw, rect1.dh, vW, vH, options.isDirectElement ?? false)
        : null;
      crop2 = rect2
        ? calculateCropRect(bottomFrame, rect2.dw, rect2.dh, vW, vH, options.isDirectElement ?? false)
        : null;
    }

    if (!crop1 || !crop2) {
      masterCtx.fillStyle = '#000000';
      masterCtx.fillRect(0, 0, width, height);
    }

    if (crop1 && rect1) {
      masterCtx.drawImage(
        sourceVideo,
        crop1.sx,
        crop1.sy,
        crop1.sw,
        crop1.sh,
        rect1.dx,
        rect1.dy,
        rect1.dw,
        rect1.dh
      );
    }
    if (crop2 && rect2) {
      masterCtx.drawImage(
        sourceVideo,
        crop2.sx,
        crop2.sy,
        crop2.sw,
        crop2.sh,
        rect2.dx,
        rect2.dy,
        rect2.dw,
        rect2.dh
      );
    }
    if (captionCanvas) {
      masterCtx.drawImage(captionCanvas, 0, 0);
    }
    if (options.aiCaptions && options.aiCaptions.segments.length > 0) {
      const lookupTime =
        typeof frameTimeSeconds === 'number' && Number.isFinite(frameTimeSeconds)
          ? frameTimeSeconds
          : sourceVideo.currentTime;
      const match = findActiveAiCaption(options.aiCaptions.segments, lookupTime);
      if (match) {
        const key = `${match.segmentIndex}:${match.activeWordIndex}`;
        if (key !== cachedAiKey) {
          cachedAiKey = key;
          cachedAiCanvas = renderAiCaptionCanvas(
            match.segment,
            match.activeWordIndex,
            width,
            height,
            aspectRatio
          );
        }
        if (cachedAiCanvas) {
          masterCtx.drawImage(cachedAiCanvas, 0, 0);
        }
      }
    }
    if (brandingCanvas) {
      masterCtx.drawImage(brandingCanvas, 0, 0);
    }
  };

  return encodeCanvasStreamToMp4({
    sourceBlob,
    canvas: masterCanvas,
    drawFrame,
    width,
    height,
    fps,
    bitrate,
    resolution,
    trimStart: options.trimStart,
    trimEnd: options.trimEnd,
    durationHintSeconds: options.durationSeconds,
    isDirectElement: options.isDirectElement,
    onProgress,
    captureThumbnail: true,
    normalizeAudio: options.normalizeAudio,
  });
}
