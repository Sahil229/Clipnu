// Shared types and messaging contracts for Clipnu

export interface YouTubeVideoState {
  isYouTube: boolean;
  isVideoPage: boolean;
  isPlayerAvailable: boolean;
  isMetadataLoaded: boolean;
  videoId: string | null;
  title: string;
  thumbnailUrl: string | null;
  currentTime: number; // in seconds
  duration: number; // in seconds
  isPlaying: boolean;
}

export type CompositionRatio = '30/70' | '50/50' | '70/30';

export interface SavedClip {
  id: string;
  title: string;
  duration: number; // in seconds
  thumbnailUrl: string | null;
  savedAt: number;
  compositionRatio: CompositionRatio;
  splitPercent?: number;
  swapOrder?: boolean;
  captionText?: string;
  captionColor?: 'white' | 'black';
  captionY?: number;
  trimStart?: number;
  trimEnd?: number;
  blobUrl?: string;
  previewBlob?: Blob;
  videoBlob?: Blob;
  rawBlob?: Blob;
  frame1?: FrameRegionSelection | null;
  frame2?: FrameRegionSelection | null;
  blobSize?: number;
  mimeType?: string;
  isDirectElement?: boolean;
}

export interface RenderCompositionOptions {
  ratio?: CompositionRatio;
  splitPercent?: number;
  swapOrder?: boolean;
  frame1: FrameRegionSelection | null;
  frame2: FrameRegionSelection | null;
  captionText?: string;
  captionColor?: 'white' | 'black';
  captionY?: number;
  durationSeconds?: number;
  trimStart?: number;
  trimEnd?: number;
  isDirectElement?: boolean;
}

export interface RenderDiagnostics {
  status: 'idle' | 'rendering' | 'completed' | 'error';
  progress: number; // 0 to 100
  width: number; // 1080
  height: number; // 1920
  duration: number; // in seconds
  blobSize: number; // in bytes
  mimeType: string;
  playbackVerified: boolean;
  errorMessage?: string;
  arrayBuffer?: ArrayBuffer;
  dataUrl?: string;
  thumbnailDataUrl?: string;
}

export interface CaptureDiagnostics {
  status: 'idle' | 'starting' | 'active' | 'stopped' | 'error';
  hasVideoTrack: boolean;
  hasAudioTrack: boolean;
  width: number;
  height: number;
  frameRate: number;
  aspectRatio?: number;
  videoLabel?: string;
  audioLabel?: string;
  errorMessage?: string;
  mimeType?: string;
  blobSize?: number;
  blobDuration?: number;
  playbackVerified?: boolean;
  arrayBuffer?: ArrayBuffer;
  dataUrl?: string;
}

// Region Selection Models
export interface NormalizedRect {
  x: number; // 0.0 to 1.0 (relative to visible video content)
  y: number; // 0.0 to 1.0 (relative to visible video content)
  width: number; // 0.0 to 1.0
  height: number; // 0.0 to 1.0
}

export interface VideoContentBounds {
  left: number;
  top: number;
  width: number;
  height: number;
  videoWidth: number;
  videoHeight: number;
}

export interface FrameRegionSelection {
  id: 'frame1' | 'frame2';
  normalized: NormalizedRect;
  contentBounds: VideoContentBounds;
  viewport: { width: number; height: number };
  timestamp: number;
  isComplete: boolean;
  scale?: number; // Zoom level: 1.0 to 2.5 (default 1.0)
  panOffset?: { x: number; y: number }; // Offset fraction relative to cropped slice
}

export type ExtensionMessageType =
  | 'TOGGLE_OVERLAY'
  | 'CLOSE_OVERLAY'
  | 'YOUTUBE_VIDEO_UPDATE'
  | 'PREPARE_TAB_CAPTURE'
  | 'START_TAB_CAPTURE'
  | 'STOP_TAB_CAPTURE'
  | 'OFFSCREEN_PREPARE_CAPTURE'
  | 'OFFSCREEN_START_CAPTURE'
  | 'OFFSCREEN_STOP_CAPTURE'
  | 'OFFSCREEN_RELEASE_CAPTURE'
  | 'OFFSCREEN_GET_RECORDING_BLOB'
  | 'CAPTURE_DIAGNOSTICS_UPDATE'
  | 'START_RENDER_COMPOSITION'
  | 'RENDER_PROGRESS_UPDATE'
  | 'CANCEL_RENDER_COMPOSITION'
  | 'DOWNLOAD_CLIP';

export interface ExtensionMessage<T = unknown> {
  type: ExtensionMessageType;
  payload?: T;
}
