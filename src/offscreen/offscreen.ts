import {
  ExtensionMessage,
  CaptureDiagnostics,
  RenderCompositionOptions,
  RenderDiagnostics,
} from '../shared/types';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { fixWebmDuration, fixMp4Duration } from '../shared/utils';

let currentStream: MediaStream | null = null;
let monitorAudio: HTMLAudioElement | null = null;
let audioMonitorContext: AudioContext | null = null;
let audioMonitorSource: MediaStreamAudioSourceNode | null = null;

// WebCodecs Real-time Hardware Recording State
let activeVideoProcessorReader: any = null;
let activeAudioProcessorReader: any = null;
let activeVideoEncoder: VideoEncoder | null = null;
let activeAudioEncoder: AudioEncoder | null = null;
let activeMuxer: Muxer<ArrayBufferTarget> | null = null;
let isWebCodecsRecording = false;

// MediaRecorder Fallback State
let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let recordingStartTime: number = 0;
let lastRecordedBlob: Blob | null = null;
let lastBlobUrl: string | null = null;
let selectedMimeType: string = '';
let lastRecordedDuration: number = 0;

// Shared low-latency AudioContext loopback (prevents Windows WASAPI audio starvation of YouTube Music)
function setupAudioMonitoring(stream: MediaStream) {
  try {
    if (!audioMonitorContext) {
      audioMonitorContext = new AudioContext({ latencyHint: 'playback' });
    }
    if (audioMonitorContext.state === 'suspended') {
      audioMonitorContext.resume().catch(() => {});
    }
    if (audioMonitorSource) {
      try { audioMonitorSource.disconnect(); } catch {}
    }
    audioMonitorSource = audioMonitorContext.createMediaStreamSource(stream);
    audioMonitorSource.connect(audioMonitorContext.destination);
    console.log('Clipnu Offscreen: Low-latency AudioContext shared loopback active');
  } catch (err) {
    console.warn('Clipnu Offscreen: AudioContext monitoring fallback to HTMLAudioElement:', err);
    try {
      if (!monitorAudio) {
        monitorAudio = document.createElement('audio');
        document.body.appendChild(monitorAudio);
      }
      monitorAudio.srcObject = stream;
      monitorAudio.play().catch(() => {});
    } catch {}
  }
}

function tearDownAudioMonitoring() {
  if (audioMonitorSource) {
    try { audioMonitorSource.disconnect(); } catch {}
    audioMonitorSource = null;
  }
  if (audioMonitorContext) {
    try { audioMonitorContext.close(); } catch {}
    audioMonitorContext = null;
  }
  if (monitorAudio) {
    try {
      monitorAudio.pause();
      monitorAudio.srcObject = null;
      if (monitorAudio.parentNode) {
        monitorAudio.parentNode.removeChild(monitorAudio);
      }
    } catch {}
    monitorAudio = null;
  }
}

// Step 04: Composed vertical 1080x1920 video blob in memory
let lastComposedBlob: Blob | null = null;
let lastComposedBlobUrl: string | null = null;
let isRenderCancelled = false;

// Convert Blob to sanitized data URL (application/octet-stream to prevent comma-in-codec corruption)
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        const full = reader.result;
        const commaIdx = full.lastIndexOf(',');
        const pureBase64 = commaIdx !== -1 ? full.slice(commaIdx + 1) : full;
        resolve(`data:application/octet-stream;base64,${pureBase64}`);
      } else {
        reject(new Error('FileReader did not return a string'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

// Determine best supported MediaRecorder MIME type for raw tab recording (VP8/VP9 prioritized for fast encoding without MediaRecorder latency drops)
function getTabRecordingMimeType(): string {
  const candidateTypes = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
    'video/webm;codecs=h264,opus',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];

  for (const type of candidateTypes) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
      console.log('Clipnu Offscreen: Selected tab recording MIME type:', type);
      return type;
    }
  }

  return 'video/webm';
}

// Determine best supported MediaRecorder MIME type for final 1080x1920 composition (Hardware H.264 prioritized)
function getCompositionMimeType(): string {
  const candidateTypes = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];

  for (const type of candidateTypes) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
      console.log('Clipnu Offscreen: Selected composition MIME type:', type);
      return type;
    }
  }

  return 'video/mp4';
}

function isCurrentStreamLive(): boolean {
  if (!currentStream) return false;
  const vt = currentStream.getVideoTracks()[0];
  return !!(vt && vt.readyState === 'live');
}

async function prepareCaptureStream(streamId: string): Promise<CaptureDiagnostics> {
  if (isCurrentStreamLive()) {
    console.log('Clipnu Offscreen: Stream already live and prepared');
    return getActiveDiagnostics();
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
        optional: [
          { echoCancellation: false },
          { autoGainControl: false },
          { noiseSuppression: false },
          { googEchoCancellation: false },
          { googAutoGainControl: false },
          { googNoiseSuppression: false },
          { googHighpassFilter: false },
        ],
      } as any,
      video: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
          maxWidth: 1920,
          maxHeight: 1080,
          maxFrameRate: 30,
        },
      } as any,
    });

    currentStream = stream;
    setupAudioMonitoring(stream);

    console.log('Clipnu Offscreen: Tab capture stream quietly pre-warmed in background');
    return getActiveDiagnostics();
  } catch (err: any) {
    console.warn('Clipnu Offscreen: Error preparing capture stream:', err);
    return {
      status: 'error',
      hasVideoTrack: false,
      hasAudioTrack: false,
      width: 0,
      height: 0,
      frameRate: 0,
      errorMessage: err?.message || 'Failed to prepare capture stream',
    };
  }
}

function releaseCaptureStream(): void {
  if (currentStream) {
    currentStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {}
    });
    currentStream = null;
  }
  tearDownAudioMonitoring();
  console.log('Clipnu Offscreen: Tab capture stream released cleanly');
}

async function startCaptureAndRecording(streamId: string): Promise<CaptureDiagnostics> {
  if ((mediaRecorder && mediaRecorder.state === 'recording') || isWebCodecsRecording) {
    console.warn('Clipnu Offscreen: Recording already in progress');
    return getActiveDiagnostics();
  }

  if (lastBlobUrl) {
    URL.revokeObjectURL(lastBlobUrl);
    lastBlobUrl = null;
  }

  try {
    // If stream was already pre-warmed in ready state, this is instantaneous (0 ms startup lag)
    if (!isCurrentStreamLive()) {
      const prepDiag = await prepareCaptureStream(streamId);
      if (prepDiag.status === 'error') {
        return prepDiag;
      }
      // Stream Stabilization Gate: allow Chrome's compositor 250ms to stabilize MPO tear-down and keyframes
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    if (!currentStream) {
      throw new Error('Capture stream unavailable');
    }

    const videoTrack = currentStream.getVideoTracks()[0];
    const audioTrack = currentStream.getAudioTracks()[0];

    if (!videoTrack || videoTrack.readyState !== 'live') {
      throw new Error('Tab video track is unavailable or not live');
    }

    // Clean Native MediaRecorder Recording Pipeline (Zero CPU/GPU lag during YouTube playback)
    selectedMimeType = getTabRecordingMimeType();
    const recorderOptions: MediaRecorderOptions = {};
    if (selectedMimeType) {
      recorderOptions.mimeType = selectedMimeType;
    }
    recorderOptions.videoBitsPerSecond = 2_500_000;
    recorderOptions.audioBitsPerSecond = 128_000;

    try {
      mediaRecorder = new MediaRecorder(currentStream, recorderOptions);
    } catch (constructErr) {
      console.warn('Clipnu Offscreen: Error constructing MediaRecorder with mimeType, falling back to default:', constructErr);
      mediaRecorder = new MediaRecorder(currentStream);
    }
    recordedChunks = [];
    recordingStartTime = Date.now();

    mediaRecorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };

    mediaRecorder.onerror = (event: Event) => {
      console.error('Clipnu Offscreen: MediaRecorder error event:', event);
    };

    videoTrack.addEventListener('ended', () => {
      console.warn('Clipnu Offscreen: Video track ended unexpectedly');
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        stopCaptureAndRecording();
      }
    });

    // Start recording with regular 1000ms timeslices (eliminates thread-lock & buffer stall on start)
    mediaRecorder.start(1000);
    console.log('Clipnu Offscreen: MediaRecorder started on live stream:', mediaRecorder.mimeType);

    return getActiveDiagnostics();
  } catch (error: any) {
    console.error('Clipnu Offscreen: startCaptureAndRecording error:', error?.name, error?.message || error);
    return {
      status: 'error',
      hasVideoTrack: false,
      hasAudioTrack: false,
      width: 0,
      height: 0,
      frameRate: 0,
      errorMessage: error?.message || 'Failed to start video recording',
    };
  }
}

function getActiveDiagnostics(): CaptureDiagnostics {
  const videoTrack = currentStream?.getVideoTracks()[0];
  const audioTrack = currentStream?.getAudioTracks()[0];
  const videoSettings = videoTrack ? videoTrack.getSettings() : null;

  return {
    status: 'active',
    hasVideoTrack: !!videoTrack && videoTrack.readyState === 'live',
    hasAudioTrack: !!audioTrack && audioTrack.readyState === 'live',
    width: videoSettings?.width || 0,
    height: videoSettings?.height || 0,
    frameRate: videoSettings?.frameRate || 0,
    aspectRatio:
      videoSettings?.aspectRatio ||
      (videoSettings?.width && videoSettings?.height
        ? videoSettings.width / videoSettings.height
        : 0),
    videoLabel: videoTrack?.label || 'YouTube Tab Video',
    audioLabel: audioTrack?.label || 'YouTube Tab Audio',
    mimeType: isWebCodecsRecording ? 'video/mp4' : ((mediaRecorder && mediaRecorder.mimeType) || selectedMimeType),
  };
}

async function stopCaptureAndRecording(): Promise<CaptureDiagnostics> {
  const durationSeconds =
    recordingStartTime > 0 ? (Date.now() - recordingStartTime) / 1000 : 0;
  lastRecordedDuration = durationSeconds;

  let finalBlob: Blob;

  if (isWebCodecsRecording) {
    isWebCodecsRecording = false;
    if (activeVideoProcessorReader) {
      try { await activeVideoProcessorReader.cancel(); } catch {}
      activeVideoProcessorReader = null;
    }
    if (activeAudioProcessorReader) {
      try { await activeAudioProcessorReader.cancel(); } catch {}
      activeAudioProcessorReader = null;
    }
    if (activeVideoEncoder && activeVideoEncoder.state === 'configured') {
      try { await activeVideoEncoder.flush(); } catch {}
      activeVideoEncoder.close();
      activeVideoEncoder = null;
    }
    if (activeAudioEncoder && activeAudioEncoder.state === 'configured') {
      try { await activeAudioEncoder.flush(); } catch {}
      activeAudioEncoder.close();
      activeAudioEncoder = null;
    }
    if (activeMuxer) {
      activeMuxer.finalize();
      const rawBuf = activeMuxer.target.buffer;
      finalBlob = new Blob([rawBuf], { type: 'video/mp4' });
      activeMuxer = null;
    } else {
      finalBlob = new Blob([], { type: 'video/mp4' });
    }
  } else if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    await new Promise<void>((resolve) => {
      if (!mediaRecorder) {
        resolve();
        return;
      }

      mediaRecorder.onstop = () => {
        resolve();
      };

      try {
        mediaRecorder.stop();
      } catch (err) {
        console.warn('Clipnu Offscreen: Error calling mediaRecorder.stop():', err);
        resolve();
      }
    });

    const actualMimeType =
      (mediaRecorder && mediaRecorder.mimeType) || selectedMimeType || 'video/mp4';
    finalBlob = new Blob(recordedChunks, { type: actualMimeType });

    if (finalBlob.size > 0 && finalBlob.type.includes('webm')) {
      finalBlob = await fixWebmDuration(finalBlob, durationSeconds);
    } else if (finalBlob.size > 0 && finalBlob.type.includes('mp4')) {
      finalBlob = await fixMp4Duration(finalBlob, durationSeconds);
    }
  } else {
    finalBlob = new Blob([], { type: 'video/webm' });
  }

  lastRecordedBlob = finalBlob;
  lastBlobUrl = URL.createObjectURL(finalBlob);

  console.log(
    `Clipnu Offscreen: Recording complete. Blob size: ${finalBlob.size} bytes (${(
      finalBlob.size /
      (1024 * 1024)
    ).toFixed(2)} MB), MIME: ${finalBlob.type}, duration: ${durationSeconds.toFixed(
      1
    )}s`
  );

  let playbackVerified = false;
  if (finalBlob.size > 0) {
    try {
      const testVideo = document.createElement('video');
      testVideo.muted = true;
      testVideo.preload = 'auto';
      testVideo.src = lastBlobUrl;

      playbackVerified = await new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => {
          resolve(testVideo.readyState >= 1);
        }, 1500);

        testVideo.onloadeddata = () => {
          clearTimeout(timeout);
          testVideo
            .play()
            .then(() => {
              testVideo.pause();
              resolve(true);
            })
            .catch((err) => {
              console.warn('Clipnu Offscreen: Verification play warning:', err);
              resolve(testVideo.readyState >= 1);
            });
        };

        testVideo.onerror = (e) => {
          clearTimeout(timeout);
          console.warn('Clipnu Offscreen: Video playback verification error:', e);
          resolve(false);
        };
      });
      console.log('Clipnu Offscreen: Playback verified status:', playbackVerified);
    } catch (testErr) {
      console.warn('Clipnu Offscreen: Playback test error:', testErr);
      playbackVerified = finalBlob.size > 0;
    }
  }

  // Release capture stream tracks cleanly so YouTube returns to native hardware presentation and frees GPU/CPU
  releaseCaptureStream();

  mediaRecorder = null;
  recordedChunks = [];
  recordingStartTime = 0;

  let arrayBuffer: ArrayBuffer | undefined;
  let dataUrl: string | undefined;
  try {
    arrayBuffer = await finalBlob.arrayBuffer();
  } catch (bufErr) {
    console.warn('Clipnu Offscreen: Error extracting arrayBuffer:', bufErr);
  }

  if (finalBlob.size > 0) {
    try {
      dataUrl = await blobToDataUrl(finalBlob);
    } catch (dataErr) {
      console.warn('Clipnu Offscreen: Error converting finalBlob to dataUrl:', dataErr);
    }
  }

  return {
    status: 'stopped',
    hasVideoTrack: false,
    hasAudioTrack: false,
    width: 0,
    height: 0,
    frameRate: 0,
    mimeType: finalBlob.type,
    blobSize: finalBlob.size,
    blobDuration: durationSeconds,
    playbackVerified,
    arrayBuffer,
    dataUrl,
  };
}

// =========================================================================
// STEP 04: ACTUAL VERTICAL COMPOSITION & 1080 × 1920 RENDERING ENGINE
// =========================================================================

function notifyRenderProgress(progress: number) {
  try {
    chrome.runtime.sendMessage({
      type: 'RENDER_PROGRESS_UPDATE',
      payload: { progress },
    });
  } catch {
    // Ignore messaging errors if listeners disconnected
  }
}

// Render word-wrapped caption with rounded background into canvas matching reference
function renderCaptionOnCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  color: 'white' | 'black',
  yPercent: number
) {
  if (!text || !text.trim()) return;

  ctx.save();
  const fontSize = 54;
  ctx.font = `800 ${fontSize}px "Montserrat", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxTextWidth = 1080 * 0.82; // 885px max line width
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      continue;
    }
    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      const metrics = ctx.measureText(testLine);
      if (metrics.width > maxTextWidth && currentLine) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) {
      lines.push(currentLine);
    }
  }

  if (lines.length === 0) {
    ctx.restore();
    return;
  }

  const lineHeight = fontSize * 1.28;
  const totalTextHeight = lines.length * lineHeight;
  const padX = 48;
  const padY = 24;

  let maxLineWidth = 0;
  for (const line of lines) {
    const w = ctx.measureText(line).width;
    if (w > maxLineWidth) maxLineWidth = w;
  }

  const boxWidth = Math.min(1080 * 0.88, maxLineWidth + padX * 2);
  const boxHeight = totalTextHeight + padY * 2 - (lineHeight - fontSize);
  const boxCenterX = 1080 / 2;
  const boxCenterY = (yPercent / 100) * 1920;
  const boxLeft = boxCenterX - boxWidth / 2;
  const boxTop = boxCenterY - boxHeight / 2;
  const cornerRadius = 32;

  // Background shadow matching reference
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;

  ctx.beginPath();
  if (typeof (ctx as any).roundRect === 'function') {
    (ctx as any).roundRect(boxLeft, boxTop, boxWidth, boxHeight, cornerRadius);
  } else {
    ctx.rect(boxLeft, boxTop, boxWidth, boxHeight);
  }

  if (color === 'white') {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  } else {
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.stroke();
  }

  // Clear shadow before rendering text
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Text fill
  ctx.fillStyle = color === 'white' ? '#000000' : '#ffffff';
  const startY = boxTop + padY + fontSize / 2;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], boxCenterX, startY + i * lineHeight);
  }

  ctx.restore();
}

async function renderVerticalComposition(
  options: RenderCompositionOptions
): Promise<RenderDiagnostics> {
  if (!lastRecordedBlob || lastRecordedBlob.size === 0) {
    return {
      status: 'error',
      progress: 0,
      width: 1080,
      height: 1920,
      duration: 0,
      blobSize: 0,
      mimeType: '',
      playbackVerified: false,
      errorMessage: 'No recorded video Blob available in memory to render',
    };
  }

  isRenderCancelled = false;
  notifyRenderProgress(5);

  // Revoke old composed URL if exists
  if (lastComposedBlobUrl) {
    URL.revokeObjectURL(lastComposedBlobUrl);
    lastComposedBlobUrl = null;
  }

  // 1. Initialize fixed 1080 × 1920 Canvas attached to DOM
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  canvas.style.position = 'fixed';
  canvas.style.top = '0';
  canvas.style.left = '0';
  canvas.style.width = '1080px';
  canvas.style.height = '1920px';
  canvas.style.zIndex = '-1';
  document.body.appendChild(canvas);

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    return {
      status: 'error',
      progress: 0,
      width: 1080,
      height: 1920,
      duration: 0,
      blobSize: 0,
      mimeType: '',
      playbackVerified: false,
      errorMessage: 'Failed to create 2D canvas context',
    };
  }

  // 2. Setup source video element (unmuted so Web Audio captures audio track into output stream)
  const sourceVideo = document.createElement('video');
  sourceVideo.muted = false;
  sourceVideo.volume = 1.0;
  sourceVideo.playsInline = true;
  sourceVideo.width = 1920;
  sourceVideo.height = 1080;
  sourceVideo.style.position = 'fixed';
  sourceVideo.style.top = '0';
  sourceVideo.style.left = '0';
  sourceVideo.style.width = '1920px';
  sourceVideo.style.height = '1080px';
  sourceVideo.style.zIndex = '-2';
  const sourceBlobUrl = URL.createObjectURL(lastRecordedBlob);
  sourceVideo.src = sourceBlobUrl;
  document.body.appendChild(sourceVideo);

  await new Promise<void>((resolve, reject) => {
    sourceVideo.onloadedmetadata = () => resolve();
    sourceVideo.onerror = (e) => reject(new Error('Failed to load recorded video metadata'));
    setTimeout(() => resolve(), 3000);
  });

  const vW = sourceVideo.videoWidth || 1920;
  const vH = sourceVideo.videoHeight || 1080;
  const rawDur = sourceVideo.duration;
  const sourceDuration =
    (typeof rawDur === 'number' && isFinite(rawDur) && rawDur > 0)
      ? rawDur
      : (typeof options.durationSeconds === 'number' && options.durationSeconds > 0)
      ? options.durationSeconds
      : (lastRecordedDuration > 0 ? lastRecordedDuration : 5);

  // 3. Calculate vertical split heights based on CompositionRatio
  let topHeight = 960;
  let bottomHeight = 960;
  if (options.ratio === '30/70') {
    topHeight = Math.round(1920 * 0.3);
    bottomHeight = 1920 - topHeight;
  } else if (options.ratio === '70/30') {
    topHeight = Math.round(1920 * 0.7);
    bottomHeight = 1920 - topHeight;
  }

  // 4. Helper to draw cropped and fit-covered source region into destination rectangle
  const drawRegionCover = (
    frame: any,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ) => {
    let sx = frame.normalized.x * vW;
    let sy = frame.normalized.y * vH;
    let sw = frame.normalized.width * vW;
    let sh = frame.normalized.height * vH;

    // Map viewport-to-tab capture if contentBounds are available
    if (frame.contentBounds && frame.viewport && frame.viewport.width > 0) {
      const scaleX = vW / frame.viewport.width;
      const scaleY = vH / frame.viewport.height;
      const videoX = frame.contentBounds.left * scaleX;
      const videoY = frame.contentBounds.top * scaleY;
      const videoW = frame.contentBounds.width * scaleX;
      const videoH = frame.contentBounds.height * scaleY;

      sx = Math.max(0, videoX + frame.normalized.x * videoW);
      sy = Math.max(0, videoY + frame.normalized.y * videoH);
      sw = Math.min(vW - sx, frame.normalized.width * videoW);
      sh = Math.min(vH - sy, frame.normalized.height * videoH);
    }

    if (sw <= 0 || sh <= 0) return;

    // Inset crop (6px) so any selection border drawn on screen is never captured
    const borderInsetX = Math.max(6, vW * 0.006);
    const borderInsetY = Math.max(6, vH * 0.006);
    sx = Math.min(vW - 10, sx + borderInsetX);
    sy = Math.min(vH - 10, sy + borderInsetY);
    sw = Math.max(10, sw - borderInsetX * 2);
    sh = Math.max(10, sh - borderInsetY * 2);

    // Cover-fit: scale proportionally without distortion
    const sourceAspect = sw / sh;
    const destAspect = dw / dh;
    let cropSx = sx;
    let cropSy = sy;
    let cropSw = sw;
    let cropSh = sh;

    if (sourceAspect > destAspect) {
      // Source crop is wider than destination area: crop sides
      cropSw = sh * destAspect;
      cropSx = sx + (sw - cropSw) / 2;
    } else if (sourceAspect < destAspect) {
      // Source crop is taller than destination area: crop top & bottom
      cropSh = sw / destAspect;
      cropSy = sy + (sh - cropSh) / 2;
    }

    ctx.drawImage(sourceVideo, cropSx, cropSy, cropSw, cropSh, dx, dy, dw, dh);
  };

  // 5. AudioContext routing from sourceVideo into output MediaStream
  let renderAudioContext: AudioContext | null = null;
  let audioTrack: MediaStreamTrack | null = null;
  try {
    renderAudioContext = new AudioContext();
    if (renderAudioContext.state === 'suspended') {
      await renderAudioContext.resume();
    }
    const mediaElementSource = renderAudioContext.createMediaElementSource(sourceVideo);
    const audioDest = renderAudioContext.createMediaStreamDestination();
    mediaElementSource.connect(audioDest);
    audioTrack = audioDest.stream.getAudioTracks()[0] || null;
  } catch (audioErr) {
    console.warn('Clipnu Offscreen: AudioContext creation error for render:', audioErr);
  }

  // 6. CaptureStream from canvas & MediaRecorder
  const canvasStream = canvas.captureStream(30);
  const videoTrack = canvasStream.getVideoTracks()[0];
  const outputTracks: MediaStreamTrack[] = [videoTrack];
  if (audioTrack) {
    outputTracks.push(audioTrack);
  }

  const outputStream = new MediaStream(outputTracks);
  const preferredMime = getCompositionMimeType();
  let outputRecorder: MediaRecorder;
  let finalMime = preferredMime || 'video/webm';

  try {
    outputRecorder = new MediaRecorder(outputStream, {
      ...(preferredMime ? { mimeType: preferredMime } : {}),
      videoBitsPerSecond: 6_000_000, // 6 Mbps crisp & smooth 1080x1920 (no dropped frames)
      audioBitsPerSecond: 128_000,
    });
    finalMime = outputRecorder.mimeType || preferredMime;
    console.log('Clipnu Offscreen: Composition MediaRecorder started with MIME:', finalMime);
  } catch (recErr) {
    console.warn('Clipnu Offscreen: Fallback to WebM MediaRecorder:', recErr);
    finalMime = 'video/webm';
    outputRecorder = new MediaRecorder(outputStream, {
      mimeType: finalMime,
      videoBitsPerSecond: 6_000_000,
      audioBitsPerSecond: 128_000,
    });
  }

  const outputChunks: Blob[] = [];
  outputRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) outputChunks.push(e.data);
  };

  // 7. Prepare sourceVideo starting past any initial keyframe/border artifact (~80ms)
  const safeStartTime = Math.min(0.08, sourceDuration * 0.05);
  sourceVideo.currentTime = safeStartTime;
  await new Promise<void>((resolveSeek) => {
    if (sourceVideo.readyState >= 2 && sourceVideo.currentTime === safeStartTime) {
      resolveSeek();
      return;
    }
    const onSeeked = () => {
      sourceVideo.removeEventListener('seeked', onSeeked);
      resolveSeek();
    };
    sourceVideo.addEventListener('seeked', onSeeked);
    setTimeout(resolveSeek, 400);
  });

  const fps = 30;
  const frameIntervalMs = 1000 / fps;

  const renderTick = () => {
    // Draw black backdrop
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 1080, 1920);

    // Draw Frame 1 (top slice) - seamless edge-to-edge
    if (options.frame1) {
      drawRegionCover(options.frame1, 0, 0, 1080, topHeight);
    }

    // Draw Frame 2 (bottom slice) - seamless edge-to-edge (no gap)
    if (options.frame2) {
      drawRegionCover(options.frame2, 0, topHeight, 1080, bottomHeight);
    }

    // Draw Caption overlay
    if (options.captionText) {
      renderCaptionOnCanvas(
        ctx,
        options.captionText,
        options.captionColor || 'white',
        options.captionY || 72
      );
    }
  };

  // Pre-render frame 0 before recording starts
  renderTick();

  // Capture clean 9:16 vertical thumbnail from frame 0 scene (270×480)
  let thumbnailDataUrl: string | undefined;
  try {
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 270;
    thumbCanvas.height = 480;
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(canvas, 0, 0, 270, 480);
      thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.88);
    }
  } catch (thumbErr) {
    console.warn('Clipnu Offscreen: Error capturing thumbnailDataUrl:', thumbErr);
  }

  // Resume AudioContext right before playback
  if (renderAudioContext && renderAudioContext.state === 'suspended') {
    try {
      await renderAudioContext.resume();
    } catch {}
  }

  // Ensure sourceVideo playback starts and is actively rendering before output recorder starts
  try {
    await sourceVideo.play();
  } catch (playErr) {
    console.warn('Clipnu Offscreen: Error playing video for render:', playErr);
  }

  // Start output recorder in lockstep with playing video (continuous clean clusters without fragment lag)
  outputRecorder.start();
  notifyRenderProgress(10);

  await new Promise<void>((resolve) => {
    let isComplete = false;
    let timerId: any = null;
    let safetyTimeout: any = null;

    const finish = () => {
      if (isComplete) return;
      isComplete = true;
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
      if (safetyTimeout) {
        clearTimeout(safetyTimeout);
        safetyTimeout = null;
      }
      sourceVideo.onended = null;
      sourceVideo.ontimeupdate = null;
      resolve();
    };

    const runLoop = () => {
      if (isComplete || isRenderCancelled) {
        finish();
        return;
      }

      if (sourceVideo.ended || (sourceDuration > 0 && sourceVideo.currentTime >= sourceDuration - 0.05)) {
        finish();
        return;
      }

      renderTick();
      if (videoTrack && 'requestFrame' in videoTrack) {
        try {
          (videoTrack as any).requestFrame();
        } catch {}
      }

      const progress = Math.min(
        95,
        Math.max(10, Math.round((sourceVideo.currentTime / sourceDuration) * 90) + 5)
      );
      notifyRenderProgress(progress);
    };

    sourceVideo.onended = finish;
    sourceVideo.ontimeupdate = runLoop;
    timerId = setInterval(runLoop, frameIntervalMs);

    // Safety timeout based on finite video duration
    const timeoutMs = Math.min(300_000, Math.max(4_000, Math.round((sourceDuration + 4) * 1000)));
    safetyTimeout = setTimeout(finish, timeoutMs);
  });

  notifyRenderProgress(95);

  // 8. Stop recorder and assemble final 1080 × 1920 video Blob
  if (outputRecorder.state !== 'inactive') {
    await new Promise<void>((resolve) => {
      outputRecorder.onstop = () => resolve();
      try {
        if ('requestData' in outputRecorder && outputRecorder.state === 'recording') {
          (outputRecorder as any).requestData();
        }
        outputRecorder.stop();
      } catch {
        resolve();
      }
    });
  }

  const composedBlob = new Blob(outputChunks, {
    type: outputRecorder.mimeType || finalMime || 'video/webm',
  });
  lastComposedBlob = composedBlob;
  lastComposedBlobUrl = URL.createObjectURL(composedBlob);

  console.log(
    `Clipnu Offscreen: Vertical 1080x1920 composition rendered. Size: ${composedBlob.size} bytes (${(
      composedBlob.size /
      (1024 * 1024)
    ).toFixed(2)} MB), duration: ${sourceDuration.toFixed(1)}s`
  );

  // 9. Playback verification of final 1080 × 1920 composed Blob
  let playbackVerified = false;
  if (composedBlob.size > 0) {
    try {
      const testVid = document.createElement('video');
      testVid.muted = true;
      testVid.preload = 'auto';
      const testUrl = URL.createObjectURL(composedBlob);
      testVid.src = testUrl;

      playbackVerified = await new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => {
          resolve(testVid.videoWidth === 1080 && testVid.videoHeight === 1920);
        }, 1500);

        testVid.onloadeddata = () => {
          clearTimeout(timeout);
          resolve(testVid.videoWidth === 1080 && testVid.videoHeight === 1920);
        };
        testVid.onerror = () => {
          clearTimeout(timeout);
          resolve(false);
        };
      });
      URL.revokeObjectURL(testUrl);
    } catch {
      playbackVerified = composedBlob.size > 0;
    }
  }

  // 10. Clean up rendering pipeline resources
  sourceVideo.pause();
  if (sourceVideo.parentNode) {
    sourceVideo.parentNode.removeChild(sourceVideo);
  }
  if (canvas.parentNode) {
    canvas.parentNode.removeChild(canvas);
  }
  URL.revokeObjectURL(sourceBlobUrl);

  if (renderAudioContext) {
    try {
      renderAudioContext.close();
    } catch {}
  }

  canvasStream.getTracks().forEach((t) => t.stop());
  outputStream.getTracks().forEach((t) => t.stop());

  notifyRenderProgress(100);

  let arrayBuffer: ArrayBuffer | undefined;
  let dataUrl: string | undefined;
  try {
    arrayBuffer = await composedBlob.arrayBuffer();
  } catch (err) {
    console.warn('Clipnu Offscreen: Error converting composed blob to arrayBuffer:', err);
  }

  if (composedBlob.size > 0) {
    try {
      dataUrl = await blobToDataUrl(composedBlob);
    } catch (dataErr) {
      console.warn('Clipnu Offscreen: Error converting composedBlob to dataUrl:', dataErr);
    }
  }

  return {
    status: 'completed',
    progress: 100,
    width: 1080,
    height: 1920,
    duration: sourceDuration,
    blobSize: composedBlob.size,
    mimeType: composedBlob.type,
    playbackVerified,
    arrayBuffer,
    dataUrl,
    thumbnailDataUrl,
  };
}

// Listen for messages from background service worker
chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage<any>, _sender, sendResponse) => {
    if (message.type === 'OFFSCREEN_PREPARE_CAPTURE') {
      const streamId = message.payload?.streamId;
      if (!streamId) {
        sendResponse({ status: 'error', errorMessage: 'Missing streamId' });
        return true;
      }
      prepareCaptureStream(streamId).then((diagnostics) => {
        sendResponse(diagnostics);
      });
      return true;
    }

    if (message.type === 'OFFSCREEN_RELEASE_CAPTURE') {
      releaseCaptureStream();
      sendResponse({ status: 'released' });
      return true;
    }

    if (
      message.type === 'OFFSCREEN_START_CAPTURE' ||
      (message.type as any) === 'START_RECORDING'
    ) {
      const streamId = message.payload?.streamId;
      if (!streamId && !isCurrentStreamLive()) {
        sendResponse({
          status: 'error',
          hasVideoTrack: false,
          hasAudioTrack: false,
          width: 0,
          height: 0,
          frameRate: 0,
          errorMessage: 'Missing streamId and no active stream available',
        } as CaptureDiagnostics);
        return true;
      }

      startCaptureAndRecording(streamId || '').then((diagnostics) => {
        sendResponse(diagnostics);
      });
      return true;
    }

    if (
      message.type === 'OFFSCREEN_STOP_CAPTURE' ||
      (message.type as any) === 'STOP_RECORDING'
    ) {
      stopCaptureAndRecording().then((diagnostics) => {
        sendResponse(diagnostics);
      });
      return true;
    }

    if (message.type === 'START_RENDER_COMPOSITION') {
      const options: RenderCompositionOptions = message.payload;
      renderVerticalComposition(options).then((result) => {
        sendResponse(result);
      });
      return true;
    }

    if (message.type === 'CANCEL_RENDER_COMPOSITION') {
      isRenderCancelled = true;
      sendResponse({ status: 'cancelled' });
      return true;
    }

    if (message.type === 'OFFSCREEN_GET_RECORDING_BLOB') {
      (async () => {
        let dataUrl = '';
        if (lastRecordedBlob && lastRecordedBlob.size > 0) {
          try {
            dataUrl = await blobToDataUrl(lastRecordedBlob);
          } catch {}
        }
        sendResponse({
          hasBlob: !!lastRecordedBlob,
          blobSize: lastRecordedBlob?.size || 0,
          mimeType: lastRecordedBlob?.type || '',
          blobUrl: lastBlobUrl || '',
          dataUrl,
          duration: lastRecordedDuration,
        });
      })();
      return true;
    }

    return true;
  }
);
