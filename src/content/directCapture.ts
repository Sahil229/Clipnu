import { fixWebmDuration } from '../shared/utils';
import { getActiveVideoElement } from './videoBounds';

export interface DirectRecordingSession {
  stop: () => Promise<Blob>;
}

let cachedAudioCtx: AudioContext | null = null;
let cachedAudioSourceNode: MediaElementAudioSourceNode | null = null;
let cachedAudioDest: MediaStreamAudioDestinationNode | null = null;

function getOrCreateAudioTrack(video: HTMLVideoElement): MediaStreamTrack | null {
  try {
    if (!cachedAudioCtx) {
      cachedAudioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ latencyHint: 'playback' });
    }
    if (cachedAudioCtx.state === 'suspended') {
      cachedAudioCtx.resume().catch(() => {});
    }
    if (!cachedAudioSourceNode) {
      cachedAudioSourceNode = cachedAudioCtx.createMediaElementSource(video);
      cachedAudioDest = cachedAudioCtx.createMediaStreamDestination();
      cachedAudioSourceNode.connect(cachedAudioDest);
      cachedAudioSourceNode.connect(cachedAudioCtx.destination);
    }
    return cachedAudioDest?.stream.getAudioTracks()[0] || null;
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
    // 1. Capture stream directly from the YouTube HTMLMediaElement surface
    let rawStream: MediaStream | null = null;
    if (typeof (video as any).captureStream === 'function') {
      rawStream = (video as any).captureStream(30);
    } else if (typeof (video as any).mozCaptureStream === 'function') {
      rawStream = (video as any).mozCaptureStream(30);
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

    // 3. Setup MediaRecorder with native VP8/Opus
    let mimeType = 'video/webm;codecs=vp8,opus';
    if (!MediaRecorder.isTypeSupported(mimeType)) {
      mimeType = 'video/webm';
    }

    const recorderOptions: MediaRecorderOptions = {
      mimeType,
      videoBitsPerSecond: 14_000_000, // 14 Mbps for lossless detail retention in zoomed/cropped slices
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

    mediaRecorder.start(250); // Emit chunks every 250ms so trailing data is never trapped in a large 1000ms timeslice
    console.log('Clipnu: Direct Video Element capture active (pure native video, zero monitor/GPU overhead)');

    return {
      stop: async (): Promise<Blob> => {
        return new Promise<Blob>((resolve) => {
          mediaRecorder.onstop = async () => {
            const durationSec = Math.max(0.1, (Date.now() - startTime) / 1000);
            let finalBlob = new Blob(chunks, { type: mediaRecorder.mimeType || mimeType });
            if (finalBlob.size > 0 && finalBlob.type.includes('webm')) {
              try {
                finalBlob = await fixWebmDuration(finalBlob, durationSec);
              } catch {}
            }
            resolve(finalBlob);
          };

          // 1. Force flush of uncommitted encoder buffer
          try {
            if (mediaRecorder.state === 'recording') {
              mediaRecorder.requestData();
            }
          } catch (e) {
            console.warn('Clipnu: mediaRecorder.requestData warning:', e);
          }

          // 2. Allow 200ms pipeline drain period so all in-flight lookahead frames finish encoding
          setTimeout(() => {
            try {
              if (mediaRecorder.state !== 'inactive') {
                mediaRecorder.stop();
              }
            } catch (err) {
              resolve(new Blob(chunks, { type: mimeType }));
            }
          }, 200);
        });
      },
    };
  } catch (err) {
    console.warn('Clipnu DirectCapture: Error initializing direct capture, falling back to tab capture:', err);
    return null;
  }
}
