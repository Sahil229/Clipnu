// Shared types and messaging contracts for Clipnu

export type SupportedPlatform = 'youtube' | 'twitch' | 'kick' | 'unsupported';

export interface YouTubeVideoState {
  isYouTube: boolean;
  platform?: SupportedPlatform;
  isLive?: boolean;
  isVideoPage: boolean;
  isPlayerAvailable: boolean;
  isMetadataLoaded: boolean;
  videoId: string | null;
  title: string;
  thumbnailUrl: string | null;
  currentTime: number; // in seconds
  duration: number; // in seconds (0 for live streams)
  isPlaying: boolean;
}

export type CompositionRatio = '30/70' | '50/50' | '70/30';
export type ExportResolution = '1080p' | '2k';
export type ExportFps = 30 | 60;
export type ExportQualityPreset = 'standard' | 'high' | 'studio';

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
  hasRawBlob?: boolean;
  aspectRatio?: AspectRatioOption;
  resolution?: ExportResolution;
  fps?: ExportFps;
  qualityPreset?: ExportQualityPreset;
  aiCaptions?: AiCaptionsData;
  captionStyle?: CaptionStyleId;
}

export interface TimedWord {
  word: string;
  start: number; // seconds relative to raw recording start
  end: number;
}

export interface TimedCaptionSegment {
  text: string;
  start: number;
  end: number;
  words: TimedWord[];
}

export type CaptionStyleId = 'minimal' | 'dynamic_highlight' | 'editorial' | 'kinetic';

export interface AiCaptionsData {
  segments: TimedCaptionSegment[];
  language: string;
  modelId: string;
  backendUsed: 'webgpu' | 'wasm';
  generatedAt: number;
  captionStyle?: CaptionStyleId;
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
  aiCaptions?: AiCaptionsData;
  normalizeAudio?: boolean;
  durationSeconds?: number;
  trimStart?: number;
  trimEnd?: number;
  isDirectElement?: boolean;
  frameRate?: number;
  aspectRatio?: AspectRatioOption;
  resolution?: ExportResolution;
  fps?: ExportFps;
  qualityPreset?: ExportQualityPreset;
  branding?: BrandingConfig;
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
  | 'DOWNLOAD_CLIP'
  | 'AUTH_GET_STATUS'
  | 'AUTH_CONNECT_WITH_CODE'
  | 'AUTH_REFRESH_SESSION'
  | 'AUTH_DISCONNECT'
  | 'AUTH_STATUS_CHANGED'
  | 'GET_USAGE_STATUS'
  | 'EXPORT_QUOTA_RESERVE'
  | 'EXPORT_QUOTA_COMMIT'
  | 'EXPORT_QUOTA_RELEASE'
  | 'GET_PUBLIC_PRICING'
  | 'CLIP_STORAGE_GET_ALL_META'
  | 'CLIP_STORAGE_GET_ALL'
  | 'CLIP_STORAGE_GET_BY_ID'
  | 'CLIP_STORAGE_SAVE'
  | 'CLIP_STORAGE_DELETE'
  | 'CLIP_STORAGE_IMPORT_BATCH';

export type ExtensionAuthStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'device_limit'
  | 'expired'
  | 'error';

export interface ExtensionUsageSummary {
  periodKey: string;
  exportsUsed: number;
  exportsRemaining: number | null;
}

export interface ExtensionAuthState {
  status: ExtensionAuthStatus;
  userId: string | null;
  email: string | null;
  plan: 'free' | 'pro';
  licenceType: 'none' | 'monthly' | 'yearly' | 'lifetime';
  entitlementStatus: 'active' | 'paused' | 'past_due' | 'cancelled' | 'expired' | null;
  expiresAt: string | null;
  usage?: ExtensionUsageSummary;
  activeDeviceLabel?: string | null;
  lastVerifiedAt: number | null;
  backendReachable?: boolean;
  errorMessage: string | null;
}

export interface ExtensionMessage<T = unknown> {
  type: ExtensionMessageType;
  payload?: T;
}

export type AspectRatioOption = '9:16' | '1:1' | '4:5' | '16:9';
export type BrandingPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface BrandingConfig {
  enabled: boolean;
  handle: string;
  position: BrandingPosition;
  opacity: number; // 0.4 to 1.0
}

export interface CreatorPreset {
  id: string;
  schemaVersion: 1;
  name: string;
  createdAt: number;
  updatedAt: number;
  layout: {
    compositionRatio: CompositionRatio;
    splitPercent: number;
    swapOrder: boolean;
    aspectRatio: AspectRatioOption;
  };
  caption: {
    color: 'white' | 'black';
    yPercent: number;
  };
  branding: BrandingConfig;
  exportDefaults: {
    mode: 'quick' | 'remaster';
    deblurPreset: 'balanced' | 'maximum';
    resolution?: ExportResolution;
    fps?: ExportFps;
    quality?: ExportQualityPreset;
  };
}

export type ExportAttemptStatus = 'completed' | 'cancelled' | 'failed';

export interface ExportAttemptResult {
  exportAttemptId: string;
  clipId: string;
  mode: 'quick' | 'remaster';
  status: ExportAttemptStatus;
  completedAt: number;
  errorMessage?: string;
}

export interface BatchExportProgress {
  currentIndex: number; // 1-based
  totalCount: number;
  currentClipTitle: string;
  clipProgress: number; // 0-100
  overallProgress: number; // 0-100
  phase: 'preparing' | 'remastering' | 'packaging' | 'completed' | 'cancelled' | 'error';
}

export interface BatchExportResult {
  exportAttemptId: string;
  mode: 'quick' | 'remaster';
  totalRequested: number;
  completedClipIds: string[];
  failedClipIds: string[];
  zipDispatched: boolean;
  cancelled: boolean;
  totalBytes: number;
  errorMessage?: string;
}
