import { fixWebmDuration, fixMp4Duration } from '../shared/utils';
import { getActiveVideoElement } from './videoBounds';

export interface DirectRecordingSession {
  stop: () => Promise<Blob>;
}

interface CachedVideoAudio {
  source: MediaElementAudioSourceNode;
  dest: MediaStreamAudioDestinationNode;
}

let cachedAudioCtx: AudioContext | null = null;
const videoAudioMap = new WeakMap<HTMLVideoElement, CachedVideoAudio>();

function getOrCreateAudioTrack(video: HTMLVideoElement): MediaStreamTrack | null {
  try {
    if (!cachedAudioCtx || cachedAudioCtx.state === 'closed') {
      cachedAudioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ latencyHint: 'interactive' });
    }
    if (cachedAudioCtx.state === 'suspended') {
      cachedAudioCtx.resume().catch(() => {});
    }

    let cached = videoAudioMap.get(video);
    if (!cached) {
      const source = cachedAudioCtx.createMediaElementSource(video);
      const dest = cachedAudioCtx.createMediaStreamDestination();
      source.connect(dest);
      source.connect(cachedAudioCtx.destination);
      cached = { source, dest };
      videoAudioMap.set(video, cached);
    }

    return cached.dest.stream.getAudioTracks()[0] || null;
  } catch (err) {
    console.warn('Clipnu: WebAudio track extraction warning:', err);
    return null;
  }
}

export function canUseDirectVideoRecording(): boolean {
  const video = getActiveVideoElement();
  return !!(video && (typeof (video as any).captureStream === 'function' || typeof (video as any).mozCaptureStream === 'function'));
}

export async function startDirectVideoRecording(): Promise<DirectRecordingSession | null> {
  const video = getActiveVideoElement();
  if (!video) {
    console.warn('Clipnu DirectCapture: No active video element found');
    return null;
  }

  try {
    // 1. Capture stream directly from the YouTube HTMLMediaElement surface at native frame rate
    let rawStream: MediaStream | null = null;
    if (typeof (video as any).captureStream === 'function') {
      rawStream = (video as any).captureStream();
    } else if (typeof (video as any).mozCaptureStream === 'function') {
      rawStream = (video as any).mozCaptureStream();
    }

    if (!rawStream || rawStream.getVideoTracks().length === 0) {
      console.warn('Clipnu DirectCapture: captureStream returned empty video tracks');
      return null;
    }

    const videoTrack = rawStream.getVideoTracks()[0];
    const tracks: MediaStreamTrack[] = [videoTrack];

    // 2. Ensure Audio Track is present
    if (rawStream.getAudioTracks().length > 0) {
      tracks.push(rawStream.getAudioTracks()[0]);
    } else {
      const audioTrack = getOrCreateAudioTrack(video);
      if (audioTrack) {
        tracks.push(audioTrack);
      }
    }

    const recordingStream = new MediaStream(tracks);

    // 3. Setup MediaRecorder prioritizing native MP4 (avc1 + AAC), then VP8 WebM, then H.264 WebM fallback
    const candidateMimes = [
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=h264,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
    ];
    const mimeType = candidateMimes.find((t) => MediaRecorder.isTypeSupported(t)) || 'video/webm';

    const recorderOptions: MediaRecorderOptions = {
      mimeType,
      videoBitsPerSecond: 8_000_000, // 8 Mbps: crisp detail without software-encoder frame drops
      audioBitsPerSecond: 128_000,
    };

    let mediaRecorder: MediaRecorder;
    try {
      mediaRecorder = new MediaRecorder(recordingStream, recorderOptions);
    } catch {
      mediaRecorder = new MediaRecorder(recordingStream);
    }

    const chunks: Blob[] = [];
    const startTime = Date.now();

    mediaRecorder.ondataavailable = (e: BlobEvent) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };

    mediaRecorder.start(1000); // Standard 1000ms cluster interval for smooth keyframe pacing
    console.log('Clipnu: Direct Video Element capture active:', mimeType);

    return {
      stop: async (): Promise<Blob> => {
        return new Promise<Blob>((resolve) => {
          let settled = false;
          const finalize = async () => {
            if (settled) return;
            settled = true;
            const durationSec = Math.max(0.1, (Date.now() - startTime) / 1000);
            let finalBlob = new Blob(chunks, { type: mediaRecorder.mimeType || mimeType });
            if (finalBlob.size > 0) {
              try {
                if (finalBlob.type.includes('mp4')) {
                  finalBlob = await fixMp4Duration(finalBlob, durationSec);
                } else if (finalBlob.type.includes('webm')) {
                  finalBlob = await fixWebmDuration(finalBlob, durationSec);
                }
              } catch {}
            }
            resolve(finalBlob);
          };

          mediaRecorder.onstop = finalize;

          // mediaRecorder.stop() flushes all uncommitted buffered frames before firing onstop
          try {
            if (mediaRecorder.state !== 'inactive') {
              mediaRecorder.stop();
            } else {
              finalize();
            }
          } catch (err) {
            finalize();
          }
        });
      },
    };
  } catch (err) {
    console.warn('Clipnu DirectCapture: Error initializing direct capture, falling back to tab capture:', err);
    return null;
  }
}
