import React, { useState, useEffect, useCallback, useRef } from 'react';
import { platformAdapter } from '../content/platformAdapter';
import {
  YouTubeVideoState,
  CompositionRatio,
  SavedClip,
  CaptureDiagnostics,
  FrameRegionSelection,
  RenderCompositionOptions,
  RenderDiagnostics,
  BrandingConfig,
  CreatorPreset,
  BatchExportProgress,
  ExportAttemptResult,
  AspectRatioOption,
  ExportResolution,
  ExportFps,
  ExportQualityPreset,
  AiCaptionsData,
  CaptionStyleId,
  ExtensionAuthState,
} from '../shared/types';
import {
  DEFAULT_WEBSITE_BASE_URL,
  DISCONNECTED_AUTH_STATE,
} from '../shared/authBridge';
import {
  DEFAULT_PUBLIC_PRICING,
  parsePublicPricingResponse,
  PublicPricingSnapshot,
} from '../shared/pricing';
import { PlanPricingGrid } from './PlanPricingGrid';
import CaptionStyleModal, { isCaptionStylePreviewAvailable } from './CaptionStyleModal';
import { CAPTION_STYLE_IDS, CAPTION_STYLE_PRESETS } from './captionStyles';
import { extractAudioPcm16k, WHISPER_SAMPLE_RATE } from '../ai/audioExtractor';
import { alignWordsToAcousticEnvelope, segmentWordsIntoCaptions, validateAndNormalizeWords } from '../ai/captionSegmenter';
import {
  ClipkiCapabilities,
  getEffectiveCapabilities,
  getDevCapabilitiesOverride,
  setDevCapabilitiesOverride,
  PlanTier,
} from '../shared/capabilities';
import {
  loadCreatorPresets,
  saveCreatorPreset,
  deleteCreatorPreset,
  DEFAULT_BRANDING_CONFIG,
  BRANDING_STORAGE_KEY,
  sanitizeBrandingConfig,
} from '../shared/presets';
import { runBatchExport } from './batchExporter';
import {
  getAllSavedClipMetadata,
  getSavedClipById,
  LibraryLimitError,
  saveClipRecord,
  deleteSavedClipRecord,
  SavedClipRecord,
} from '../shared/clipStorage';
import {
  canSaveNewClip,
  hasValidSaveSelection,
  isFreeExportQuotaExhausted,
} from '../shared/phase1Validation';
import { formatTimestamp } from '../shared/utils';
import { getActiveVideoElement, getVideoContentBounds } from '../content/videoBounds';
import VideoTimestamp from './VideoTimestamp';
import PhonePreview from './PhonePreview';
import { fixWebmDuration } from './composer';
import { FilmstripTrimTimeline } from './FilmstripTrimTimeline';
import SavedClipsView, { BatchExportUiConfig } from './SavedClipsView';
import VideoSelectionOverlay from './VideoSelectionOverlay';
import { safePlayVideo, reportPlaybackDiagnostic } from '../shared/playbackDiagnostics';
import {
  renderVerticalCompositionInContent,
  startLiveElementRecording,
  LiveRecordingSession,
  CompositionResult,
} from './composer';
import {
  renderCompositionV2,
  UnsupportedEncoderConfigError,
} from './composerV2';
import { remasterVideo } from './remaster';
import {
  startDirectVideoRecording,
  DirectRecordingSession,
} from '../content/directCapture';
import { ClipkiIcon, ClipkiWordmark } from './ClipkiLogo';
import { M3SpikeDevTester } from '../ai/M3SpikeDevTester';
import { AnalysisJobCoordinator } from '../ai/jobCancellation';
import MomentFinderPanel, {
  clampMomentBounds,
  executeMomentFinderJob,
  INITIAL_MOMENT_FINDER_STATE,
  isYouTubeAdPlaying,
  MomentBoundsOverride,
  MomentFinderUiState,
  MomentPreviewController,
  MomentPreviewStatus,
} from './MomentFinderPanel';

type WorkflowState = 'ready' | 'recording' | 'review';
type ToastVariant = 'success' | 'error' | 'warning' | 'info';
type ThemePreference = 'dark' | 'light' | 'system';
type DefaultDownloadMode = 'ask' | 'quick' | 'remaster';

interface ClipkiSettings {
  theme: ThemePreference;
  defaultDownloadMode: DefaultDownloadMode;
  defaultSplitRatio: CompositionRatio;
  defaultCaptionColor: 'white' | 'black';
  enableRShortcut: boolean;
}

function generateUniqueClipTitle(
  rawSourceTitle: string | undefined,
  existingClips: SavedClip[],
  excludeClipId?: string
): string {
  const base = (rawSourceTitle || '').trim() || 'Untitled Clip';
  const existingTitles = new Set(
    existingClips
      .filter((c) => !excludeClipId || c.id !== excludeClipId)
      .map((c) => (c.title || '').trim().toLowerCase())
  );
  if (!existingTitles.has(base.toLowerCase())) {
    return base;
  }
  let suffix = 2;
  while (existingTitles.has(`${base} (${suffix})`.toLowerCase())) {
    suffix += 1;
  }
  return `${base} (${suffix})`;
}

const DEFAULT_SETTINGS: ClipkiSettings = {
  theme: 'dark',
  defaultDownloadMode: 'ask',
  defaultSplitRatio: '50/50',
  defaultCaptionColor: 'white',
  enableRShortcut: true,
};

interface OverlayAppProps {
  onRegisterToggle?: (toggleFn: () => void) => void;
  onRegisterFullscreen?: (fsFn: (isFullscreen: boolean) => void) => void;
  onModalChange?: (isOpen: boolean) => void;
}

// Helper to reconstruct clean binary video Blob from Chrome Extension messaging transfer
async function extractBlobFromTransfer(data: {
  dataUrl?: string;
  arrayBuffer?: any;
  mimeType?: string;
}): Promise<Blob | null> {
  const mime = data.mimeType || 'video/webm';

  if (data.dataUrl) {
    // 1. Extract pure base64 payload after the last comma to avoid any header/codec parsing bugs
    const commaIdx = data.dataUrl.lastIndexOf(',');
    const pureBase64 = commaIdx !== -1 ? data.dataUrl.slice(commaIdx + 1) : data.dataUrl;

    if (pureBase64.length > 0) {
      // Primary: Fast in-memory fetch with octet-stream header (bypasses any RFC 2397 comma-in-codec truncations)
      try {
        const sanitizedUrl = `data:application/octet-stream;base64,${pureBase64}`;
        const res = await fetch(sanitizedUrl);
        const rawBlob = await res.blob();
        if (rawBlob && rawBlob.size > 0) {
          return new Blob([rawBlob], { type: mime });
        }
      } catch (fetchErr) {
        console.warn('Clipnu: fetch dataUrl parsing failed, falling back to manual decode:', fetchErr);
      }

      // Secondary Fallback: Binary string decoding via atob
      try {
        const binStr = atob(pureBase64);
        const len = binStr.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          bytes[i] = binStr.charCodeAt(i);
        }
        return new Blob([bytes], { type: mime });
      } catch (atobErr) {
        console.warn('Clipnu: atob fallback also failed:', atobErr);
      }
    }
  }

  if (
    data.arrayBuffer &&
    typeof data.arrayBuffer.byteLength === 'number' &&
    data.arrayBuffer.byteLength > 0
  ) {
    return new Blob([data.arrayBuffer], { type: mime });
  }

  return null;
}

export const OverlayApp: React.FC<OverlayAppProps> = ({
  onRegisterToggle,
  onRegisterFullscreen,
  onModalChange,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeTab, setActiveTab] = useState<'clipping' | 'saved' | 'settings'>('clipping');
  const [videoState, setVideoState] = useState<YouTubeVideoState>(() =>
    platformAdapter.getState()
  );

  // Workflow state management: 'ready' | 'recording' | 'review'
  const [workflowState, setWorkflowState] = useState<WorkflowState>('ready');
  const [recordingElapsed, setRecordingElapsed] = useState(0);
  const [isSourcePausedOrBuffering, setIsSourcePausedOrBuffering] = useState(false);

  // Moment Finder M2.1 + M2.2 state (lives inside Clipping tab in ready mode)
  const [momentFinderState, setMomentFinderState] = useState<MomentFinderUiState>(
    INITIAL_MOMENT_FINDER_STATE
  );
  const [selectedMomentIndex, setSelectedMomentIndex] = useState<number | null>(null);
  const [editedBoundsByIndex, setEditedBoundsByIndex] = useState<
    Record<number, MomentBoundsOverride>
  >({});
  const [previewStatus, setPreviewStatus] = useState<MomentPreviewStatus>('idle');
  const momentFinderCoordinatorRef = useRef<AnalysisJobCoordinator | null>(null);
  const momentFinderAbortRef = useRef<AbortController | null>(null);
  const momentFinderStatusRef = useRef(momentFinderState.status);
  momentFinderStatusRef.current = momentFinderState.status;
  const momentPreviewControllerRef = useRef<MomentPreviewController | null>(null);
  const selectedMomentIndexRef = useRef(selectedMomentIndex);
  selectedMomentIndexRef.current = selectedMomentIndex;

  // Two Independent Region Selections: Frame 1 and Frame 2
  const [frame1, setFrame1] = useState<FrameRegionSelection | null>(null);
  const [frame2, setFrame2] = useState<FrameRegionSelection | null>(null);
  const [activeSelectingFrame, setActiveSelectingFrame] = useState<'frame1' | 'frame2' | null>(null);

  // Capture Proof of Concept Diagnostics state
  const [captureDiagnostics, setCaptureDiagnostics] = useState<CaptureDiagnostics>({
    status: 'idle',
    hasVideoTrack: false,
    hasAudioTrack: false,
    width: 0,
    height: 0,
    frameRate: 0,
  });

  // Review state controls
  const [compositionRatio, setCompositionRatio] = useState<CompositionRatio>('50/50');
  const [splitPercent, setSplitPercent] = useState<number>(50); // 20% to 80%
  const [swapOrder, setSwapOrder] = useState<boolean>(false); // false: Frame 1 top, true: Frame 2 top
  const [captionText, setCaptionText] = useState('');
  const [captionColor, setCaptionColor] = useState<'white' | 'black'>('white');
  const [captionY, setCaptionY] = useState(72); // percentage from top (10 - 90)
  const [reviewRawDuration, setReviewRawDuration] = useState(0);
  const [isTrimming, setIsTrimming] = useState(false);
  const [reviewTrimStart, setReviewTrimStart] = useState(0);
  const [reviewTrimEnd, setReviewTrimEnd] = useState(0);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewAiCaptions, setReviewAiCaptions] = useState<AiCaptionsData | null>(null);
  const [isGeneratingAiCaptions, setIsGeneratingAiCaptions] = useState(false);
  const [aiCaptionPhase, setAiCaptionPhase] = useState<
    'idle' | 'extracting' | 'initializing' | 'downloading' | 'loading' | 'transcribing' | 'completed' | 'error'
  >('idle');
  const [aiCaptionProgressText, setAiCaptionProgressText] = useState('');
  const [aiCaptionProgressPct, setAiCaptionProgressPct] = useState<number | null>(null);
  const [aiCaptionError, setAiCaptionError] = useState<string | null>(null);
  const aiCaptionTargetRef = useRef<'review' | 'edit' | null>(null);
  const [reviewCaptionStyle, setReviewCaptionStyle] = useState<CaptionStyleId | null>(null);
  const [styleModalTarget, setStyleModalTarget] = useState<'review' | 'edit' | null>(null);
  const [styleModalInitialStyle, setStyleModalInitialStyle] = useState<CaptionStyleId>('dynamic_highlight');

  // Saved clips collection (persistent in IndexedDB)
  const [savedClips, setSavedClips] = useState<SavedClip[]>([]);

  // In-memory recorded video blob URL for Review preview
  const [recordedBlobUrl, setRecordedBlobUrl] = useState<string | null>(null);
  const recordedBlobUrlRef = useRef<string | null>(null);
  const rawRecordedBlobRef = useRef<Blob | null>(null);

  // Step 04 & 04.1: Composed 1080×1920 vertical video rendering & save state
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderError, setRenderError] = useState<string | null>(null);
  const activeSaveSessionIdRef = useRef(0);
  const pendingBgInterruptNoticeRef = useRef<'new' | 'edit' | null>(null);
  const isSavingAnyClipRef = useRef(false);
  const [composedBlobUrl, setComposedBlobUrl] = useState<string | null>(null);
  const composedBlobUrlRef = useRef<string | null>(null);
  const [savedClipId, setSavedClipId] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [activePlayingClip, setActivePlayingClip] = useState<SavedClip | null>(null);
  const [downloadTargetClip, setDownloadTargetClip] = useState<SavedClip | null>(null);
  const [confirmRefresh, setConfirmRefresh] = useState(false);
  const [showSaveToast, setShowSaveToast] = useState(false);
  const [saveToastText, setSaveToastText] = useState('Clip saved to Library');
  const [saveToastVariant, setSaveToastVariant] = useState<ToastVariant>('success');
  const saveToastTimerRef = useRef<number | null>(null);
  const [showLibraryLimitModal, setShowLibraryLimitModal] = useState(false);
  const [showExportQuotaModal, setShowExportQuotaModal] = useState(false);
  const [proUpgradeFeature, setProUpgradeFeature] = useState<string | null>(null);
  const [isExportPreparing, setIsExportPreparing] = useState(false);
  const isExportStartingRef = useRef(false);
  const [publicPricing, setPublicPricing] = useState<PublicPricingSnapshot>(DEFAULT_PUBLIC_PRICING);

  useEffect(() => {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ type: 'GET_PUBLIC_PRICING' }, (res) => {
          if (!chrome.runtime.lastError && res?.ok && res.pricing) {
            setPublicPricing(parsePublicPricingResponse(res.pricing));
          }
        });
      }
    } catch {}
  }, []);

  const openProUpgradePrompt = useCallback((featureName: string) => {
    setProUpgradeFeature(featureName);
  }, []);
  const [hasSeenOnboarding, setHasSeenOnboarding] = useState<boolean>(true);
  const [showQualityFaq, setShowQualityFaq] = useState<boolean>(false);
  const [ytQualityLabel, setYtQualityLabel] = useState<string>('');
  const [settings, setSettings] = useState<ClipkiSettings>(DEFAULT_SETTINGS);
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches;
    } catch {
      return false;
    }
  });
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [authState, setAuthState] = useState<ExtensionAuthState>(DISCONNECTED_AUTH_STATE);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [authCodeInput, setAuthCodeInput] = useState('');
  const [showManualConnectCode, setShowManualConnectCode] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  // Clipki 2.0 M1: Capability abstraction (Free default; DEV-only explicit override)
  const [capabilities, setCapabilities] = useState<ClipkiCapabilities>(() => getEffectiveCapabilities());
  const [devPlanOverride, setDevPlanOverride] = useState<PlanTier | null>(() => getDevCapabilitiesOverride());

  // Keep extension capabilities synced with authoritative backend entitlement
  useEffect(() => {
    const entitlement =
      authState.status === 'connected'
        ? {
            plan: authState.plan,
            licenceType: authState.licenceType,
            status: authState.entitlementStatus || 'active',
            expiresAt: authState.expiresAt,
          }
        : null;
    setCapabilities(getEffectiveCapabilities(entitlement));
  }, [authState, devPlanOverride]);

  // Clipki 2.0 M1: Presets, Branding (preview/config only), and Batch Export state
  const [presets, setPresets] = useState<CreatorPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [showPresetSaveRow, setShowPresetSaveRow] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [branding, setBranding] = useState<BrandingConfig>(DEFAULT_BRANDING_CONFIG);
  const [isBatchExporting, setIsBatchExporting] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchExportProgress | null>(null);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  // Load onboarding flag & settings from chrome.storage.local (with one-time safe migration from legacy localStorage)
  useEffect(() => {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.get(['clipki_onboarded', 'clipki_settings'], (res) => {
          if (chrome.runtime.lastError) return;

          const toMigrate: Record<string, any> = {};

          if (typeof res?.clipki_onboarded === 'boolean') {
            setHasSeenOnboarding(res.clipki_onboarded);
          } else {
            try {
              const legacyOnboarded = localStorage.getItem('clipki_onboarded');
              if (legacyOnboarded === 'true' || legacyOnboarded === 'false') {
                const val = legacyOnboarded === 'true';
                setHasSeenOnboarding(val);
                toMigrate.clipki_onboarded = val;
              } else {
                setHasSeenOnboarding(false);
              }
            } catch {
              setHasSeenOnboarding(false);
            }
          }

          if (res?.clipki_settings && typeof res.clipki_settings === 'object') {
            setSettings({ ...DEFAULT_SETTINGS, ...res.clipki_settings });
          } else {
            try {
              const rawLegacy = localStorage.getItem('clipki_settings');
              if (rawLegacy) {
                const parsed = JSON.parse(rawLegacy);
                if (parsed && typeof parsed === 'object') {
                  const merged = { ...DEFAULT_SETTINGS, ...parsed };
                  setSettings(merged);
                  toMigrate.clipki_settings = merged;
                }
              }
            } catch {}
          }

          if (Object.keys(toMigrate).length > 0) {
            try {
              chrome.storage.local.set(toMigrate);
            } catch {}
          }
        });
      } else {
        setHasSeenOnboarding(localStorage.getItem('clipki_onboarded') === 'true');
        const raw = localStorage.getItem('clipki_settings');
        if (raw) {
          setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) });
        }
      }
    } catch {
      setHasSeenOnboarding(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersLight(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const updateSettings = useCallback((patch: Partial<ClipkiSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          chrome.storage.local.set({ clipki_settings: next });
        } else {
          localStorage.setItem('clipki_settings', JSON.stringify(next));
        }
      } catch {}
      return next;
    });
  }, []);

  // Detect YouTube playback quality so Studio can show a helpful tip if < 1080p
  useEffect(() => {
    if (!isOpen || !videoState.isVideoPage) {
      setYtQualityLabel('');
      return;
    }
    const readQuality = () => {
      try {
        const moviePlayer = document.getElementById('movie_player') as any;
        const q = typeof moviePlayer?.getPlaybackQuality === 'function'
          ? moviePlayer.getPlaybackQuality()
          : '';
        setYtQualityLabel(q || '');
      } catch {
        setYtQualityLabel('');
      }
    };
    readQuality();
    const timer = window.setInterval(readQuality, 2500);
    return () => window.clearInterval(timer);
  }, [isOpen, videoState.isVideoPage, videoState.videoId]);

  const resolvedTheme: 'dark' | 'light' =
    settings.theme === 'system' ? (systemPrefersLight ? 'light' : 'dark') : settings.theme;

  // Library inline editor state (only rendered inside Library tab)
  const [editingClip, setEditingClip] = useState<SavedClip | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBlobUrl, setEditBlobUrl] = useState<string | null>(null);
  const editBlobUrlRef = useRef<string | null>(null);
  const [editSplitPercent, setEditSplitPercent] = useState<number>(50);
  const [editCompositionRatio, setEditCompositionRatio] = useState<CompositionRatio>('50/50');
  const [editSwapOrder, setEditSwapOrder] = useState<boolean>(false);
  const [editCaptionText, setEditCaptionText] = useState('');
  const [editCaptionColor, setEditCaptionColor] = useState<'white' | 'black'>('white');
  const [editCaptionY, setEditCaptionY] = useState(72);
  const [editAiCaptions, setEditAiCaptions] = useState<AiCaptionsData | null>(null);
  const [editCaptionStyle, setEditCaptionStyle] = useState<CaptionStyleId | null>(null);
  const [editRawDuration, setEditRawDuration] = useState(0);
  const [editTrimStart, setEditTrimStart] = useState(0);
  const [editTrimEnd, setEditTrimEnd] = useState(0);
  const [editFrame1, setEditFrame1] = useState<FrameRegionSelection | null>(null);
  const [editFrame2, setEditFrame2] = useState<FrameRegionSelection | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editRenderProgress, setEditRenderProgress] = useState(0);
  const [editRenderError, setEditRenderError] = useState<string | null>(null);
  const [isRemastering, setIsRemastering] = useState(false);
  const [remasterProgress, setRemasterProgress] = useState(0);
  const [remasterResolution, setRemasterResolution] = useState<ExportResolution>('1080p');
  const [deblurPreset, setDeblurPreset] = useState<'balanced' | 'maximum'>('balanced');
  const [downloadChoice, setDownloadChoice] = useState<'quick_1080p' | 'enhanced_1080p' | 'enhanced_2k'>('enhanced_1080p');

  // Clipki 2.0 M2: Export format & quality controls (Free defaults: 9:16, 1080p, 30fps, standard)
  const [exportAspectRatio, setExportAspectRatio] = useState<AspectRatioOption>('9:16');
  const [exportResolution, setExportResolution] = useState<ExportResolution>('1080p');
  const [exportFps, setExportFps] = useState<ExportFps>(30);
  const [exportQuality, setExportQuality] = useState<ExportQualityPreset>('standard');
  const [editAspectRatio, setEditAspectRatio] = useState<AspectRatioOption>('9:16');
  const [renderFallbackPrompt, setRenderFallbackPrompt] = useState<{
    message: string;
    target: 'review' | 'edit' | 'remaster';
    requestedResolution: ExportResolution;
    requestedFps: ExportFps;
  } | null>(null);
  const modalVideoRef = useRef<HTMLVideoElement>(null);
  const playbackModalRef = useRef<HTMLDivElement>(null);
  const downloadModalRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const liveRecordingSessionRef = useRef<LiveRecordingSession | null>(null);
  const directSessionRef = useRef<DirectRecordingSession | null>(null);
  const isDirectCaptureRef = useRef<boolean>(true);
  const [isDirectCapture, setIsDirectCapture] = useState<boolean>(true);
  const lastComposedResultRef = useRef<CompositionResult | null>(null);

  const closeModal = useCallback(() => {
    if (modalVideoRef.current) {
      try {
        modalVideoRef.current.pause();
        modalVideoRef.current.removeAttribute('src');
        modalVideoRef.current.load();
      } catch {}
    }
    setActivePlayingClip((prev) => {
      if (prev?.blobUrl) {
        try {
          URL.revokeObjectURL(prev.blobUrl);
        } catch {}
      }
      return null;
    });
  }, []);

  useEffect(() => {
    onModalChange?.(Boolean(activePlayingClip));
  }, [activePlayingClip, onModalChange]);

  const setBlobUrl = useCallback((url: string | null) => {
    if (recordedBlobUrlRef.current && recordedBlobUrlRef.current !== url) {
      URL.revokeObjectURL(recordedBlobUrlRef.current);
    }
    recordedBlobUrlRef.current = url;
    setRecordedBlobUrl(url);
  }, []);

  const setComposedUrl = useCallback((url: string | null) => {
    if (composedBlobUrlRef.current && composedBlobUrlRef.current !== url) {
      URL.revokeObjectURL(composedBlobUrlRef.current);
    }
    composedBlobUrlRef.current = url;
    setComposedBlobUrl(url);
  }, []);

  // Load presets & branding config on startup
  useEffect(() => {
    loadCreatorPresets().then(setPresets).catch(() => {});
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.get([BRANDING_STORAGE_KEY], (res) => {
          if (chrome.runtime.lastError) return;
          if (res?.[BRANDING_STORAGE_KEY]) {
            setBranding(sanitizeBrandingConfig(res[BRANDING_STORAGE_KEY]));
          }
        });
      } else {
        const raw = localStorage.getItem(BRANDING_STORAGE_KEY);
        if (raw) setBranding(sanitizeBrandingConfig(JSON.parse(raw)));
      }
    } catch {}
  }, []);

  const updateBranding = useCallback((patch: Partial<BrandingConfig>) => {
    setBranding((prev) => {
      const next = sanitizeBrandingConfig({ ...prev, ...patch });
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          chrome.storage.local.set({ [BRANDING_STORAGE_KEY]: next });
        } else {
          localStorage.setItem(BRANDING_STORAGE_KEY, JSON.stringify(next));
        }
      } catch {}
      return next;
    });
  }, []);

  // Load lightweight saved clip metadata from IndexedDB on startup (blobs loaded on demand)
  useEffect(() => {
    let isMounted = true;

    getAllSavedClipMetadata(capabilities.savedClipsMax).then((records) => {
      if (!isMounted) return;
      const loaded: SavedClip[] = records.map((rec) => ({
        id: rec.id,
        title: rec.title,
        duration: rec.duration,
        thumbnailUrl: rec.thumbnailUrl,
        savedAt: rec.savedAt,
        compositionRatio: rec.compositionRatio,
        splitPercent: rec.splitPercent,
        swapOrder: rec.swapOrder,
        captionText: rec.captionText,
        captionColor: rec.captionColor,
        captionY: rec.captionY,
        trimStart: rec.trimStart,
        trimEnd: rec.trimEnd,
        blobSize: rec.blobSize,
        mimeType: rec.mimeType,
        isDirectElement: rec.isDirectElement,
        hasRawBlob: rec.hasRawBlob,
        aiCaptions: rec.aiCaptions,
      }));
      setSavedClips(loaded);
    });

    return () => {
      isMounted = false;
    };
  }, []);

  // Cleanup blob URLs on unmount
  useEffect(() => {
    return () => {
      if (recordedBlobUrlRef.current) {
        URL.revokeObjectURL(recordedBlobUrlRef.current);
        recordedBlobUrlRef.current = null;
      }
      if (composedBlobUrlRef.current) {
        URL.revokeObjectURL(composedBlobUrlRef.current);
        composedBlobUrlRef.current = null;
      }
      if (saveToastTimerRef.current) {
        window.clearTimeout(saveToastTimerRef.current);
        saveToastTimerRef.current = null;
      }
      if (editBlobUrlRef.current) {
        URL.revokeObjectURL(editBlobUrlRef.current);
        editBlobUrlRef.current = null;
      }
    };
  }, []);

  // Re-sync auth & usage state when opening Settings or Library tab
  useEffect(() => {
    if (activeTab !== 'settings' && activeTab !== 'saved') return;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ type: 'AUTH_GET_STATUS' }, (res: ExtensionAuthState | undefined) => {
          setAuthLoading(false);
          if (chrome.runtime.lastError || !res) return;
          setAuthState(res);
        });
      } else {
        setAuthLoading(false);
      }
    } catch {
      setAuthLoading(false);
    }
  }, [activeTab]);

  // Load initial extension auth status from background service worker
  useEffect(() => {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ type: 'AUTH_GET_STATUS' }, (res: ExtensionAuthState | undefined) => {
          setAuthLoading(false);
          if (chrome.runtime.lastError || !res) {
            setAuthState({
              ...DISCONNECTED_AUTH_STATE,
              backendReachable: false,
              errorMessage: 'Unable to read extension session. Try reloading the tab.',
            });
            return;
          }
          setAuthState(res);
        });
      } else {
        setAuthLoading(false);
      }
    } catch {
      setAuthLoading(false);
    }
  }, []);

  // Listen for real-time RENDER_PROGRESS_UPDATE and AUTH_STATUS_CHANGED from background
  useEffect(() => {
    const handleExtensionMessage = (msg: any) => {
      if (msg && msg.type === 'RENDER_PROGRESS_UPDATE') {
        const prog = typeof msg.payload?.progress === 'number' ? msg.payload.progress : 0;
        setRenderProgress(prog);
      } else if (msg && msg.type === 'AUTH_STATUS_CHANGED' && msg.payload) {
        setAuthState(msg.payload as ExtensionAuthState);
      }
    };

    chrome.runtime.onMessage.addListener(handleExtensionMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(handleExtensionMessage);
    };
  }, []);

  // Refs for current states to ensure keyboard listener always accesses latest values
  const workflowStateRef = useRef(workflowState);
  workflowStateRef.current = workflowState;
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const toggle = useCallback(() => {
    setIsOpen((prev) => {
      const next = !prev;
      if (!next && !isDirectCaptureRef.current) {
        chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }, () => {
          if (chrome.runtime.lastError) {}
        });
      }
      return next;
    });
  }, []);

  const close = useCallback(() => {
    if (workflowStateRef.current === 'recording') {
      return;
    }
    setIsOpen(false);
    setActiveSelectingFrame(null);
    if (!isDirectCaptureRef.current) {
      chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }, () => {
        if (chrome.runtime.lastError) {}
      });
    }
  }, []);

  const setFullscreenState = useCallback((fs: boolean) => {
    setIsFullscreen(fs);
  }, []);

  useEffect(() => {
    if (onRegisterToggle) {
      onRegisterToggle(toggle);
    }
  }, [onRegisterToggle, toggle]);

  useEffect(() => {
    if (onRegisterFullscreen) {
      onRegisterFullscreen(setFullscreenState);
    }
  }, [onRegisterFullscreen, setFullscreenState]);

  useEffect(() => {
    const unsubscribe = platformAdapter.subscribeState((newState) => {
      setVideoState(newState);
    });
    return unsubscribe;
  }, []);

  const getMomentPreviewController = useCallback((): MomentPreviewController => {
    if (!momentPreviewControllerRef.current) {
      momentPreviewControllerRef.current = new MomentPreviewController({
        getVideo: getActiveVideoElement,
        playVideo: (video) => safePlayVideo(video, { context: 'moment-finder-preview' }),
        isAdPlaying: () => isYouTubeAdPlaying(document),
        onStatusChange: setPreviewStatus,
        onBlocked: (reason) => triggerToast(reason, 'error'),
      });
    }
    return momentPreviewControllerRef.current;
  }, []);

  const cancelMomentFinderJob = useCallback((markCancelled = false) => {
    const wasTranscribing = momentFinderStatusRef.current === 'transcribing';
    if (momentFinderAbortRef.current) {
      momentFinderAbortRef.current.abort();
      momentFinderAbortRef.current = null;
    }
    momentFinderCoordinatorRef.current?.cancelAll();
    if (wasTranscribing && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ type: 'AI_SPIKE_CANCEL' }, () => {
        if (chrome.runtime.lastError) {}
      });
    }
    if (markCancelled) {
      setMomentFinderState({
        ...INITIAL_MOMENT_FINDER_STATE,
        status: 'cancelled',
        message: 'Moment analysis cancelled.',
      });
    }
  }, []);

  // Cancel in-flight Moment Finder jobs, stop preview, and clear stale results on navigation/unmount
  useEffect(() => {
    momentPreviewControllerRef.current?.stop({ pauseVideo: false });
    cancelMomentFinderJob(false);
    setMomentFinderState(INITIAL_MOMENT_FINDER_STATE);
    setSelectedMomentIndex(null);
    setEditedBoundsByIndex({});
    setPreviewStatus('idle');
    return () => {
      momentPreviewControllerRef.current?.stop({ pauseVideo: false });
      cancelMomentFinderJob(false);
    };
  }, [videoState.videoId, cancelMomentFinderJob]);

  const handleFindMoments = useCallback(() => {
    if (!capabilities.canUseMomentFinder) {
      openProUpgradePrompt('Moment Finder');
      return;
    }
    if (
      momentFinderStatusRef.current === 'extracting' ||
      momentFinderStatusRef.current === 'transcribing' ||
      momentFinderStatusRef.current === 'scoring'
    ) {
      return;
    }
    momentPreviewControllerRef.current?.stop({ pauseVideo: false });
    setSelectedMomentIndex(null);
    setEditedBoundsByIndex({});
    cancelMomentFinderJob(false);
    if (!momentFinderCoordinatorRef.current) {
      momentFinderCoordinatorRef.current = new AnalysisJobCoordinator();
    }
    const controller = new AbortController();
    momentFinderAbortRef.current = controller;
    const jobToken = momentFinderCoordinatorRef.current.startJob(
      'moment-finder',
      videoState.videoId || null
    );
    const currentUrl = typeof window !== 'undefined' ? window.location.href : '';
    void executeMomentFinderJob({
      url: currentUrl,
      videoElement: getActiveVideoElement(),
      jobToken,
      signal: controller.signal,
      onStateUpdate: setMomentFinderState,
    });
  }, [cancelMomentFinderJob, videoState.videoId, capabilities.canUseMomentFinder, openProUpgradePrompt]);

  const handleSelectMoment = useCallback((idx: number) => {
    if (selectedMomentIndexRef.current !== idx) {
      momentPreviewControllerRef.current?.stop({ pauseVideo: false });
    }
    setSelectedMomentIndex(idx);
  }, []);

  const handlePreviewMoment = useCallback(
    (idx: number) => {
      const moment = momentFinderState.moments[idx];
      if (!moment) return;
      setSelectedMomentIndex(idx);
      const bounds = editedBoundsByIndex[idx] ?? { start: moment.start, end: moment.end };
      void getMomentPreviewController().start(bounds);
    },
    [momentFinderState.moments, editedBoundsByIndex, getMomentPreviewController]
  );

  const handlePausePreview = useCallback(() => {
    momentPreviewControllerRef.current?.pause();
  }, []);

  const handleResumePreview = useCallback(() => {
    void momentPreviewControllerRef.current?.resume();
  }, []);

  const handleStopPreview = useCallback(() => {
    momentPreviewControllerRef.current?.stop({ pauseVideo: true });
  }, []);

  const handleAdjustBounds = useCallback(
    (idx: number, deltaStart: number, deltaEnd: number) => {
      const moment = momentFinderState.moments[idx];
      if (!moment) return;
      const vidDuration = getActiveVideoElement()?.duration ?? videoState.duration;
      setEditedBoundsByIndex((prev) => {
        const current = prev[idx] ?? { start: moment.start, end: moment.end };
        const clamped = clampMomentBounds(
          current.start + deltaStart,
          current.end + deltaEnd,
          vidDuration
        );
        if (
          selectedMomentIndexRef.current === idx &&
          momentPreviewControllerRef.current?.getStatus() !== 'idle'
        ) {
          momentPreviewControllerRef.current?.updateBounds(clamped);
        }
        return { ...prev, [idx]: clamped };
      });
    },
    [momentFinderState.moments, videoState.duration]
  );

  const handleResetBounds = useCallback(
    (idx: number) => {
      const moment = momentFinderState.moments[idx];
      if (!moment) return;
      setEditedBoundsByIndex((prev) => {
        if (!(idx in prev)) return prev;
        const next = { ...prev };
        delete next[idx];
        return next;
      });
      if (
        selectedMomentIndexRef.current === idx &&
        momentPreviewControllerRef.current?.getStatus() !== 'idle'
      ) {
        momentPreviewControllerRef.current?.updateBounds({
          start: moment.start,
          end: moment.end,
        });
      }
    },
    [momentFinderState.moments]
  );

  // Shared state-transition functions
  const startRecording = useCallback(async () => {
    if (workflowStateRef.current === 'ready') {
      momentPreviewControllerRef.current?.stop({ pauseVideo: false });
      setActiveSelectingFrame(null);
      setRecordingElapsed(0);
      setBlobUrl(null);
      setComposedUrl(null);
      setSavedClipId(null);
      setHasUnsavedChanges(false);
      setReviewRawDuration(0);
      setReviewTrimStart(0);
      setReviewTrimEnd(0);
      setReviewTitle(videoState.title || 'Untitled Clip');
      setCompositionRatio(settings.defaultSplitRatio);
      setSplitPercent(
        settings.defaultSplitRatio === '30/70' ? 30 : settings.defaultSplitRatio === '70/30' ? 70 : 50
      );
      setCaptionColor(settings.defaultCaptionColor);
      setRenderError(null);
      setIsRendering(false);
      setRenderProgress(0);
      setReviewAiCaptions(null);
      setReviewCaptionStyle(null);
      setStyleModalTarget((prev) => (prev === 'review' ? null : prev));
      setAiCaptionPhase('idle');
      setAiCaptionError(null);
      setAiCaptionProgressPct(null);
      setAiCaptionProgressText('');
      lastComposedResultRef.current = null;

      const activePlatform = videoState.platform || (videoState.isYouTube ? 'youtube' : 'unsupported');
      if ((activePlatform === 'twitch' || activePlatform === 'kick') && !capabilities.canUseMultiPlatform) {
        triggerToast('Twitch & Kick clipping require Clipki Pro. Upgrade to Pro to unlock multi-platform clipping.', 'warning');
        openProUpgradePrompt('Multi-Platform Clipping');
        return;
      }

      const ytVid = getActiveVideoElement();
      if (!ytVid) {
        triggerToast('No active video player found on this page.', 'error');
        return;
      }
      if ((ytVid as any).mediaKeys) {
        triggerToast('DRM-protected streams cannot be recorded.', 'error');
        return;
      }
      if (ytVid.readyState < 1 && ytVid.videoWidth === 0) {
        triggerToast('Video stream is not ready yet. Start playback and try again.', 'warning');
        return;
      }

      // Update frame selections with fresh viewport and content bounds right at recording start
      const freshBounds = getVideoContentBounds();
      const freshVp = { width: window.innerWidth, height: window.innerHeight };
      if (freshBounds) {
        setFrame1((prev) => (prev ? { ...prev, contentBounds: freshBounds, viewport: freshVp } : null));
        setFrame2((prev) => (prev ? { ...prev, contentBounds: freshBounds, viewport: freshVp } : null));
      }

      // Synchronously hide all selection box layers immediately so they never appear in recordings
      try {
        const overlayHost = document.getElementById('clipnu-overlay-host');
        if (overlayHost) {
          overlayHost.setAttribute('data-recording', 'true');
        }
        const shadowRoot = overlayHost?.shadowRoot;
        if (shadowRoot) {
          const shadowApp = shadowRoot.getElementById('clipnu-shadow-root');
          if (shadowApp) shadowApp.setAttribute('data-recording', 'true');

          const allBoxes = shadowRoot.querySelectorAll(
            '.clipnu-selection-layer, .clipnu-region-box, .clipnu-region-close-btn, .clipnu-resize-handle, .clipnu-region-tag'
          );
          allBoxes.forEach((el) => {
            const h = el as HTMLElement;
            h.style.setProperty('display', 'none', 'important');
            h.style.setProperty('visibility', 'hidden', 'important');
            h.style.setProperty('opacity', '0', 'important');
            h.style.setProperty('pointer-events', 'none', 'important');
          });
        }
      } catch {}

      // If YouTube is paused, start playback and wait briefly for active frames so recording doesn't capture frozen frames
      if (ytVid.paused) {
        try {
          const moviePlayer = document.getElementById('movie_player') as any;
          if (moviePlayer && typeof moviePlayer.playVideo === 'function') {
            moviePlayer.playVideo();
          } else {
            ytVid.play().catch(() => {});
          }
          await new Promise<void>((resolvePlay) => {
            if (!ytVid.paused && ytVid.readyState >= 3) {
              resolvePlay();
              return;
            }
            const onPlaying = () => {
              ytVid.removeEventListener('playing', onPlaying);
              resolvePlay();
            };
            ytVid.addEventListener('playing', onPlaying, { once: true });
            setTimeout(() => {
              ytVid.removeEventListener('playing', onPlaying);
              resolvePlay();
            }, 600);
          });
        } catch {
          ytVid.play().catch(() => {});
        }
      }

      // 1. Primary Engine: Direct Video Element Capture (0% GPU/Monitor overhead, 100% clean video)
      const directSession = await startDirectVideoRecording();
      if (directSession) {
        directSessionRef.current = directSession;
        isDirectCaptureRef.current = true;
        setIsDirectCapture(true);
        setWorkflowState('recording');
        setCaptureDiagnostics({
          status: 'active',
          hasVideoTrack: true,
          hasAudioTrack: true,
          width: ytVid.videoWidth || 1920,
          height: ytVid.videoHeight || 1080,
          frameRate: 30,
        });
        return;
      }

      // 2. Fallback Engine: Background Tab Capture (if direct element capture unavailable)
      isDirectCaptureRef.current = false;
      setIsDirectCapture(false);
      setWorkflowState('recording');

      setCaptureDiagnostics({
        status: 'active',
        hasVideoTrack: true,
        hasAudioTrack: true,
        width: 1920,
        height: 1080,
        frameRate: 30,
      });

      chrome.runtime.sendMessage({ type: 'START_TAB_CAPTURE' }, (response) => {
        if (chrome.runtime.lastError) {
          console.warn('Clipnu: tab capture message error:', chrome.runtime.lastError.message);
        }
        if (response && response.status === 'error') {
          console.error('Clipnu: Tab capture error:', response.errorMessage);
          setRenderError(response.errorMessage || 'Failed to start tab recording');
        } else if (response) {
          setCaptureDiagnostics({
            status: 'active',
            hasVideoTrack: true,
            hasAudioTrack: true,
            width: response.width || 1920,
            height: response.height || 1080,
            frameRate: 30,
          });
        }
      });
    }
  }, [setBlobUrl, setComposedUrl, videoState.platform, videoState.isYouTube, videoState.title, capabilities.canUseMultiPlatform]);

  const stopRecording = useCallback(async () => {
    if (workflowStateRef.current === 'recording') {
      // Keep selection layer completely hidden while recording stops and throughout review mode!
      // (NEVER restore selection boxes before STOP_TAB_CAPTURE has finished recording)
      try {
        const overlayHost = document.getElementById('clipnu-overlay-host');
        if (overlayHost) {
          overlayHost.setAttribute('data-recording', 'true');
        }
      } catch {}

      setComposedUrl(null);
      setSavedClipId(null);
      setHasUnsavedChanges(false);
      setReviewRawDuration(0);
      setReviewTrimStart(0);
      setReviewTrimEnd(0);
      setReviewTitle(videoState.title || 'Untitled Clip');
      setCompositionRatio(settings.defaultSplitRatio);
      setSplitPercent(
        settings.defaultSplitRatio === '30/70' ? 30 : settings.defaultSplitRatio === '70/30' ? 70 : 50
      );
      setCaptionColor(settings.defaultCaptionColor);
      setRenderError(null);
      setReviewAiCaptions(null);
      setReviewCaptionStyle(null);
      setStyleModalTarget((prev) => (prev === 'review' ? null : prev));
      setAiCaptionPhase('idle');
      setAiCaptionError(null);
      setAiCaptionProgressPct(null);
      setAiCaptionProgressText('');

      // 1. Primary: Stop Direct Video Element Recording if active
      if (directSessionRef.current) {
        try {
          const session = directSessionRef.current;
          directSessionRef.current = null;
          const rawStoppedBlob = await session.stop();
          const rawBlob =
            rawStoppedBlob && rawStoppedBlob.size > 0
              ? await fixWebmDuration(rawStoppedBlob, Math.max(0.5, recordingElapsed || 1)).catch(() => rawStoppedBlob)
              : rawStoppedBlob;

          if (!rawBlob || rawBlob.size === 0) {
            restoreSelectionBoxes();
            setWorkflowState('ready');
            setCaptureDiagnostics({
              status: 'error',
              hasVideoTrack: false,
              hasAudioTrack: false,
              width: 0,
              height: 0,
              frameRate: 0,
              errorMessage: 'Recorded output was empty or blocked by stream restrictions.',
            });
            triggerToast('Recording failed: empty or DRM-restricted stream.', 'error');
            return;
          }

          setWorkflowState('review');
          lastComposedResultRef.current = null;

          rawRecordedBlobRef.current = rawBlob;
          const previewUrl = URL.createObjectURL(rawBlob);
          setBlobUrl(previewUrl);

          setCaptureDiagnostics({
            status: 'stopped',
            hasVideoTrack: true,
            hasAudioTrack: true,
            width: 1920,
            height: 1080,
            frameRate: 30,
            blobSize: rawBlob?.size || 0,
            blobDuration: recordingElapsed || 0,
            mimeType: rawBlob?.type || 'video/webm',
          });
          return;
        } catch (directStopErr: any) {
          console.warn('Clipnu: Direct capture stop warning:', directStopErr);
        }
      }

      // 2. Fallback: Stop tab capture session in offscreen document
      try {
        const diagnostics: any = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({ type: 'STOP_TAB_CAPTURE' }, (response) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve(response);
            }
          });
        });

        // Set workflow state to review ONLY AFTER capture has fully stopped
        setWorkflowState('review');

        lastComposedResultRef.current = null;

        // Reconstruct binary video Blob using robust dataUrl or arrayBuffer
        let rawBlob: Blob | null = await extractBlobFromTransfer(diagnostics || {});
        if (rawBlob && rawBlob.size > 0) {
          rawBlob = await fixWebmDuration(rawBlob, Math.max(0.5, diagnostics?.durationSeconds || recordingElapsed || 1)).catch(() => rawBlob);
        }

        if (!rawBlob || rawBlob.size === 0) {
          // Fallback: query offscreen document directly
          try {
            const blobInfo: any = await new Promise((resolve) => {
              chrome.runtime.sendMessage({ type: 'OFFSCREEN_GET_RECORDING_BLOB' }, resolve);
            });
            if (blobInfo) {
              rawBlob = await extractBlobFromTransfer(blobInfo);
            }
          } catch (getErr) {
            console.warn('Clipnu: Error querying offscreen recording blob:', getErr);
          }
        }

        if (rawBlob && rawBlob.size > 0) {
          rawRecordedBlobRef.current = rawBlob;
          const previewUrl = URL.createObjectURL(rawBlob);
          setComposedUrl(null);
          setBlobUrl(previewUrl);
        } else {
          console.warn('Clipnu: Could not reconstruct valid video blob from recording response');
        }

        setCaptureDiagnostics({
          status: 'stopped',
          hasVideoTrack: true,
          hasAudioTrack: true,
          width: 1920,
          height: 1080,
          frameRate: 30,
          blobSize: rawBlob?.size || diagnostics?.blobSize || 0,
          blobDuration: diagnostics?.blobDuration || recordingElapsed || 0,
          mimeType: rawBlob?.type || diagnostics?.mimeType || 'video/webm',
        });
      } catch (stopErr: any) {
        console.error('Clipnu: Error stopping recording session:', stopErr);
        setRenderError(stopErr?.message || 'Failed to complete recording');
      }
    }
  }, [recordingElapsed, setBlobUrl, setComposedUrl]);

  const restoreSelectionBoxes = useCallback(() => {
    try {
      const overlayHost = document.getElementById('clipnu-overlay-host');
      if (overlayHost) {
        overlayHost.removeAttribute('data-recording');
        const shadowApp = overlayHost.shadowRoot?.getElementById('clipnu-shadow-root');
        if (shadowApp) shadowApp.removeAttribute('data-recording');
        const allBoxes = overlayHost.shadowRoot?.querySelectorAll(
          '.clipnu-selection-layer, .clipnu-region-box, .clipnu-region-close-btn, .clipnu-resize-handle, .clipnu-region-tag'
        );
        allBoxes?.forEach((el) => {
          const h = el as HTMLElement;
          h.style.removeProperty('display');
          h.style.removeProperty('visibility');
          h.style.removeProperty('opacity');
          h.style.removeProperty('pointer-events');
        });
      }
    } catch {}
  }, []);

  const triggerToast = useCallback((message: string, variant: ToastVariant = 'info') => {
    if (saveToastTimerRef.current) window.clearTimeout(saveToastTimerRef.current);
    setSaveToastText(message);
    setSaveToastVariant(variant);
    setShowSaveToast(true);
    saveToastTimerRef.current = window.setTimeout(() => setShowSaveToast(false), 3200);
  }, []);

  const closeEditClip = useCallback(() => {
    if (editBlobUrlRef.current) {
      URL.revokeObjectURL(editBlobUrlRef.current);
      editBlobUrlRef.current = null;
    }
    setEditBlobUrl(null);
    setEditingClip(null);
    setEditCaptionStyle(null);
    setStyleModalTarget((prev) => (prev === 'edit' ? null : prev));
    setIsSavingEdit(false);
    setEditRenderProgress(0);
    setEditRenderError(null);
  }, [capabilities.canEditClips, openProUpgradePrompt, triggerToast]);

  const handleStartEditClip = useCallback(async (clip: SavedClip) => {
    if (!capabilities.canEditClips) {
      openProUpgradePrompt('Clip Editing');
      return;
    }
    let rawBlob = clip.rawBlob;
    let frame1Val = clip.frame1 ?? null;
    let frame2Val = clip.frame2 ?? null;
    if (!rawBlob) {
      const record = await getSavedClipById(clip.id);
      if (record) {
        rawBlob = record.rawBlob;
        frame1Val = record.frame1 ?? frame1Val;
        frame2Val = record.frame2 ?? frame2Val;
      }
    }
    if (!rawBlob) {
      triggerToast('This clip cannot be edited because its source recording is unavailable.', 'warning');
      return;
    }
    if (editBlobUrlRef.current) {
      URL.revokeObjectURL(editBlobUrlRef.current);
      editBlobUrlRef.current = null;
    }
    const rawUrl = URL.createObjectURL(rawBlob);
    editBlobUrlRef.current = rawUrl;
    setEditBlobUrl(rawUrl);
    setEditingClip({ ...clip, rawBlob, frame1: frame1Val, frame2: frame2Val });
    setEditTitle(clip.title || 'Untitled Clip');
    setEditSplitPercent(typeof clip.splitPercent === 'number' ? clip.splitPercent : 50);
    setEditCompositionRatio(clip.compositionRatio || '50/50');
    setEditSwapOrder(Boolean(clip.swapOrder));
    setEditCaptionText(clip.captionText || '');
    setEditCaptionColor(clip.captionColor || 'white');
    setEditCaptionY(typeof clip.captionY === 'number' ? clip.captionY : 72);
    setEditAiCaptions(clip.aiCaptions || null);
    setEditCaptionStyle(EXPERIMENTAL_CAPTION_STYLING_PAUSED ? null : (clip.captionStyle ?? null));
    setStyleModalTarget(null);
    setEditFrame1(frame1Val);
    setEditFrame2(frame2Val);
    setEditRawDuration(clip.duration || 0);
    setEditTrimStart(typeof clip.trimStart === 'number' ? clip.trimStart : 0);
    setEditTrimEnd(typeof clip.trimEnd === 'number' && clip.trimEnd > 0 ? clip.trimEnd : clip.duration || 0);
    setEditAspectRatio(clip.aspectRatio || '9:16');
    setIsSavingEdit(false);
    setEditRenderProgress(0);
    setEditRenderError(null);
  }, [capabilities.canEditClips, openProUpgradePrompt, triggerToast]);

  const handleSaveEditedClip = useCallback(async () => {
    if (!capabilities.canEditClips) {
      openProUpgradePrompt('Clip Editing');
      return;
    }
    if (!editingClip || !editingClip.rawBlob || isSavingEdit) return;
    setIsSavingEdit(true);
    setEditRenderProgress(5);
    setEditRenderError(null);

    const hasAnyFrame = Boolean(editFrame1 || editFrame2);
    const effectiveFrame1: FrameRegionSelection | null = hasAnyFrame
      ? editFrame1
      : {
          id: 'frame1',
          normalized: { x: 0, y: 0, width: 1, height: 1 },
          contentBounds: { left: 0, top: 0, width: 1920, height: 1080, videoWidth: 1920, videoHeight: 1080 },
          viewport: { width: window.innerWidth, height: window.innerHeight },
          timestamp: Date.now(),
          isComplete: true,
        };

    const effectiveAspectRatio: AspectRatioOption = capabilities.allowedAspectRatios.includes(editAspectRatio)
      ? editAspectRatio
      : '9:16';
    const effectiveResolution: ExportResolution = capabilities.allowedResolutions.includes(exportResolution)
      ? exportResolution
      : '1080p';
    const effectiveFps: ExportFps = capabilities.allowedFps.includes(exportFps) ? exportFps : 30;
    const effectiveQuality: ExportQualityPreset = capabilities.allowedQualityPresets.includes(exportQuality)
      ? exportQuality
      : 'standard';

    const renderOptions: RenderCompositionOptions = {
      ratio: editCompositionRatio,
      splitPercent: editSplitPercent,
      swapOrder: editSwapOrder,
      frame1: effectiveFrame1,
      frame2: hasAnyFrame ? editFrame2 : null,
      captionText: editCaptionText.trim() ? editCaptionText.trim() : undefined,
      captionColor: editCaptionColor,
      captionY: editCaptionY,
      aiCaptions: editAiCaptions || undefined,
      durationSeconds: editingClip.duration || 5,
      trimStart: editTrimStart,
      trimEnd: editTrimEnd > editTrimStart + 0.2 ? editTrimEnd : undefined,
      isDirectElement: editingClip.isDirectElement ?? true,
      aspectRatio: effectiveAspectRatio,
      resolution: effectiveResolution,
      fps: effectiveFps,
      qualityPreset: effectiveQuality,
      branding: capabilities.canUseCustomBranding ? branding : undefined,
    };

    const mySaveSessionId = ++activeSaveSessionIdRef.current;
    pendingBgInterruptNoticeRef.current = null;
    try {
      setRenderFallbackPrompt(null);
      const compResult = await renderCompositionV2(
        editingClip.rawBlob,
        renderOptions,
        (prog) => {
          if (activeSaveSessionIdRef.current === mySaveSessionId) {
            setEditRenderProgress(prog);
          }
        }
      );

      if (activeSaveSessionIdRef.current !== mySaveSessionId) {
        return;
      }

      if (!compResult || !compResult.highResBlob || compResult.highResBlob.size === 0) {
        setIsSavingEdit(false);
        setEditRenderError("Couldn't update your clip. Try again or discard and re-record.");
        return;
      }

      const updatedRecord: SavedClipRecord = {
        id: editingClip.id,
        title: editTitle.trim() || editingClip.title || 'Untitled Clip',
        duration: compResult.duration || editingClip.duration,
        thumbnailUrl: compResult.thumbnailDataUrl || editingClip.thumbnailUrl || '',
        savedAt: editingClip.savedAt,
        compositionRatio: editCompositionRatio,
        splitPercent: editSplitPercent,
        swapOrder: editSwapOrder,
        captionText: editCaptionText.trim() ? editCaptionText.trim() : undefined,
        captionColor: editCaptionColor,
        captionY: editCaptionY,
        aiCaptions: editAiCaptions || undefined,
        trimStart: editTrimStart,
        trimEnd: editTrimEnd > editTrimStart + 0.2 ? editTrimEnd : undefined,
        videoBlob: compResult.highResBlob,
        previewBlob: compResult.previewBlob,
        rawBlob: editingClip.rawBlob,
        frame1: editFrame1,
        frame2: editFrame2,
        mimeType: compResult.highResBlob.type || 'video/mp4',
        blobSize: compResult.highResBlob.size,
        isDirectElement: editingClip.isDirectElement,
        aspectRatio: effectiveAspectRatio,
        resolution: effectiveResolution,
        fps: effectiveFps,
        qualityPreset: effectiveQuality,
      };

      try {
        await saveClipRecord(updatedRecord, capabilities.savedClipsMax);
      } catch (storageErr) {
        console.warn('Clipnu: IndexedDB update warning:', storageErr);
      }

      const updatedClip: SavedClip = {
        id: updatedRecord.id,
        title: updatedRecord.title,
        duration: updatedRecord.duration,
        thumbnailUrl: updatedRecord.thumbnailUrl,
        savedAt: updatedRecord.savedAt,
        compositionRatio: updatedRecord.compositionRatio,
        splitPercent: updatedRecord.splitPercent,
        swapOrder: updatedRecord.swapOrder,
        captionText: updatedRecord.captionText,
        captionColor: updatedRecord.captionColor,
        captionY: updatedRecord.captionY,
        aiCaptions: updatedRecord.aiCaptions,
        trimStart: updatedRecord.trimStart,
        trimEnd: updatedRecord.trimEnd,
        blobSize: updatedRecord.blobSize,
        mimeType: updatedRecord.mimeType,
        isDirectElement: updatedRecord.isDirectElement,
        hasRawBlob: Boolean(editingClip.rawBlob),
        aspectRatio: updatedRecord.aspectRatio,
        resolution: updatedRecord.resolution,
        fps: updatedRecord.fps,
        qualityPreset: updatedRecord.qualityPreset,
      };

      setSavedClips((prev) =>
        prev.map((c) => {
          if (c.id === updatedClip.id) {
            if (c.blobUrl) {
              try { URL.revokeObjectURL(c.blobUrl); } catch {}
            }
            return updatedClip;
          }
          return c;
        })
      );

      closeEditClip();
      triggerToast('Clip updated in Library', 'success');
    } catch (err: any) {
      if (activeSaveSessionIdRef.current !== mySaveSessionId) {
        return;
      }
      setIsSavingEdit(false);
      if (err instanceof UnsupportedEncoderConfigError) {
        setRenderFallbackPrompt({
          message: err.message,
          target: 'edit',
          requestedResolution: err.requestedResolution,
          requestedFps: err.requestedFps,
        });
      } else {
        setEditRenderError(err?.message || 'Failed to update clip');
      }
    }
  }, [
    editingClip,
    editTitle,
    isSavingEdit,
    editCompositionRatio,
    editSplitPercent,
    editSwapOrder,
    editFrame1,
    editFrame2,
    editCaptionText,
    editCaptionColor,
    editCaptionY,
    editAiCaptions,
    editTrimStart,
    editTrimEnd,
    editAspectRatio,
    exportResolution,
    exportFps,
    exportQuality,
    capabilities,
    branding,
    closeEditClip,
    triggerToast,
  ]);

  const saveClip = useCallback(async () => {
    if (workflowStateRef.current === 'review') {
      if (isRendering) return;

      // Guard 1: Valid frame selection required (no silent full-screen fallback)
      if (!hasValidSaveSelection(frame1, frame2)) {
        const msg = 'Select at least Frame 1 on the video before saving.';
        setRenderError(msg);
        triggerToast(msg, 'warning');
        return;
      }

      // Guard 2: Enforce Free/Pro library limit BEFORE expensive video rendering
      const isUpdatingExisting = Boolean(
        savedClipId && savedClips.some((c) => c.id === savedClipId)
      );
      if (
        !canSaveNewClip({
          savedCount: savedClips.length,
          savedClipsMax: capabilities.savedClipsMax,
          isUpdatingExisting,
        })
      ) {
        setShowLibraryLimitModal(true);
        return;
      }

      setIsRendering(true);
      setRenderProgress(5);
      setRenderError(null);

      const effectiveFrame1: FrameRegionSelection | null = frame1 ?? frame2;

      const effectiveAspectRatio: AspectRatioOption = capabilities.allowedAspectRatios.includes(exportAspectRatio)
        ? exportAspectRatio
        : '9:16';
      const effectiveResolution: ExportResolution = capabilities.allowedResolutions.includes(exportResolution)
        ? exportResolution
        : '1080p';
      const effectiveFps: ExportFps = capabilities.allowedFps.includes(exportFps) ? exportFps : 30;
      const effectiveQuality: ExportQualityPreset = capabilities.allowedQualityPresets.includes(exportQuality)
        ? exportQuality
        : 'standard';

      const renderOptions: RenderCompositionOptions = {
        ratio: compositionRatio,
        splitPercent,
        swapOrder,
        frame1: effectiveFrame1,
        frame2: frame1 ? frame2 : null,
        captionText: captionText.trim() ? captionText.trim() : undefined,
        captionColor,
        captionY,
        aiCaptions: reviewAiCaptions || undefined,
        durationSeconds: captureDiagnostics.blobDuration || recordingElapsed || 5,
        trimStart: reviewTrimStart,
        trimEnd: reviewTrimEnd > reviewTrimStart + 0.2 ? reviewTrimEnd : undefined,
        isDirectElement: isDirectCaptureRef.current,
        frameRate: captureDiagnostics.frameRate || undefined,
        aspectRatio: effectiveAspectRatio,
        resolution: effectiveResolution,
        fps: effectiveFps,
        qualityPreset: effectiveQuality,
        branding: capabilities.canUseCustomBranding ? branding : undefined,
      };

      const mySaveSessionId = ++activeSaveSessionIdRef.current;
      pendingBgInterruptNoticeRef.current = null;
      try {
        setRenderFallbackPrompt(null);
        let sourceBlob = rawRecordedBlobRef.current;
        if (!sourceBlob && recordedBlobUrl) {
          try {
            const res = await fetch(recordedBlobUrl);
            sourceBlob = await res.blob();
          } catch {}
        }

        let compResult = lastComposedResultRef.current;

        // If user changed captions/split in review pane, re-compose from recorded blob
        if (!compResult || hasUnsavedChanges) {
          if (!sourceBlob || sourceBlob.size === 0) {
            setIsRendering(false);
            setRenderError('No recording found to save. Record a new clip in Studio and try again.');
            return;
          }

          compResult = await renderCompositionV2(
            sourceBlob,
            renderOptions,
            (prog) => {
              if (activeSaveSessionIdRef.current === mySaveSessionId) {
                setRenderProgress(prog);
              }
            }
          );
          if (activeSaveSessionIdRef.current !== mySaveSessionId) {
            return;
          }
          lastComposedResultRef.current = compResult;
        }

        if (!compResult || !compResult.highResBlob || compResult.highResBlob.size === 0) {
          setIsRendering(false);
          setRenderError('No recording found to save. Record a new clip in Studio and try again.');
          return;
        }

        setIsRendering(false);

        const newClipId = Date.now().toString();
        const autoTitle = generateUniqueClipTitle(videoState.title, savedClips, savedClipId || undefined);
        const newClipRecord: SavedClipRecord = {
          id: newClipId,
          title: autoTitle,
          duration: compResult.duration || recordingElapsed,
          thumbnailUrl: compResult.thumbnailDataUrl,
          savedAt: Date.now(),
          compositionRatio,
          splitPercent,
          swapOrder,
          captionText: captionText.trim() ? captionText.trim() : undefined,
          captionColor,
          captionY,
          aiCaptions: reviewAiCaptions || undefined,
          trimStart: reviewTrimStart,
          trimEnd: reviewTrimEnd > reviewTrimStart + 0.2 ? reviewTrimEnd : undefined,
          videoBlob: compResult.highResBlob,
          previewBlob: compResult.previewBlob,
          rawBlob: sourceBlob || undefined,
          frame1,
          frame2,
          mimeType: compResult.highResBlob.type || 'video/mp4',
          blobSize: compResult.highResBlob.size,
          isDirectElement: isDirectCaptureRef.current,
          aspectRatio: effectiveAspectRatio,
          resolution: effectiveResolution,
          fps: effectiveFps,
          qualityPreset: effectiveQuality,
        };

        // Persist in IndexedDB (enforcing capability savedClipsMax limit without silent pruning)
        try {
          await saveClipRecord(newClipRecord, capabilities.savedClipsMax, {
            rejectWhenFull: true,
          });
        } catch (storageErr) {
          if (storageErr instanceof LibraryLimitError) {
            setShowLibraryLimitModal(true);
            return;
          }
          console.warn('Clipnu: IndexedDB save warning:', storageErr);
        }

        const newClip: SavedClip = {
          id: newClipRecord.id,
          title: newClipRecord.title,
          duration: newClipRecord.duration,
          thumbnailUrl: newClipRecord.thumbnailUrl,
          savedAt: newClipRecord.savedAt,
          compositionRatio: newClipRecord.compositionRatio,
          splitPercent: newClipRecord.splitPercent,
          swapOrder: newClipRecord.swapOrder,
          captionText: newClipRecord.captionText,
          captionColor: newClipRecord.captionColor,
          captionY: newClipRecord.captionY,
          aiCaptions: newClipRecord.aiCaptions,
          trimStart: newClipRecord.trimStart,
          trimEnd: newClipRecord.trimEnd,
          blobSize: newClipRecord.blobSize,
          mimeType: newClipRecord.mimeType,
          isDirectElement: isDirectCaptureRef.current,
          hasRawBlob: Boolean(sourceBlob && sourceBlob.size > 0),
          aspectRatio: effectiveAspectRatio,
          resolution: effectiveResolution,
          fps: effectiveFps,
          qualityPreset: effectiveQuality,
        };

        setSavedClips((prev) => [newClip, ...prev].slice(0, capabilities.savedClipsMax));

        // Reset Studio cleanly back to Ready state for the next recording
        restoreSelectionBoxes();
        rawRecordedBlobRef.current = null;
        lastComposedResultRef.current = null;
        setWorkflowState('ready');
        setRecordingElapsed(0);
        setBlobUrl(null);
        setComposedUrl(null);
        setSavedClipId(null);
        setHasUnsavedChanges(false);
        setRenderError(null);
        setCaptionText('');
        setReviewAiCaptions(null);
        setAiCaptionPhase('idle');
        setAiCaptionError(null);
        setAiCaptionProgressPct(null);
        setAiCaptionProgressText('');
        setReviewRawDuration(0);
        setReviewTrimStart(0);
        setReviewTrimEnd(0);

        triggerToast('Clip saved to Library', 'success');
      } catch (err: any) {
        if (activeSaveSessionIdRef.current !== mySaveSessionId) {
          return;
        }
        setIsRendering(false);
        if (err instanceof UnsupportedEncoderConfigError) {
          setRenderFallbackPrompt({
            message: err.message,
            target: 'review',
            requestedResolution: err.requestedResolution,
            requestedFps: err.requestedFps,
          });
        } else {
          setRenderError(err?.message || "Couldn't save your clip. Try lowering export quality or closing heavy tabs, then retry.");
        }
      }
    }
  }, [
    compositionRatio,
    splitPercent,
    swapOrder,
    frame1,
    frame2,
    captionText,
    captionColor,
    captionY,
    reviewAiCaptions,
    reviewTitle,
    videoState.title,
    recordingElapsed,
    captureDiagnostics.blobDuration,
    reviewTrimStart,
    reviewTrimEnd,
    recordedBlobUrl,
    hasUnsavedChanges,
    isRendering,
    setBlobUrl,
    setComposedUrl,
    restoreSelectionBoxes,
    triggerToast,
    savedClipId,
    savedClips,
    capabilities,
    exportAspectRatio,
    exportResolution,
    exportFps,
    exportQuality,
    branding,
  ]);

  const handleCancelAiCaptions = useCallback(() => {
    aiCaptionTargetRef.current = null;
    chrome.runtime.sendMessage({ type: 'AI_SPIKE_CANCEL' }).catch(() => {});
    setIsGeneratingAiCaptions(false);
    setAiCaptionPhase('idle');
    setAiCaptionProgressText('');
    setAiCaptionProgressPct(null);
    setAiCaptionError(null);
  }, []);

  const handleRemoveAiCaptions = useCallback((target: 'review' | 'edit') => {
    setStyleModalTarget((prev) => (prev === target ? null : prev));
    if (target === 'edit') {
      setEditAiCaptions(null);
      setEditCaptionStyle(null);
    } else {
      setReviewAiCaptions(null);
      setReviewCaptionStyle(null);
      setComposedUrl(null);
      lastComposedResultRef.current = null;
      setHasUnsavedChanges(true);
    }
    setAiCaptionPhase('idle');
    setAiCaptionError(null);
  }, [setComposedUrl]);

  // Reversible UI pause for experimental caption styling & motion editing; set false to re-enable.
  const EXPERIMENTAL_CAPTION_STYLING_PAUSED = true;

  const handleOpenCaptionStyleModal = useCallback((target: 'review' | 'edit', styleId: CaptionStyleId) => {
    if (EXPERIMENTAL_CAPTION_STYLING_PAUSED) return;
    if (!capabilities.canUseAiCaptions || !capabilities.canUseCaptionStyles) return;
    if (!isCaptionStylePreviewAvailable(styleId)) return;
    setStyleModalInitialStyle(styleId);
    setStyleModalTarget(target);
  }, [capabilities.canUseAiCaptions, capabilities.canUseCaptionStyles]);

  const handleApplyCaptionStyle = useCallback((selectedStyle: CaptionStyleId) => {
    if (styleModalTarget === 'edit') {
      setEditCaptionStyle(selectedStyle);
    } else if (styleModalTarget === 'review') {
      setReviewCaptionStyle(selectedStyle);
      lastComposedResultRef.current = null;
    }
    setHasUnsavedChanges(true);
    setStyleModalTarget(null);
  }, [styleModalTarget]);

  const handleClearCaptionStyle = useCallback((target: 'review' | 'edit') => {
    if (target === 'edit') {
      setEditCaptionStyle(null);
    } else {
      setReviewCaptionStyle(null);
      lastComposedResultRef.current = null;
    }
    setHasUnsavedChanges(true);
  }, []);

  const renderCaptionStyleSection = (target: 'review' | 'edit', committedStyle: CaptionStyleId | null) => {
    if (EXPERIMENTAL_CAPTION_STYLING_PAUSED) return null;
    if (!capabilities.canUseAiCaptions || !capabilities.canUseCaptionStyles) return null;
    return (
      <div className="clipnu-style-tiles-section">
        <div className="clipnu-style-tiles-header">
          <span className="clipnu-style-tiles-title">
            Caption Styles <span className="clipnu-pro-badge">PRO</span>
          </span>
          {committedStyle && (
            <button
              type="button"
              className="clipnu-ai-mini-btn"
              onClick={() => handleClearCaptionStyle(target)}
            >
              Reset
            </button>
          )}
        </div>
        <div className="clipnu-style-tiles-grid">
          {CAPTION_STYLE_IDS.map((id) => {
            const preset = CAPTION_STYLE_PRESETS[id];
            const available = isCaptionStylePreviewAvailable(id);
            const isActive = committedStyle === id;
            return (
              <button
                key={id}
                type="button"
                disabled={!available}
                className={`clipnu-style-tile ${isActive ? 'active' : ''} ${!available ? 'upcoming' : ''}`}
                onClick={() => handleOpenCaptionStyleModal(target, id)}
                title={available ? preset.description : `${preset.name} — Coming in a later milestone`}
              >
                <span className={`clipnu-style-tile-sample sample-${id}`}>
                  {id === 'dynamic_highlight' ? (
                    <>
                      <span>say </span>
                      <span className="sample-pill">this</span>
                    </>
                  ) : id === 'editorial' ? (
                    <>
                      <span>clean </span>
                      <em>story</em>
                    </>
                  ) : id === 'kinetic' ? (
                    <span>POP!</span>
                  ) : (
                    <span>Clean text</span>
                  )}
                </span>
                <span className="clipnu-style-tile-footer">
                  <span className="clipnu-style-tile-name">{preset.name}</span>
                  {isActive ? (
                    <span className="clipnu-style-tile-badge active">Active</span>
                  ) : !available ? (
                    <span className="clipnu-style-tile-badge soon">Soon</span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const handleGenerateAiCaptions = useCallback(async (target: 'review' | 'edit') => {
    if (!capabilities.canUseAiCaptions) {
      openProUpgradePrompt('AI Subtitles');
      return;
    }
    if (isGeneratingAiCaptions) return;

    let sourceBlob: Blob | null = target === 'edit' ? (editingClip?.rawBlob || null) : rawRecordedBlobRef.current;
    if (target === 'review' && !sourceBlob && recordedBlobUrl) {
      try {
        const res = await fetch(recordedBlobUrl);
        sourceBlob = await res.blob();
      } catch {}
    }
    if (!sourceBlob || sourceBlob.size === 0) {
      setAiCaptionPhase('error');
      setAiCaptionError('No recorded clip available for audio transcription.');
      return;
    }

    aiCaptionTargetRef.current = target;
    setIsGeneratingAiCaptions(true);
    setAiCaptionPhase('extracting');
    setAiCaptionProgressText('Extracting local audio...');
    setAiCaptionProgressPct(null);
    setAiCaptionError(null);

    const onProgress = (msg: any) => {
      if (msg?.type !== 'AI_SPIKE_PROGRESS' || !msg.payload) return;
      const p = msg.payload;
      if (p.phase === 'initializing_runtime') {
        setAiCaptionPhase('initializing');
        setAiCaptionProgressText('Preparing caption generator...');
      } else if (p.phase === 'downloading') {
        setAiCaptionPhase('downloading');
        const pct = typeof p.overallBytesPercent === 'number' ? p.overallBytesPercent : p.progress;
        setAiCaptionProgressPct(typeof pct === 'number' ? pct : null);
        setAiCaptionProgressText(
          typeof pct === 'number' ? `Generating captions... (${pct}%)` : 'Preparing caption generator...'
        );
      } else if (p.phase === 'loading_model') {
        setAiCaptionPhase('loading');
        setAiCaptionProgressPct(null);
        setAiCaptionProgressText('Loading caption generator...');
      } else if (p.phase === 'transcribing') {
        setAiCaptionPhase('transcribing');
        setAiCaptionProgressPct(null);
        setAiCaptionProgressText('Generating captions...');
      }
    };

    chrome.runtime.onMessage.addListener(onProgress);
    try {
      const { pcm, durationSeconds } = await extractAudioPcm16k(sourceBlob);
      if (aiCaptionTargetRef.current !== target) return;

      let peak = 0;
      for (let i = 0; i < pcm.length; i += 64) {
        const v = Math.abs(pcm[i]);
        if (v > peak) peak = v;
      }
      if (pcm.length === 0 || peak < 1e-4) {
        setAiCaptionPhase('error');
        setAiCaptionError('No audible speech detected in this recording.');
        return;
      }

      const pcmPayload = Array.from(pcm);
      const resp = await chrome.runtime.sendMessage({
        type: 'AI_SPIKE_TRANSCRIBE',
        payload: {
          pcm: pcmPayload,
          preferredDevice: 'auto',
        },
      });

      if (aiCaptionTargetRef.current !== target) return;

      if (resp?.cancelled) {
        setAiCaptionPhase('idle');
        setAiCaptionProgressText('');
        return;
      }
      if (!resp?.ok) {
        throw new Error(resp?.error || 'Unable to generate captions.');
      }

      const words =
        resp.ctcAligned && Array.isArray(resp.alignedWords) && resp.alignedWords.length > 0
          ? resp.alignedWords
          : alignWordsToAcousticEnvelope(
              validateAndNormalizeWords(resp.chunks || [], durationSeconds),
              pcm,
              WHISPER_SAMPLE_RATE,
              durationSeconds
            ).words;
      const segments = segmentWordsIntoCaptions(words);
      if (segments.length === 0) {
        setAiCaptionPhase('error');
        setAiCaptionError('No spoken words detected in this clip.');
        return;
      }

      const captionsData: AiCaptionsData = {
        segments,
        language: 'en',
        modelId: resp.modelId || 'onnx-community/whisper-tiny.en_timestamped',
        backendUsed: resp.backendUsed === 'webgpu' ? 'webgpu' : 'wasm',
        generatedAt: Date.now(),
      };

      if (target === 'edit') {
        setEditAiCaptions(captionsData);
      } else {
        setReviewAiCaptions(captionsData);
        setComposedUrl(null);
        setHasUnsavedChanges(true);
      }
      setAiCaptionPhase('completed');
      setAiCaptionProgressText(`${segments.length} caption segments ready`);
      triggerToast('AI Subtitles ready', 'success');
    } catch (err: any) {
      if (aiCaptionTargetRef.current !== target) return;
      const msg = err?.message || 'Unable to generate captions.';
      const friendly =
        !navigator.onLine && /fetch|network|download/i.test(msg)
          ? 'Offline mode: connect to the internet once to prepare caption generation.'
          : msg;
      setAiCaptionPhase('error');
      setAiCaptionError(friendly);
    } finally {
      chrome.runtime.onMessage.removeListener(onProgress);
      if (aiCaptionTargetRef.current === target) {
        aiCaptionTargetRef.current = null;
      }
      setIsGeneratingAiCaptions(false);
    }
  }, [capabilities.canUseAiCaptions, isGeneratingAiCaptions, editingClip, recordedBlobUrl, setComposedUrl, triggerToast]);

  const deleteSavedClip = useCallback((id: string) => {
    deleteSavedClipRecord(id);
    setSavedClips((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target?.blobUrl) {
        URL.revokeObjectURL(target.blobUrl);
      }
      return prev.filter((c) => c.id !== id);
    });
    setActivePlayingClip((prev) => (prev?.id === id ? null : prev));
    if (editingClip?.id === id) {
      if (aiCaptionTargetRef.current === 'edit') {
        handleCancelAiCaptions();
      }
      closeEditClip();
    }
  }, []);

  const handleClearAllClips = useCallback(async () => {
    if (capabilities.plan !== 'pro') {
      setConfirmClearAll(false);
      openProUpgradePrompt('Clear All Library');
      return;
    }
    for (const clip of savedClips) {
      try {
        await deleteSavedClipRecord(clip.id);
      } catch {}
      if (clip.blobUrl) {
        try {
          URL.revokeObjectURL(clip.blobUrl);
        } catch {}
      }
    }
    setSavedClips([]);
    setActivePlayingClip(null);
    setConfirmClearAll(false);
    triggerToast('Library cleared', 'info');
  }, [capabilities.plan, openProUpgradePrompt, savedClips, triggerToast]);

  const handlePlayClip = useCallback(async (clip: SavedClip) => {
    let previewBlob: Blob | undefined = clip.previewBlob;
    let highResBlob: Blob | undefined = clip.videoBlob;

    if (!previewBlob && !highResBlob) {
      const found = await getSavedClipById(clip.id);
      if (found) {
        previewBlob = found.previewBlob;
        highResBlob = found.videoBlob;
      }
    }

    // Play optimized preview blob if available, otherwise high-res blob
    const targetPlayBlob = previewBlob || highResBlob;
    if (!targetPlayBlob || targetPlayBlob.size === 0) {
      console.warn('Clipnu: No playable video blob found for clip', clip.id);
      return;
    }

    const freshPlayUrl = URL.createObjectURL(targetPlayBlob);

    setActivePlayingClip({
      ...clip,
      blobUrl: freshPlayUrl,
    });
  }, []);

  const getClipBlob = useCallback(async (clip: SavedClip): Promise<Blob | null> => {
    if (clip.videoBlob && clip.videoBlob.size > 0) return clip.videoBlob;
    if (clip.previewBlob && clip.previewBlob.size > 0) return clip.previewBlob;
    const found = await getSavedClipById(clip.id);
    return found?.videoBlob || found?.previewBlob || null;
  }, []);

  const reserveExportQuotaSlot = useCallback(async (): Promise<{
    allowed: boolean;
    reservationId?: string | null;
    quotaExceeded?: boolean;
  }> => {
    if (
      isFreeExportQuotaExhausted({
        monthlyExportsMax: capabilities.monthlyExportsMax,
        exportsUsed: authState.usage?.exportsUsed,
        exportsRemaining: authState.usage?.exportsRemaining,
      })
    ) {
      setShowExportQuotaModal(true);
      return { allowed: false, quotaExceeded: true };
    }

    const quotaReserve = await new Promise<{
      allowed: boolean;
      reservationId?: string | null;
      quotaExceeded?: boolean;
      errorMessage?: string;
    }>((resolve) => {
      try {
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
          chrome.runtime.sendMessage({ type: 'EXPORT_QUOTA_RESERVE' }, (res) => {
            if (chrome.runtime.lastError || !res) {
              resolve({ allowed: false, errorMessage: 'Unable to verify export quota.' });
              return;
            }
            resolve(res);
          });
        } else {
          resolve({ allowed: true, reservationId: null });
        }
      } catch {
        resolve({ allowed: false, errorMessage: 'Unable to verify export quota.' });
      }
    });

    if (!quotaReserve.allowed) {
      if (quotaReserve.quotaExceeded) {
        setShowExportQuotaModal(true);
        return { allowed: false, quotaExceeded: true };
      }
      const msg = quotaReserve.errorMessage || 'Unable to verify export quota.';
      setRenderError(msg);
      triggerToast(msg, 'error');
      return { allowed: false };
    }

    return {
      allowed: true,
      reservationId: quotaReserve.reservationId ?? null,
    };
  }, [
    capabilities.monthlyExportsMax,
    authState.usage?.exportsUsed,
    authState.usage?.exportsRemaining,
    triggerToast,
  ]);

  const finalizeExportQuotaSlot = useCallback(
    (reservationId: string | null | undefined, committed: boolean) => {
      if (!reservationId) return;
      try {
        chrome.runtime.sendMessage({
          type: committed ? 'EXPORT_QUOTA_COMMIT' : 'EXPORT_QUOTA_RELEASE',
          payload: { reservationId },
        });
      } catch {}
    },
    []
  );

  const executeDownload = useCallback(async (
    clip: SavedClip,
    blob: Blob,
    tag = '',
    mode: 'quick' | 'remaster' = 'quick',
    preReservedId?: string | null
  ): Promise<ExportAttemptResult> => {
    const exportAttemptId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `exp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const sanitizedTitle = (clip.title || 'clipki-clip')
      .replace(/[^a-zA-Z0-9_\-\s]/g, '')
      .trim()
      .replace(/\s+/g, '-');
    let isMp4 = blob.type?.includes('mp4') || clip.mimeType?.includes('mp4') || false;
    if (!isMp4 && blob.size >= 8) {
      try {
        const slice = await blob.slice(0, 16).arrayBuffer();
        const b = new Uint8Array(slice);
        // 'ftyp' box indicator in ISO base media file format
        if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
          isMp4 = true;
        }
      } catch {}
    }
    const ext = isMp4 ? 'mp4' : 'webm';
    const tagSuffix = tag ? `-${tag}` : '';
    const filename = `${sanitizedTitle || 'clipki'}-${clip.id}${tagSuffix}.${ext}`;

    const downloadBlob = isMp4 && !blob.type?.includes('mp4')
      ? new Blob([blob], { type: 'video/mp4' })
      : blob;

    // Reserve backend export quota before downloading (unless already reserved pre-remaster)
    let reservationId: string | null = preReservedId ?? null;
    if (preReservedId === undefined) {
      const reserveResult = await reserveExportQuotaSlot();
      if (!reserveResult.allowed) {
        return {
          exportAttemptId,
          clipId: clip.id,
          mode,
          status: 'failed',
          completedAt: Date.now(),
          errorMessage: reserveResult.quotaExceeded
            ? 'Free monthly export limit reached.'
            : 'Unable to verify export quota.',
        };
      }
      reservationId = reserveResult.reservationId ?? null;
    }

    const finalizeQuota = (committed: boolean) => {
      finalizeExportQuotaSlot(reservationId, committed);
    };

    // Zero-copy same-origin blob: URL download (avoids base64 FileReader copy and 64 MiB IPC limit)
    try {
      const blobUrl = URL.createObjectURL(downloadBlob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {}
      }, 60_000);
      finalizeQuota(true);
      return { exportAttemptId, clipId: clip.id, mode, status: 'completed', completedAt: Date.now() };
    } catch (anchorErr) {
      console.warn('Clipnu: Direct blob download fallback to background:', anchorErr);
    }

    return new Promise<ExportAttemptResult>((resolve) => {
      try {
        const reader = new FileReader();
        reader.onerror = () => {
          console.warn('Clipnu: FileReader error for download:', reader.error);
          setRenderError("Couldn't prepare this clip for download. Try again or choose Quick Export (1080p).");
          finalizeQuota(false);
          resolve({ exportAttemptId, clipId: clip.id, mode, status: 'failed', completedAt: Date.now(), errorMessage: 'FileReader failed' });
        };
        reader.onloadend = () => {
          if (typeof reader.result === 'string') {
            chrome.runtime.sendMessage(
              {
                type: 'DOWNLOAD_CLIP',
                payload: { url: reader.result, filename },
              },
              (response) => {
                if (chrome.runtime.lastError) {
                  const errMsg = chrome.runtime.lastError.message || 'Download failed';
                  console.warn('Clipnu: Download message error:', errMsg);
                  setRenderError(errMsg);
                  finalizeQuota(false);
                  resolve({ exportAttemptId, clipId: clip.id, mode, status: 'failed', completedAt: Date.now(), errorMessage: errMsg });
                } else if (response && !response.success) {
                  const errMsg = response.error || 'Download failed';
                  console.warn('Clipnu: Download failed:', errMsg);
                  setRenderError(errMsg);
                  finalizeQuota(false);
                  resolve({ exportAttemptId, clipId: clip.id, mode, status: 'failed', completedAt: Date.now(), errorMessage: errMsg });
                } else {
                  finalizeQuota(true);
                  resolve({ exportAttemptId, clipId: clip.id, mode, status: 'completed', completedAt: Date.now() });
                }
              }
            );
          } else {
            setRenderError("Couldn't prepare this clip for download. Try again or choose Quick Export (1080p).");
            finalizeQuota(false);
            resolve({ exportAttemptId, clipId: clip.id, mode, status: 'failed', completedAt: Date.now(), errorMessage: 'Failed to encode' });
          }
        };
        reader.readAsDataURL(downloadBlob);
      } catch (readErr) {
        console.warn('Clipnu: FileReader error for download:', readErr);
        setRenderError("Couldn't prepare this clip for download. Try again or choose Quick Export (1080p).");
        finalizeQuota(false);
        resolve({ exportAttemptId, clipId: clip.id, mode, status: 'failed', completedAt: Date.now(), errorMessage: 'FileReader exception' });
      }
    });
  }, [reserveExportQuotaSlot, finalizeExportQuotaSlot]);

  const handleBatchDelete = useCallback(async (ids: string[]) => {
    if (!capabilities.canBatchExport) {
      openProUpgradePrompt('Bulk Selection & Delete');
      return;
    }
    for (const id of ids) {
      await deleteSavedClipRecord(id);
    }
    const idSet = new Set(ids);
    setSavedClips((prev) => {
      for (const c of prev) {
        if (idSet.has(c.id) && c.blobUrl) {
          try { URL.revokeObjectURL(c.blobUrl); } catch {}
        }
      }
      return prev.filter((c) => !idSet.has(c.id));
    });
    setActivePlayingClip((prev) => (prev && idSet.has(prev.id) ? null : prev));
    triggerToast(`Deleted ${ids.length} clip${ids.length === 1 ? '' : 's'}`, 'info');
  }, [capabilities.canBatchExport, openProUpgradePrompt, triggerToast]);

  const handleCancelBatchExport = useCallback(() => {
    if (batchAbortRef.current) {
      batchAbortRef.current.abort();
    }
  }, []);

  const handleBatchExport = useCallback(async (ids: string[], config: BatchExportUiConfig) => {
    if (!capabilities.canBatchExport) {
      openProUpgradePrompt('Batch ZIP Export');
      return;
    }
    if (isBatchExporting || ids.length === 0) return;

    const effectiveResolution =
      config.resolution === '2k' && capabilities.allowedResolutions.includes('2k') ? '2k' : '1080p';
    const effectiveDeblur = capabilities.canUseAdvancedDeblur ? config.deblurPreset : 'balanced';
    const effectiveFps = capabilities.allowedFps.includes(config.fps) ? config.fps : 30;
    const effectiveQuality = capabilities.allowedQualityPresets.includes(config.quality)
      ? config.quality
      : 'standard';

    const ac = new AbortController();
    batchAbortRef.current = ac;
    setIsBatchExporting(true);
    setBatchNotice(null);
    setBatchProgress({
      currentIndex: 1,
      totalCount: ids.length,
      currentClipTitle: 'Starting...',
      clipProgress: 0,
      overallProgress: 0,
      phase: config.mode === 'remaster' ? 'remastering' : 'preparing',
    });

    try {
      const { zipBlob, zipFilename, result } = await runBatchExport({
        clipIds: ids,
        mode: config.mode,
        resolution: effectiveResolution,
        fps: effectiveFps,
        quality: effectiveQuality,
        deblurPreset: effectiveDeblur,
        signal: ac.signal,
        onProgress: (prog) => setBatchProgress(prog),
      });

      if (result.cancelled) {
        setBatchNotice('Batch export cancelled.');
        return;
      }

      if (!zipBlob || result.completedClipIds.length === 0) {
        setBatchNotice(result.errorMessage || 'Batch export failed — no clips packaged.');
        return;
      }

      // Zero-copy blob URL download for ZIP
      const blobUrl = URL.createObjectURL(zipBlob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = zipFilename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => {
        try { URL.revokeObjectURL(blobUrl); } catch {}
      }, 60_000);

      result.zipDispatched = true;
      const skipped = result.failedClipIds.length;
      setBatchNotice(
        skipped > 0
          ? `Exported ${result.completedClipIds.length} of ${result.totalRequested} clips (${skipped} skipped).`
          : `Exported ${result.completedClipIds.length} clips to ${zipFilename}.`
      );
    } catch (err: any) {
      setBatchNotice(err?.message || 'Batch export failed due to memory or browser limits.');
    } finally {
      batchAbortRef.current = null;
      setIsBatchExporting(false);
      setBatchProgress(null);
    }
  }, [capabilities.canBatchExport, isBatchExporting, deblurPreset]);

  const applyCreatorPreset = useCallback((preset: CreatorPreset) => {
    setCompositionRatio(preset.layout.compositionRatio);
    setSplitPercent(preset.layout.splitPercent);
    setSwapOrder(preset.layout.swapOrder);
    setCaptionColor(preset.caption.color);
    setCaptionY(preset.caption.yPercent);
    if (capabilities.allowedAspectRatios.includes(preset.layout.aspectRatio)) {
      setExportAspectRatio(preset.layout.aspectRatio);
    }
    if (preset.exportDefaults.resolution && capabilities.allowedResolutions.includes(preset.exportDefaults.resolution)) {
      setExportResolution(preset.exportDefaults.resolution);
    }
    if (preset.exportDefaults.fps && capabilities.allowedFps.includes(preset.exportDefaults.fps)) {
      setExportFps(preset.exportDefaults.fps);
    }
    if (preset.exportDefaults.quality && capabilities.allowedQualityPresets.includes(preset.exportDefaults.quality)) {
      setExportQuality(preset.exportDefaults.quality);
    }
    if (capabilities.canUseCustomBranding) {
      updateBranding(preset.branding);
    }
    setComposedUrl(null);
    setHasUnsavedChanges(true);
    triggerToast(`Applied preset: ${preset.name}`, 'success');
  }, [capabilities, updateBranding, setComposedUrl, triggerToast]);

  const handleSaveCurrentPreset = useCallback(async () => {
    if (!capabilities.canUsePresets) return;
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const updated = await saveCreatorPreset({
      name: trimmed,
      layout: {
        compositionRatio,
        splitPercent,
        swapOrder,
        aspectRatio: exportAspectRatio,
      },
      caption: {
        color: captionColor,
        yPercent: captionY,
      },
      branding,
      exportDefaults: {
        mode: settings.defaultDownloadMode === 'remaster' ? 'remaster' : 'quick',
        deblurPreset,
        resolution: exportResolution,
        fps: exportFps,
        quality: exportQuality,
      },
    });
    setPresets(updated);
    setNewPresetName('');
    setShowPresetSaveRow(false);
    triggerToast(`Preset "${trimmed}" saved`, 'success');
  }, [capabilities.canUsePresets, newPresetName, compositionRatio, splitPercent, swapOrder, exportAspectRatio, captionColor, captionY, branding, settings.defaultDownloadMode, deblurPreset, exportResolution, exportFps, exportQuality, triggerToast]);

  const handleDownloadClip = useCallback(async (clip: SavedClip) => {
    if (
      isFreeExportQuotaExhausted({
        monthlyExportsMax: capabilities.monthlyExportsMax,
        exportsUsed: authState.usage?.exportsUsed,
        exportsRemaining: authState.usage?.exportsRemaining,
      })
    ) {
      setShowExportQuotaModal(true);
      return;
    }

    if (settings.defaultDownloadMode === 'quick') {
      const blob = await getClipBlob(clip);
      if (blob) {
        executeDownload(clip, blob, '');
      }
      return;
    }
    if (settings.defaultDownloadMode === 'remaster') {
      const reserveResult = await reserveExportQuotaSlot();
      if (!reserveResult.allowed) {
        return;
      }
      const preReservedId = reserveResult.reservationId ?? null;
      setDownloadTargetClip(clip);
      setIsRemastering(true);
      setRemasterProgress(5);
      const blob = await getClipBlob(clip);
      if (!blob) {
        finalizeExportQuotaSlot(preReservedId, false);
        setIsRemastering(false);
        setDownloadTargetClip(null);
        return;
      }
      const sharpness = deblurPreset === 'maximum' ? 1.45 : 1.05;
      try {
        const enhancedBlob = await remasterVideo(
          blob,
          (prog) => setRemasterProgress(prog),
          { resolution: '1080p', sharpness }
        );
        await executeDownload(clip, enhancedBlob, '1080p-remastered', 'remaster', preReservedId);
      } catch {
        await executeDownload(clip, blob, '', 'quick', preReservedId);
      } finally {
        setIsRemastering(false);
        setDownloadTargetClip(null);
      }
      return;
    }
    setDownloadTargetClip(clip);
    setIsRemastering(false);
    setRemasterProgress(0);
  }, [
    capabilities.monthlyExportsMax,
    authState.usage?.exportsUsed,
    authState.usage?.exportsRemaining,
    settings.defaultDownloadMode,
    getClipBlob,
    executeDownload,
    deblurPreset,
    reserveExportQuotaSlot,
    finalizeExportQuotaSlot,
  ]);

  const handleQuickDownload = useCallback(async () => {
    if (!downloadTargetClip || isExportStartingRef.current || isExportPreparing || isRemastering) {
      return;
    }
    isExportStartingRef.current = true;
    setIsExportPreparing(true);
    setRenderError(null);
    const clip = downloadTargetClip;
    let reservationId: string | null = null;
    try {
      const reserveResult = await reserveExportQuotaSlot();
      if (!reserveResult.allowed) {
        setDownloadTargetClip(null);
        return;
      }
      reservationId = reserveResult.reservationId ?? null;
      const blob = await getClipBlob(clip);
      if (blob) {
        const result = await executeDownload(clip, blob, '', 'quick', reservationId);
        if (result.status === 'completed') {
          setDownloadTargetClip(null);
        }
      } else {
        finalizeExportQuotaSlot(reservationId, false);
        const msg = 'Could not load clip video for export. Please try again.';
        setRenderError(msg);
        triggerToast(msg, 'error');
      }
    } catch (err) {
      finalizeExportQuotaSlot(reservationId, false);
      const msg = err instanceof Error ? err.message : 'Export preparation failed.';
      setRenderError(msg);
      triggerToast(msg, 'error');
    } finally {
      isExportStartingRef.current = false;
      setIsExportPreparing(false);
    }
  }, [
    downloadTargetClip,
    isExportPreparing,
    isRemastering,
    getClipBlob,
    executeDownload,
    reserveExportQuotaSlot,
    finalizeExportQuotaSlot,
    triggerToast,
  ]);

  const handleRemasterDownload = useCallback(async (res: ExportResolution = '1080p') => {
    if (!downloadTargetClip || isExportStartingRef.current || isExportPreparing || isRemastering) {
      return;
    }
    if (!capabilities.allowedResolutions.includes(res)) return;

    isExportStartingRef.current = true;
    setIsExportPreparing(true);
    setRenderError(null);
    setRenderFallbackPrompt(null);

    let preReservedId: string | null = null;
    try {
      const reserveResult = await reserveExportQuotaSlot();
      if (!reserveResult.allowed) {
        setDownloadTargetClip(null);
        return;
      }
      preReservedId = reserveResult.reservationId ?? null;

      const clip = downloadTargetClip;
      const blob = await getClipBlob(clip);
      if (!blob) {
        finalizeExportQuotaSlot(preReservedId, false);
        const msg = 'Could not load clip video for export. Please try again.';
        setRenderError(msg);
        triggerToast(msg, 'error');
        setDownloadTargetClip(null);
        return;
      }

      setRemasterResolution(res);
      setIsRemastering(true);
      setRemasterProgress(5);

      const effectiveDeblur = capabilities.canUseAdvancedDeblur ? deblurPreset : 'balanced';
      const sharpness = effectiveDeblur === 'maximum' ? 1.45 : 1.05;
      const targetFps: ExportFps = capabilities.allowedFps.includes(exportFps) ? exportFps : 30;
      const targetQuality: ExportQualityPreset = capabilities.allowedQualityPresets.includes(exportQuality)
        ? exportQuality
        : 'standard';

      const enhancedBlob = await remasterVideo(
        blob,
        (prog) => setRemasterProgress(prog),
        {
          resolution: res,
          aspectRatio: clip.aspectRatio || '9:16',
          fps: targetFps,
          quality: targetQuality,
          sharpness,
        }
      );
      await executeDownload(clip, enhancedBlob, `${res}-remastered`, 'remaster', preReservedId);
      setDownloadTargetClip(null);
    } catch (err) {
      finalizeExportQuotaSlot(preReservedId, false);
      if (err instanceof UnsupportedEncoderConfigError) {
        setRenderFallbackPrompt({
          message: err.message,
          target: 'remaster',
          requestedResolution: err.requestedResolution,
          requestedFps: err.requestedFps,
        });
      } else {
        console.warn('Clipnu: Remaster error:', err);
        const msg = err instanceof Error ? err.message : 'Remaster failed';
        setRenderError(msg);
        triggerToast(msg, 'error');
        setDownloadTargetClip(null);
      }
    } finally {
      isExportStartingRef.current = false;
      setIsExportPreparing(false);
      setIsRemastering(false);
    }
  }, [
    downloadTargetClip,
    isExportPreparing,
    isRemastering,
    capabilities,
    deblurPreset,
    exportFps,
    exportQuality,
    getClipBlob,
    executeDownload,
    reserveExportQuotaSlot,
    finalizeExportQuotaSlot,
    triggerToast,
  ]);

  // Pause underlying YouTube player while modal is open, and intercept hotkeys from triggering YouTube
  useEffect(() => {
    if (activePlayingClip) {
      const ytVid = getActiveVideoElement();
      let forcePause: (() => void) | null = null;
      if (ytVid) {
        ytVid.pause();
        forcePause = () => {
          if (!ytVid.paused) {
            ytVid.pause();
          }
        };
        ytVid.addEventListener('play', forcePause);
        ytVid.addEventListener('playing', forcePause);
      }

      const handleCaptureKeyDown = (e: KeyboardEvent) => {
        if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
          e.stopPropagation();
        }
        if (e.key === 'Escape') {
          setActivePlayingClip(null);
        }
      };

      window.addEventListener('keydown', handleCaptureKeyDown, { capture: true });
      return () => {
        window.removeEventListener('keydown', handleCaptureKeyDown, { capture: true });
        if (ytVid && forcePause) {
          ytVid.removeEventListener('play', forcePause);
          ytVid.removeEventListener('playing', forcePause);
        }
      };
    }
  }, [activePlayingClip]);

  // Scoped Escape listener for Download & Remaster modal (closes when not actively remastering)
  useEffect(() => {
    if (!downloadTargetClip) return;

    const handleDownloadModalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRemastering) {
        e.preventDefault();
        e.stopPropagation();
        setDownloadTargetClip(null);
      }
    };

    window.addEventListener('keydown', handleDownloadModalKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleDownloadModalKeyDown, { capture: true });
    };
  }, [downloadTargetClip, isRemastering]);

  // Elapsed recording timer effect (wall-clock aligned with MediaRecorder + source pause/buffering indicator)
  useEffect(() => {
    if (workflowState !== 'recording') {
      setIsSourcePausedOrBuffering(false);
      return;
    }

    const startMs = Date.now();
    const updateTimer = () => {
      setRecordingElapsed(Math.floor((Date.now() - startMs) / 1000));
      const ytVid = getActiveVideoElement();
      setIsSourcePausedOrBuffering(Boolean(!ytVid || ytVid.paused || ytVid.readyState < 3));
    };

    updateTimer();
    const interval = window.setInterval(updateTimer, 500);

    return () => {
      clearInterval(interval);
    };
  }, [workflowState]);

  // Modal focus trapping & restoration for Playback and Download dialogs
  const isAnyModalOpen = Boolean(
    activePlayingClip ||
      downloadTargetClip ||
      showLibraryLimitModal ||
      showExportQuotaModal ||
      proUpgradeFeature
  );
  useEffect(() => {
    if (!isAnyModalOpen) {
      const prev = previousFocusRef.current;
      if (prev && typeof prev.focus === 'function') {
        try {
          prev.focus();
        } catch {}
      }
      previousFocusRef.current = null;
      return;
    }

    const shadowHost = document.getElementById('clipnu-overlay-host');
    const activeEl = (shadowHost?.shadowRoot?.activeElement || document.activeElement) as HTMLElement | null;
    if (activeEl && !previousFocusRef.current) {
      previousFocusRef.current = activeEl;
    }

    const activeContainer = activePlayingClip ? playbackModalRef.current : downloadModalRef.current;
    if (!activeContainer) return;

    const getFocusable = () =>
      Array.from(
        activeContainer.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);

    const focusTimer = window.setTimeout(() => {
      const focusables = getFocusable();
      if (focusables.length > 0) {
        focusables[0].focus();
      }
    }, 20);

    const handleTrapKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && proUpgradeFeature) {
        e.preventDefault();
        setProUpgradeFeature(null);
        return;
      }
      if (e.key === 'Escape' && showExportQuotaModal) {
        e.preventDefault();
        setShowExportQuotaModal(false);
        return;
      }
      if (e.key === 'Escape' && showLibraryLimitModal) {
        e.preventDefault();
        setShowLibraryLimitModal(false);
        return;
      }
      if (e.key === 'Escape' && downloadTargetClip && !isRemastering) {
        e.preventDefault();
        e.stopPropagation();
        setDownloadTargetClip(null);
        return;
      }
      if (e.key !== 'Tab') return;
      const focusables = getFocusable();
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = (shadowHost?.shadowRoot?.activeElement || document.activeElement) as HTMLElement | null;

      if (e.shiftKey) {
        if (current === first || !activeContainer.contains(current)) {
          e.preventDefault();
          last.focus();
        }
      } else if (current === last || !activeContainer.contains(current)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleTrapKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleTrapKeyDown, true);
    };
  }, [isAnyModalOpen, activePlayingClip, downloadTargetClip, isRemastering]);

  // Safeguard clip rendering against Chrome background-tab rAF/rVFC suspension
  useEffect(() => {
    isSavingAnyClipRef.current = isRendering || isSavingEdit;
  }, [isRendering, isSavingEdit]);

  useEffect(() => {
    const BG_INTERRUPT_MSG =
      'Clip processing was interrupted because Clipki was moved to the background. Keep this tab active while saving your clip.';

    const handleVisibilityChange = () => {
      if (document.hidden && isSavingAnyClipRef.current && !pendingBgInterruptNoticeRef.current) {
        pendingBgInterruptNoticeRef.current = isSavingEdit ? 'edit' : 'new';
        activeSaveSessionIdRef.current += 1;
        lastComposedResultRef.current = null;
        setIsRendering(false);
        setRenderProgress(0);
        setIsSavingEdit(false);
        setEditRenderProgress(0);
      } else if (!document.hidden && pendingBgInterruptNoticeRef.current) {
        const interruptedTarget = pendingBgInterruptNoticeRef.current;
        pendingBgInterruptNoticeRef.current = null;
        if (interruptedTarget === 'edit') {
          setEditRenderError(BG_INTERRUPT_MSG);
        } else {
          setRenderError(BG_INTERRUPT_MSG);
        }
        triggerToast(BG_INTERRUPT_MSG, 'warning');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isSavingEdit, triggerToast]);

  // Global Keyboard Shortcut: 'R' key toggle between READY and RECORDING (ignore Ctrl/Cmd/Alt combos)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (!isOpenRef.current) return;
      if (e.repeat) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'r' || e.key === 'R') {
        if (!settings.enableRShortcut) return;
        const active = document.activeElement;
        const shadowHost = document.getElementById('clipnu-overlay-host');
        const shadowActive = shadowHost?.shadowRoot?.activeElement;
        const currentActive = shadowActive || active;

        const isInput =
          currentActive &&
          (currentActive.tagName === 'INPUT' ||
            currentActive.tagName === 'TEXTAREA' ||
            currentActive.tagName === 'SELECT' ||
            (currentActive as HTMLElement).isContentEditable);

        if (isInput) {
          return;
        }

        const currentWF = workflowStateRef.current;

        if (currentWF === 'ready') {
          e.preventDefault();
          e.stopPropagation();
          startRecording();
        } else if (currentWF === 'recording') {
          e.preventDefault();
          e.stopPropagation();
          stopRecording();
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown, true);
    };
  }, [startRecording, stopRecording, settings.enableRShortcut]);

  const wrapperClasses = [
    'clipnu-overlay-wrapper',
    isOpen ? 'open' : '',
    isFullscreen ? 'fullscreen-hidden' : '',
    workflowState === 'recording' ? 'recording-active' : '',
    resolvedTheme === 'light' ? 'theme-light' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const extensionVersion = (() => {
    try {
      return (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.()?.version) || '0.1.0';
    } catch {
      return '0.1.0';
    }
  })();

  const detectedPlatform = videoState.platform || (videoState.isYouTube ? 'youtube' : 'unsupported');
  const isMultiPlatformLocked =
    (detectedPlatform === 'twitch' || detectedPlatform === 'kick') && !capabilities.canUseMultiPlatform;
  const isConnected =
    detectedPlatform !== 'unsupported' && videoState.isVideoPage && !isMultiPlatformLocked;
  const platformDisplayName =
    detectedPlatform === 'twitch' ? 'Twitch' : detectedPlatform === 'kick' ? 'Kick' : 'YouTube';
  const connectionLabel = isMultiPlatformLocked
    ? `${platformDisplayName} (Pro)`
    : isConnected
    ? `${platformDisplayName} Connected`
    : detectedPlatform !== 'unsupported'
    ? 'No Video Detected'
    : 'Not Connected';

  return (
    <>
      {/* 0. Video Region Selection Layer over YouTube video - Visible ONLY in Ready mode on YouTube video pages */}
      {isOpen && !isFullscreen && isConnected && workflowState === 'ready' && (
        <VideoSelectionOverlay
          activeFrame={activeSelectingFrame}
          onSetActiveFrame={setActiveSelectingFrame}
          frame1={frame1}
          frame2={frame2}
          onUpdateFrame1={setFrame1}
          onUpdateFrame2={setFrame2}
          isOverlayOpen={true}
          ratio={compositionRatio}
          workflowState={workflowState}
        />
      )}

      {/* Main Clipki Side Panel */}
      <aside className={wrapperClasses} aria-label="Clipki Overlay">
        {/* 1. Header */}
        <header className="clipnu-header">
          <div className="clipnu-brand">
            <ClipkiIcon size={26} theme={resolvedTheme} />
            <ClipkiWordmark height={22} theme={resolvedTheme} />
          </div>
          <button
            type="button"
            className="clipnu-close-btn"
            onClick={close}
            disabled={workflowState === 'recording'}
            aria-label={workflowState === 'recording' ? 'Stop recording before closing' : 'Close Clipki'}
            title={workflowState === 'recording' ? 'Stop recording before closing' : 'Close Clipki'}
          >
            ✕
          </button>
        </header>

        {/* 2. Navigation Tabs */}
        <nav className="clipnu-tabs" role="tablist" aria-label="Extension Navigation">
          <button
            type="button"
            role="tab"
            id="clipki-tab-studio"
            aria-controls="clipki-panel-studio"
            aria-selected={activeTab === 'clipping'}
            className={`clipnu-tab-btn ${activeTab === 'clipping' ? 'active' : ''}`}
            onClick={() => setActiveTab('clipping')}
          >
          Studio
          </button>
          <button
            type="button"
            role="tab"
            id="clipki-tab-library"
            aria-controls="clipki-panel-library"
            aria-selected={activeTab === 'saved'}
            className={`clipnu-tab-btn ${activeTab === 'saved' ? 'active' : ''}`}
            onClick={() => setActiveTab('saved')}
          >
            Library{savedClips.length > 0 ? ` (${savedClips.length})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            id="clipki-tab-settings"
            aria-controls="clipki-panel-settings"
            aria-selected={activeTab === 'settings'}
            className={`clipnu-tab-btn clipnu-tab-settings ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span>Settings</span>
          </button>
        </nav>

        {/* 3. Main Content Views */}
        <div
          className="clipnu-content-body"
          role="tabpanel"
          id={activeTab === 'settings' ? 'clipki-panel-settings' : activeTab === 'saved' ? 'clipki-panel-library' : 'clipki-panel-studio'}
          aria-labelledby={activeTab === 'settings' ? 'clipki-tab-settings' : activeTab === 'saved' ? 'clipki-tab-library' : 'clipki-tab-studio'}
        >
          {activeTab === 'settings' ? (
            /* SETTINGS TAB */
            <section className="clipnu-settings-view" aria-label="Clipki Settings">
              {/* 0. Account */}
              <div className="clipnu-settings-section">
                <h3 className="clipnu-settings-heading">Account</h3>
                <div className="clipnu-settings-card">
                  {authLoading && authState.status === 'disconnected' ? (
                    <div className="clipnu-settings-row">
                      <div className="clipnu-settings-label-col">
                        <span className="clipnu-settings-label">Checking account connection...</span>
                        <span className="clipnu-settings-sub">
                          Verifying session and usage with Clipki server
                        </span>
                      </div>
                    </div>
                  ) : authState.status === 'connected' ? (
                    <>
                      <div className="clipnu-settings-row">
                        <div className="clipnu-settings-label-col">
                          <span className="clipnu-settings-label">
                            {authState.email || 'Connected Account'}
                          </span>
                          <span className="clipnu-settings-sub">
                            Plan: {capabilities.plan === 'pro' ? (capabilities.licenceType === 'monthly' ? 'PRO MONTHLY' : capabilities.licenceType === 'yearly' ? 'PRO YEARLY' : 'PRO LIFETIME') : 'FREE'} • Exports:{' '}
                            {capabilities.monthlyExportsMax === null
                              ? 'Unlimited'
                              : `${authState.usage?.exportsUsed ?? 0}/${capabilities.monthlyExportsMax} this month`}{' '}
                            • Library: {savedClips.length}/{capabilities.savedClipsMax}
                          </span>
                          <span className="clipnu-settings-sub">
                            {authState.backendReachable === false
                              ? 'Server unreachable — using cached session'
                              : authState.lastVerifiedAt
                                ? `Last synced: ${new Date(authState.lastVerifiedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                                : 'Synced'}
                          </span>
                        </div>
                        <div className="clipnu-auth-actions">
                          {capabilities.plan === 'free' && (
                            <button
                              type="button"
                              className="clipnu-settings-secondary-btn"
                              onClick={() => openProUpgradePrompt('Clipki Pro')}
                            >
                              Upgrade
                            </button>
                          )}
                          <button
                            type="button"
                            className="clipnu-settings-secondary-btn"
                            disabled={authBusy}
                            onClick={() => {
                              setAuthBusy(true);
                              chrome.runtime.sendMessage(
                                { type: 'AUTH_DISCONNECT' },
                                (res: ExtensionAuthState | undefined) => {
                                  setAuthBusy(false);
                                  setAuthState(res || DISCONNECTED_AUTH_STATE);
                                  triggerToast('Signed out.', 'info');
                                }
                              );
                            }}
                          >
                            Sign out
                          </button>
                        </div>
                      </div>
                      {authState.errorMessage && (
                        <p className="clipnu-auth-error">{authState.errorMessage}</p>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="clipnu-settings-row stacked">
                        <div className="clipnu-settings-label-col">
                          <span className="clipnu-settings-label">Clipki Account</span>
                          <span className="clipnu-settings-sub">
                            Free Plan · {savedClips.length}/{capabilities.savedClipsMax} clips ·{' '}
                            {authState.backendReachable === false
                              ? 'Offline'
                              : `${authState.usage?.exportsUsed ?? 0}/6 exports`}
                          </span>
                        </div>
                        <div className="clipnu-auth-actions">
                          <button
                            type="button"
                            className="clipnu-save-clip-btn"
                            style={{ padding: '7px 14px', fontSize: '12px' }}
                            onClick={() => {
                              window.open(
                                `${DEFAULT_WEBSITE_BASE_URL}/login`,
                                '_blank',
                                'noopener,noreferrer'
                              );
                            }}
                          >
                            Sign in
                          </button>
                          <button
                            type="button"
                            className="clipnu-settings-secondary-btn"
                            onClick={() => openProUpgradePrompt('Clipki Pro')}
                          >
                            Upgrade to Pro
                          </button>
                          {authState.backendReachable === false && (
                            <button
                              type="button"
                              className="clipnu-settings-secondary-btn"
                              disabled={authBusy}
                              onClick={() => {
                                setAuthBusy(true);
                                chrome.runtime.sendMessage(
                                  { type: 'AUTH_REFRESH_SESSION' },
                                  (res: ExtensionAuthState | undefined) => {
                                    setAuthBusy(false);
                                    if (!chrome.runtime.lastError && res) {
                                      setAuthState(res);
                                    }
                                  }
                                );
                              }}
                            >
                              {authBusy ? '...' : 'Retry'}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="clipnu-settings-divider" />

                      <div className="clipnu-settings-row stacked">
                        <button
                          type="button"
                          className="clipnu-manual-code-toggle"
                          aria-expanded={showManualConnectCode}
                          onClick={() => setShowManualConnectCode((v) => !v)}
                        >
                          <span>{showManualConnectCode ? 'Hide manual connection' : 'Having trouble connecting?'}</span>
                        </button>

                        {showManualConnectCode && (
                          <div style={{ marginTop: '6px' }}>
                            <p className="clipnu-settings-hint" style={{ marginBottom: '6px' }}>
                              Enter a connection code from the Clipki website (Account page).
                            </p>
                            <div className="clipnu-auth-code-row">
                            <input
                              type="text"
                              className="clipnu-auth-code-input"
                              placeholder="Enter connection code"
                              value={authCodeInput}
                              onChange={(e) => setAuthCodeInput(e.target.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter' && authCodeInput.trim() && !authBusy) {
                                  e.preventDefault();
                                  setAuthBusy(true);
                                  chrome.runtime.sendMessage(
                                    {
                                      type: 'AUTH_CONNECT_WITH_CODE',
                                      payload: { code: authCodeInput.trim() },
                                    },
                                    (res: ExtensionAuthState | undefined) => {
                                      setAuthBusy(false);
                                      if (chrome.runtime.lastError || !res) {
                                        setAuthState((prev) => ({
                                          ...prev,
                                          status: 'error',
                                          errorMessage: 'Unable to reach Clipki background service. Reload tab and retry.',
                                        }));
                                        return;
                                      }
                                      setAuthState(res);
                                      if (res.status === 'connected') {
                                        setAuthCodeInput('');
                                        setShowManualConnectCode(false);
                                        triggerToast('Clipki account connected.', 'success');
                                      }
                                    }
                                  );
                                }
                              }}
                              onKeyUp={(e) => e.stopPropagation()}
                              aria-label="Extension connection code"
                            />
                            <button
                              type="button"
                              className="clipnu-settings-secondary-btn"
                              disabled={authBusy || !authCodeInput.trim()}
                              onClick={() => {
                                setAuthBusy(true);
                                chrome.runtime.sendMessage(
                                  {
                                    type: 'AUTH_CONNECT_WITH_CODE',
                                    payload: { code: authCodeInput.trim() },
                                  },
                                  (res: ExtensionAuthState | undefined) => {
                                    setAuthBusy(false);
                                    if (chrome.runtime.lastError || !res) {
                                      setAuthState((prev) => ({
                                        ...prev,
                                        status: 'error',
                                        errorMessage: 'Unable to reach Clipki background service. Reload tab and retry.',
                                      }));
                                      return;
                                    }
                                    setAuthState(res);
                                    if (res.status === 'connected') {
                                      setAuthCodeInput('');
                                      setShowManualConnectCode(false);
                                      triggerToast('Clipki account connected.', 'success');
                                    }
                                  }
                                );
                              }}
                            >
                              {authBusy ? 'Connecting...' : 'Connect'}
                            </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {authState.status === 'device_limit' && (
                        <div className="clipnu-device-limit-box" role="alert">
                          <p className="clipnu-auth-error">
                            <strong>Pro Active on Another Device:</strong>{' '}
                            {authState.activeDeviceLabel || 'Another Chrome installation'}.
                            Release the previous device on your Clipki Account page to transfer Pro here.
                          </p>
                          <button
                            type="button"
                            className="clipnu-settings-secondary-btn"
                            onClick={() => {
                              window.open(
                                `${DEFAULT_WEBSITE_BASE_URL}/account`,
                                '_blank',
                                'noopener,noreferrer'
                              );
                            }}
                          >
                            Manage / Release Device
                          </button>
                        </div>
                      )}

                      {authState.status !== 'device_limit' && authState.errorMessage && (
                        <p className="clipnu-auth-error">{authState.errorMessage}</p>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* 1. Appearance */}
              <div className="clipnu-settings-section">
                <h3 className="clipnu-settings-heading">Appearance</h3>
                <div className="clipnu-settings-card">
                  <div className="clipnu-settings-row stacked">
                    <div className="clipnu-settings-label-col">
                      <span className="clipnu-settings-label">Theme</span>
                      <span className="clipnu-settings-sub">Choose Dark, Light, or match your system</span>
                    </div>
                    <div className="clipnu-m3-segmented">
                      {(['dark', 'light', 'system'] as ThemePreference[]).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`clipnu-m3-segment-btn ${settings.theme === opt ? 'selected' : ''}`}
                          onClick={() => updateSettings({ theme: opt })}
                        >
                          {opt === 'dark' ? 'Dark' : opt === 'light' ? 'Light' : 'System'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Recording & Export Defaults */}
              <div className="clipnu-settings-section">
                <h3 className="clipnu-settings-heading">Defaults</h3>
                <div className="clipnu-settings-card">
                  <div className="clipnu-settings-row stacked">
                    <div className="clipnu-settings-label-col">
                      <span className="clipnu-settings-label">Download Behavior</span>
                      <span className="clipnu-settings-sub">Choose whether to ask or export directly</span>
                    </div>
                    <div className="clipnu-m3-segmented">
                      {([
                        { id: 'ask', label: 'Ask' },
                        { id: 'quick', label: 'Quick Export (1080p)' },
                        { id: 'remaster', label: 'Enhanced Export' },
                      ] as const).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`clipnu-m3-segment-btn ${settings.defaultDownloadMode === opt.id ? 'selected' : ''}`}
                          onClick={() => updateSettings({ defaultDownloadMode: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="clipnu-settings-divider" />

                  <div className="clipnu-settings-row stacked">
                    <span className="clipnu-settings-label">Default Split Layout</span>
                    <div className="clipnu-m3-segmented">
                      {(['50/50', '30/70', '70/30'] as CompositionRatio[]).map((r) => (
                        <button
                          key={r}
                          type="button"
                          className={`clipnu-m3-segment-btn ${settings.defaultSplitRatio === r ? 'selected' : ''}`}
                          onClick={() => updateSettings({ defaultSplitRatio: r })}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="clipnu-settings-divider" />

                  <div className="clipnu-settings-row stacked">
                    <span className="clipnu-settings-label">Default Caption Style</span>
                    <div className="clipnu-m3-segmented">
                      <button
                        type="button"
                        className={`clipnu-m3-segment-btn ${settings.defaultCaptionColor === 'white' ? 'selected' : ''}`}
                        onClick={() => updateSettings({ defaultCaptionColor: 'white' })}
                      >
                        Light
                      </button>
                      <button
                        type="button"
                        className={`clipnu-m3-segment-btn ${settings.defaultCaptionColor === 'black' ? 'selected' : ''}`}
                        onClick={() => updateSettings({ defaultCaptionColor: 'black' })}
                      >
                        Dark
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. Storage & Help */}
              <div className="clipnu-settings-section">
                <h3 className="clipnu-settings-heading">Storage & Help</h3>
                <div className="clipnu-settings-card">
                  <div className="clipnu-settings-row">
                    <div className="clipnu-settings-label-col">
                      <span className="clipnu-settings-label">Local Library</span>
                      <span className="clipnu-settings-sub">{savedClips.length} / {capabilities.savedClipsMax} clips stored locally</span>
                    </div>
                    {capabilities.plan !== 'pro' ? (
                      <button
                        type="button"
                        className="clipnu-settings-secondary-btn"
                        onClick={() => openProUpgradePrompt('Clear All Library')}
                        title="Pro feature — Clear All Library"
                      >
                        Clear All (Pro)
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="clipnu-settings-secondary-btn"
                        disabled={savedClips.length === 0}
                        onClick={() => setConfirmClearAll(true)}
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  <div className="clipnu-settings-divider" />

                  <div className="clipnu-settings-row">
                    <div className="clipnu-settings-label-col">
                      <span className="clipnu-settings-label">Quick Start Guide</span>
                      <span className="clipnu-settings-sub">Re-show the 3-step guide in Studio</span>
                    </div>
                    <button
                      type="button"
                      className="clipnu-settings-secondary-btn"
                      onClick={() => {
                        setHasSeenOnboarding(false);
                        try {
                          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                            chrome.storage.local.set({ clipki_onboarded: false });
                          } else {
                            localStorage.setItem('clipki_onboarded', 'false');
                          }
                        } catch {}
                        setActiveTab('clipping');
                      }}
                    >
                      Show Guide
                    </button>
                  </div>
                </div>
              </div>

              {/* 4b. Dev-Only Capability Override (Statically stripped in production builds) */}
              {import.meta.env.DEV && (
                <div className="clipnu-settings-section">
                  <h3 className="clipnu-settings-heading">Developer Mode (DEV Build Only)</h3>
                  <div className="clipnu-settings-card">
                    <div className="clipnu-settings-row stacked">
                      <div className="clipnu-settings-label-col">
                        <span className="clipnu-settings-label">Capability Override</span>
                        <span className="clipnu-settings-sub">Free is default. Toggle Pro locally to test M1 features.</span>
                      </div>
                      <div className="clipnu-m3-segmented">
                        {([
                          { id: 'free', label: 'Free (Default)' },
                          { id: 'pro', label: 'Pro (Dev)' },
                        ] as const).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={`clipnu-m3-segment-btn ${(devPlanOverride ?? 'free') === opt.id ? 'selected' : ''}`}
                            onClick={() => {
                              setDevCapabilitiesOverride(opt.id);
                              setDevPlanOverride(opt.id);
                              setCapabilities(getEffectiveCapabilities());
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="clipnu-settings-divider" />
                    <M3SpikeDevTester />
                  </div>
                </div>
              )}

              {/* 5. About & Feedback Link */}
              <div className="clipnu-settings-footer">
                <p className="clipnu-settings-privacy-note">
                  Clipki v{extensionVersion} · 100% local browser processing — zero data collected.
                </p>

                <div className="clipnu-feedback-box prominent">
                  <div className="clipnu-feedback-copy">
                    <span className="clipnu-feedback-title">Help us improve Clipki</span>
                    <p className="clipnu-feedback-sub">
                      Report bugs, request features, or share feedback directly with our team.
                    </p>
                  </div>
                  <a
                    href="https://clipki.sahiluxd.com/contact"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="clipnu-feedback-cta-btn"
                    title="Open Clipki feedback and contact page"
                  >
                    Give Feedback
                  </a>
                </div>
              </div>
            </section>
          ) : activeTab === 'saved' ? (
            editingClip ? (
              /* INLINE LIBRARY EDITOR (Only visible inside Library tab, with Back to Library) */
              <section className="clipnu-review-workspace">
                <div className="clipnu-library-edit-header">
                  <button
                    type="button"
                    className="clipnu-back-to-library-btn"
                    onClick={closeEditClip}
                    disabled={isSavingEdit}
                  >
                    ← Back to Library
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {editFrame1 && editFrame2 && (
                      <button
                        type="button"
                        className="clipnu-swap-frames-btn"
                        onClick={() => setEditSwapOrder((prev) => !prev)}
                        title="Swap top and bottom frames"
                      >
                        ⇅ Swap
                      </button>
                    )}
                    <span className="clipnu-library-edit-badge">Editing clip</span>
                  </div>
                </div>

                {/* Phone Mockup Preview */}
                <div className="clipnu-review-phone-wrap">
                  <PhonePreview
                    mode="review"
                    ratio={editCompositionRatio}
                    splitPercent={editSplitPercent}
                    onSplitPercentChange={(newPercent) => {
                      setEditSplitPercent(newPercent);
                      const newRatio = newPercent <= 35 ? '30/70' : newPercent >= 65 ? '70/30' : '50/50';
                      setEditCompositionRatio(newRatio);
                    }}
                    captionText={editCaptionText}
                    captionColor={editCaptionColor}
                    captionY={editCaptionY}
                    onCaptionYChange={setEditCaptionY}
                    aiCaptions={editAiCaptions}
                    thumbnailUrl={editingClip.thumbnailUrl}
                    frame1={editSwapOrder ? editFrame2 : editFrame1}
                    frame2={editSwapOrder ? editFrame1 : editFrame2}
                    onUpdateFrame1={editSwapOrder ? setEditFrame2 : setEditFrame1}
                    onUpdateFrame2={editSwapOrder ? setEditFrame1 : setEditFrame2}
                    reviewBlobUrl={editBlobUrl}
                    composedBlobUrl={null}
                    initialDuration={editingClip.duration}
                    trimStart={editTrimStart}
                    trimEnd={editTrimEnd}
                    trimmingActive={isTrimming}
                    onDurationLoaded={(dur) => {
                      setEditRawDuration(dur);
                      setEditTrimEnd((prev) => (prev <= 0 || prev > dur ? dur : prev));
                    }}
                    isDirectElement={editingClip.isDirectElement ?? true}
                    aspectRatio={editAspectRatio}
                    branding={capabilities.canUseCustomBranding ? branding : undefined}
                  />
                </div>

                {/* Interaction Tip Directly Below Preview */}
                <div className="clipnu-preview-interaction-hint">
                  <span className="hint-icon" aria-hidden="true">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#B6FF00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="16" x2="12" y2="12" />
                      <line x1="12" y1="8" x2="12.01" y2="8" />
                    </svg>
                  </span>
                  {editFrame1 && editFrame2 ? (
                    <span>Drag the divider to resize frames. <strong>Double-click</strong> any frame to zoom &amp; scale.</span>
                  ) : (
                    <span><strong>Double-click</strong> the frame to zoom &amp; scale.</span>
                  )}
                </div>

                {/* Filmstrip Trim Timeline (Library Edit — Step 2, above Aspect Ratio) */}
                {editRawDuration > 0.5 && (
                  <FilmstripTrimTimeline
                    videoUrl={editBlobUrl}
                    duration={editRawDuration}
                    trimStart={editTrimStart}
                    trimEnd={editTrimEnd}
                    locked={!capabilities.canEditClips}
                    onLockedClick={() => openProUpgradePrompt('Video Trimming')}
                    onTrimStart={() => {
                      if (!capabilities.canEditClips) {
                        openProUpgradePrompt('Video Trimming');
                        return;
                      }
                      setIsTrimming(true);
                    }}
                    onTrimEnd={() => setIsTrimming(false)}
                    onChange={(nextStart, nextEnd) => {
                      if (!capabilities.canEditClips) {
                        openProUpgradePrompt('Video Trimming');
                        return;
                      }
                      setEditTrimStart(nextStart);
                      setEditTrimEnd(nextEnd);
                    }}
                  />
                )}

                {/* Aspect Ratio Selector in Library Edit (Step 3) */}
                <div className="clipnu-m2-export-card">
                  <div className="clipnu-m2-row">
                    <span className="clipnu-control-label" style={{ marginBottom: 0 }}>Aspect Ratio</span>
                    <div className="clipnu-m2-pills">
                      {(['9:16', '1:1', '4:5', '16:9'] as AspectRatioOption[]).map((ar) => {
                        const allowed = capabilities.allowedAspectRatios.includes(ar);
                        return (
                          <button
                            key={ar}
                            type="button"
                            className={`clipnu-m2-pill-btn ${editAspectRatio === ar ? 'active' : ''} ${!allowed ? 'locked' : ''}`}
                            onClick={() => {
                              if (!allowed) {
                                openProUpgradePrompt(`Aspect Ratio (${ar})`);
                                return;
                              }
                              setEditAspectRatio(ar);
                            }}
                            title={
                              ({
                                '9:16': 'Vertical (9:16) — Shorts, Reels, TikTok',
                                '1:1': 'Square (1:1) — Instagram, LinkedIn, X',
                                '4:5': 'Portrait (4:5) — Instagram & Facebook feeds',
                                '16:9': 'Widescreen (16:9) — YouTube & web',
                              } as const)[ar] + (allowed ? '' : ' (Pro)')
                            }
                          >
                            <span>{ar}</span>
                            {!allowed && <span className="clipnu-pro-pill">Pro</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* M3 One-Click AI Captions Card (Library Edit) */}
                <div className="clipnu-ai-cta-card">
                  {isGeneratingAiCaptions && aiCaptionTargetRef.current === 'edit' ? (
                    <div className="clipnu-ai-generating-box" role="status" aria-live="polite">
                      <div className="clipnu-ai-generating-top">
                        <span>
                          {aiCaptionProgressText || 'Generating captions...'}
                          {typeof aiCaptionProgressPct === 'number' ? ` ${aiCaptionProgressPct}%` : ''}
                        </span>
                        <button type="button" className="clipnu-ai-mini-btn" onClick={handleCancelAiCaptions}>
                          Cancel
                        </button>
                      </div>
                      <div className="clipnu-render-progress-track">
                        <div
                          className="clipnu-render-progress-fill"
                          style={{ width: `${typeof aiCaptionProgressPct === 'number' ? aiCaptionProgressPct : 45}%` }}
                        />
                      </div>
                    </div>
                  ) : editAiCaptions ? (
                    <>
                      <div className="clipnu-ai-complete-row">
                        <div className="clipnu-ai-complete-info">
                          <span className="clipnu-ai-complete-title">AI Subtitles ready</span>
                          <span className="clipnu-ai-complete-sub">Check captions on the clip preview.</span>
                        </div>
                        <div className="clipnu-ai-complete-actions">
                          <button
                            type="button"
                            className="clipnu-ai-mini-btn"
                            onClick={() => handleGenerateAiCaptions('edit')}
                          >
                            Regenerate
                          </button>
                          <button
                            type="button"
                            className="clipnu-ai-mini-btn"
                            onClick={() => handleRemoveAiCaptions('edit')}
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                      {renderCaptionStyleSection('edit', editCaptionStyle)}
                    </>
                  ) : (
                    <button
                      type="button"
                      className={capabilities.canUseAiCaptions ? 'clipnu-ai-shimmer-btn' : 'clipnu-ai-locked-btn'}
                      onClick={() => handleGenerateAiCaptions('edit')}
                    >
                      <span>✨ Generate AI Subtitles</span>
                      {!capabilities.canUseAiCaptions && <span className="clipnu-pro-badge">PRO</span>}
                    </button>
                  )}
                  {aiCaptionPhase === 'error' && aiCaptionError && capabilities.canUseAiCaptions && (
                    <div className="clipnu-ai-error-box">
                      <span>{aiCaptionError}</span>
                      <button type="button" className="clipnu-ai-mini-btn" onClick={() => handleGenerateAiCaptions('edit')}>
                        Retry
                      </button>
                    </div>
                  )}
                </div>

              {/* Caption Input & Color Selector Row */}
                <div className="clipnu-review-caption-row">
                  <div className="clipnu-caption-col">
                    <label className="clipnu-control-label">Edit Title Banner (optional)</label>
                    <textarea
                      className="clipnu-caption-textarea"
                      placeholder="Type here"
                      value={editCaptionText}
                      onChange={(e) => setEditCaptionText(e.target.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                      onKeyUp={(e) => e.stopPropagation()}
                      rows={2}
                    />
                    <span className="clipnu-helper-text">
                      Shows a static text bar on your clip. Drag on preview to move.
                    </span>
                  </div>

                <div className="clipnu-color-col">
                  <label className="clipnu-control-label">Banner style</label>
                  <div className="clipnu-m3-segmented">
                    <button
                      type="button"
                      className={`clipnu-m3-segment-btn ${
                        editCaptionColor === 'white' ? 'selected' : ''
                      }`}
                      onClick={() => setEditCaptionColor('white')}
                      title="White Background / Black Text"
                    >
                      <span className="clipnu-color-swatch white" />
                      <span>Light</span>
                    </button>
                    <button
                      type="button"
                      className={`clipnu-m3-segment-btn ${
                        editCaptionColor === 'black' ? 'selected' : ''
                      }`}
                      onClick={() => setEditCaptionColor('black')}
                      title="Black Background / White Text"
                    >
                      <span className="clipnu-color-swatch black" />
                      <span>Dark</span>
                    </button>
                  </div>
                </div>
                </div>

                {editRenderError && (
                  <div className="clipnu-render-error-alert">
                    <span className="clipnu-render-error-icon" aria-hidden="true">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                      <line x1="12" y1="9" x2="12" y2="13" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                  </span>
                    <span className="clipnu-render-error-text">{editRenderError}</span>
                  </div>
                )}

                {isSavingEdit ? (
                  <div className="clipnu-rendering-progress-card" role="status" aria-live="polite">
                    <div className="clipnu-rendering-progress-header">
                      <span>Updating... {editRenderProgress}%</span>
                    </div>
                    <div className="clipnu-render-progress-track">
                      <div
                        className="clipnu-render-progress-fill"
                        style={{ width: `${editRenderProgress}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="clipnu-review-bottom-actions balanced-50-50">
                    <button
                      type="button"
                      className="clipnu-review-refresh-btn"
                      onClick={closeEditClip}
                    >
                      <span>Cancel</span>
                    </button>

                    <button
                      type="button"
                      className="clipnu-save-clip-btn"
                      onClick={handleSaveEditedClip}
                    >
                      Save Changes
                    </button>
                  </div>
                )}
              </section>
            ) : (
              /* STATE D: SAVED CLIPS TAB */
              <SavedClipsView
                savedClips={savedClips}
                maxClips={capabilities.savedClipsMax}
                monthlyExportsMax={capabilities.monthlyExportsMax}
                exportsUsed={authState.usage?.exportsUsed ?? 0}
                onUpgradeClick={() => {
                  window.open(
                    `${DEFAULT_WEBSITE_BASE_URL}/pricing`,
                    '_blank',
                    'noopener,noreferrer'
                  );
                }}
                canBatchExport={capabilities.canBatchExport}
                canEditClips={capabilities.canEditClips}
                allowedResolutions={capabilities.allowedResolutions}
                allowedFps={capabilities.allowedFps}
                allowedQualityPresets={capabilities.allowedQualityPresets}
                canUseAdvancedDeblur={capabilities.canUseAdvancedDeblur}
                onUpgradeFeature={openProUpgradePrompt}
                isBatchExporting={isBatchExporting}
                batchProgress={batchProgress}
                batchNotice={batchNotice}
                onDeleteClip={deleteSavedClip}
                onBatchDelete={handleBatchDelete}
                onBatchExport={handleBatchExport}
                onCancelBatchExport={handleCancelBatchExport}
                onPlayClip={handlePlayClip}
                onDownloadClip={handleDownloadClip}
                onEditClip={handleStartEditClip}
              />
            )
          ) : workflowState === 'review' ? (
            /* STATE C: REVIEW / CLIP PREVIEW (Clip preview.png) */
            <section className="clipnu-review-workspace">
              <div className="clipnu-review-header-row">
                <h2 className="clipnu-review-heading">Clip preview</h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {frame1 && frame2 && (
                    <button
                      type="button"
                      className="clipnu-swap-btn"
                      onClick={() => {
                        setSwapOrder((prev) => !prev);
                        setComposedUrl(null);
                        setHasUnsavedChanges(true);
                      }}
                      title="Swap top and bottom frames"
                    >
                      ⇅ Swap
                    </button>
                  )}
                </div>
              </div>

              {/* Phone Mockup Preview in Center */}
              <div className="clipnu-review-phone-wrap">
                <PhonePreview
                  mode="review"
                  ratio={compositionRatio}
                  splitPercent={splitPercent}
                  onSplitPercentChange={(newPercent) => {
                    setSplitPercent(newPercent);
                    const newRatio = newPercent <= 35 ? '30/70' : newPercent >= 65 ? '70/30' : '50/50';
                    setCompositionRatio(newRatio);
                    setComposedUrl(null);
                    setHasUnsavedChanges(true);
                  }}
                  captionText={captionText}
                  captionColor={captionColor}
                  captionY={captionY}
                  onCaptionYChange={(y) => {
                    setCaptionY(y);
                    setComposedUrl(null);
                    setHasUnsavedChanges(true);
                  }}
                  aiCaptions={reviewAiCaptions}
                  thumbnailUrl={videoState.thumbnailUrl}
                  frame1={swapOrder ? frame2 : frame1}
                  frame2={swapOrder ? frame1 : frame2}
                  onUpdateFrame1={(updater) => {
                    if (swapOrder) setFrame2(updater);
                    else setFrame1(updater);
                    setComposedUrl(null);
                    setHasUnsavedChanges(true);
                  }}
                  onUpdateFrame2={(updater) => {
                    if (swapOrder) setFrame1(updater);
                    else setFrame2(updater);
                    setComposedUrl(null);
                    setHasUnsavedChanges(true);
                  }}
                  reviewBlobUrl={recordedBlobUrl}
                  composedBlobUrl={composedBlobUrl}
                  initialDuration={captureDiagnostics.blobDuration || recordingElapsed}
                  trimStart={reviewTrimStart}
                  trimEnd={reviewTrimEnd}
                  trimmingActive={isTrimming}
                  onDurationLoaded={(dur) => {
                    setReviewRawDuration(dur);
                    setReviewTrimEnd((prev) => (prev <= 0 || prev > dur ? dur : prev));
                  }}
                  isDirectElement={isDirectCapture}
                  aspectRatio={exportAspectRatio}
                  branding={capabilities.canUseCustomBranding ? branding : undefined}
                />
              </div>

              {/* Interaction Tip Directly Below Preview */}
              <div className="clipnu-preview-interaction-hint">
                <span className="hint-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#B6FF00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="16" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12.01" y2="8" />
                  </svg>
                </span>
                {frame1 && frame2 ? (
                  <span>Drag the divider to resize frames. <strong>Double-click</strong> any frame to zoom &amp; scale.</span>
                ) : (
                  <span><strong>Double-click</strong> the frame to zoom &amp; scale.</span>
                )}
              </div>

              {/* Filmstrip Trim Timeline (Studio Review — Step 2, always visible when duration > 0.5s) */}
              {(() => {
                const effectiveDur =
                  reviewRawDuration > 0.5
                    ? reviewRawDuration
                    : captureDiagnostics.blobDuration || recordingElapsed || 0;
                if (effectiveDur <= 0.5) return null;
                const effectiveEnd =
                  reviewTrimEnd > 0.5 && reviewTrimEnd <= effectiveDur ? reviewTrimEnd : effectiveDur;
                return (
                  <FilmstripTrimTimeline
                    videoUrl={recordedBlobUrl}
                    duration={effectiveDur}
                    trimStart={reviewTrimStart}
                    trimEnd={effectiveEnd}
                    locked={!capabilities.canEditClips}
                    onLockedClick={() => openProUpgradePrompt('Video Trimming')}
                    onTrimStart={() => {
                      if (!capabilities.canEditClips) {
                        openProUpgradePrompt('Video Trimming');
                        return;
                      }
                      setIsTrimming(true);
                    }}
                    onTrimEnd={() => setIsTrimming(false)}
                    onChange={(nextStart, nextEnd) => {
                      if (!capabilities.canEditClips) {
                        openProUpgradePrompt('Video Trimming');
                        return;
                      }
                      setReviewRawDuration((prev) => (prev > 0.5 ? prev : effectiveDur));
                      setReviewTrimStart(nextStart);
                      setReviewTrimEnd(nextEnd);
                      setComposedUrl(null);
                      setHasUnsavedChanges(true);
                    }}
                  />
                );
              })()}

              {/* Aspect Ratio Selector (Step 3; Resolution, FPS & Quality in Download) */}
              <div className="clipnu-m2-export-card">
                <div className="clipnu-m2-row">
                  <span className="clipnu-control-label" style={{ marginBottom: 0 }}>Aspect Ratio</span>
                  <div className="clipnu-m2-pills">
                    {(['9:16', '1:1', '4:5', '16:9'] as AspectRatioOption[]).map((ar) => {
                      const allowed = capabilities.allowedAspectRatios.includes(ar);
                      return (
                        <button
                          key={ar}
                          type="button"
                          className={`clipnu-m2-pill-btn ${exportAspectRatio === ar ? 'active' : ''} ${!allowed ? 'locked' : ''}`}
                          onClick={() => {
                            if (!allowed) {
                              openProUpgradePrompt(`Aspect Ratio (${ar})`);
                              return;
                            }
                            setExportAspectRatio(ar);
                            setComposedUrl(null);
                            setHasUnsavedChanges(true);
                          }}
                          title={allowed ? `Export in ${ar}` : `Pro feature (${ar})`}
                        >
                          <span>{ar}</span>
                          {!allowed && <span className="clipnu-pro-pill">Pro</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* M3 One-Click AI Captions Card (Review) */}
              <div className="clipnu-ai-cta-card">
                {isGeneratingAiCaptions && aiCaptionTargetRef.current === 'review' ? (
                  <div className="clipnu-ai-generating-box" role="status" aria-live="polite">
                    <div className="clipnu-ai-generating-top">
                      <span>
                        {aiCaptionProgressText || 'Generating captions...'}
                        {typeof aiCaptionProgressPct === 'number' ? ` ${aiCaptionProgressPct}%` : ''}
                      </span>
                      <button type="button" className="clipnu-ai-mini-btn" onClick={handleCancelAiCaptions}>
                        Cancel
                      </button>
                    </div>
                    <div className="clipnu-render-progress-track">
                      <div
                        className="clipnu-render-progress-fill"
                        style={{ width: `${typeof aiCaptionProgressPct === 'number' ? aiCaptionProgressPct : 45}%` }}
                      />
                    </div>
                  </div>
                ) : reviewAiCaptions ? (
                  <>
                    <div className="clipnu-ai-complete-row">
                      <div className="clipnu-ai-complete-info">
                        <span className="clipnu-ai-complete-title">AI Subtitles ready</span>
                        <span className="clipnu-ai-complete-sub">Check captions on the clip preview.</span>
                      </div>
                      <div className="clipnu-ai-complete-actions">
                        <button
                          type="button"
                          className="clipnu-ai-mini-btn"
                          onClick={() => handleGenerateAiCaptions('review')}
                        >
                          Regenerate
                        </button>
                        <button
                          type="button"
                          className="clipnu-ai-mini-btn"
                          onClick={() => handleRemoveAiCaptions('review')}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                    {renderCaptionStyleSection('review', reviewCaptionStyle)}
                  </>
                ) : (
                  <button
                    type="button"
                    className={capabilities.canUseAiCaptions ? 'clipnu-ai-shimmer-btn' : 'clipnu-ai-locked-btn'}
                    onClick={() => handleGenerateAiCaptions('review')}
                  >
                    <span>✨ Generate Captions with AI</span>
                    {!capabilities.canUseAiCaptions && <span className="clipnu-pro-badge">PRO</span>}
                  </button>
                )}
                {aiCaptionPhase === 'error' && aiCaptionError && capabilities.canUseAiCaptions && (
                  <div className="clipnu-ai-error-box">
                    <span>{aiCaptionError}</span>
                    <button type="button" className="clipnu-ai-mini-btn" onClick={() => handleGenerateAiCaptions('review')}>
                      Retry
                    </button>
                  </div>
                )}
              </div>

              {/* Caption Input & Color Selector Row */}
              <div className="clipnu-review-caption-row">
                <div className="clipnu-caption-col">
                  <label className="clipnu-control-label">Add Title Banner (optional)</label>
                  <textarea
                    className="clipnu-caption-textarea"
                    placeholder="Type here"
                    value={captionText}
                    onChange={(e) => {
                      setCaptionText(e.target.value);
                      setComposedUrl(null);
                      setHasUnsavedChanges(true);
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                    onKeyUp={(e) => e.stopPropagation()}
                    rows={2}
                  />
                  <span className="clipnu-helper-text">
                    Shows a static text bar on your clip. Drag on preview to move.
                  </span>
                </div>

                <div className="clipnu-color-col">
                  <label className="clipnu-control-label">Banner style</label>
                  <div className="clipnu-m3-segmented">
                    <button
                      type="button"
                      className={`clipnu-m3-segment-btn ${
                        captionColor === 'white' ? 'selected' : ''
                      }`}
                      onClick={() => {
                        setCaptionColor('white');
                        setComposedUrl(null);
                        setHasUnsavedChanges(true);
                      }}
                      title="White Background / Black Text"
                    >
                      <span className="clipnu-color-swatch white" />
                      <span>Light</span>
                    </button>
                    <button
                      type="button"
                      className={`clipnu-m3-segment-btn ${
                        captionColor === 'black' ? 'selected' : ''
                      }`}
                      onClick={() => {
                        setCaptionColor('black');
                        setComposedUrl(null);
                        setHasUnsavedChanges(true);
                      }}
                      title="Black Background / White Text"
                    >
                      <span className="clipnu-color-swatch black" />
                      <span>Dark</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Explicit 2K/60fps Hardware Unsupported Fallback Prompt (Never silent downgrade) */}
              {renderFallbackPrompt && renderFallbackPrompt.target !== 'remaster' && (
                <div className="clipnu-m2-fallback-alert" role="alert">
                  <p className="clipnu-m2-fallback-msg">{renderFallbackPrompt.message}</p>
                  <div className="clipnu-m2-fallback-actions">
                    <button
                      type="button"
                      className="clipnu-m1-small-btn primary"
                      onClick={() => {
                        setExportResolution('1080p');
                        setExportFps(30);
                        setRenderFallbackPrompt(null);
                        setComposedUrl(null);
                        setHasUnsavedChanges(true);
                      }}
                    >
                      Switch to 1080p / 30 FPS
                    </button>
                    <button
                      type="button"
                      className="clipnu-m1-small-btn"
                      onClick={() => setRenderFallbackPrompt(null)}
                    >
                      Keep Settings
                    </button>
                  </div>
                </div>
              )}

              {/* Render Error Alert if applicable */}
              {renderError && (
                <div className="clipnu-render-error-alert">
                  <span className="clipnu-render-error-icon" aria-hidden="true">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                      <line x1="12" y1="9" x2="12" y2="13" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                  </span>
                  <span className="clipnu-render-error-text">{renderError}</span>
                </div>
              )}

              {/* Bottom Actions Row: Side-by-Side Refresh (with Discard Confirm) and Save Clip */}
              {/* Bottom Action Bar: Balanced 50/50 Refresh & Save Clip (or clean rendering progress) */}
              {isRendering ? (
                <div className="clipnu-rendering-progress-card" role="status" aria-live="polite">
                  <div className="clipnu-rendering-progress-header">
                    <span>Rendering... {renderProgress}%</span>
                  </div>
                  <div className="clipnu-render-progress-track">
                    <div
                      className="clipnu-render-progress-fill"
                      style={{ width: `${renderProgress}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="clipnu-review-bottom-actions balanced-50-50">
                  <button
                    type="button"
                    className="clipnu-review-refresh-btn"
                    onClick={() => setConfirmRefresh(true)}
                    title="Discard recording and return to Studio"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                    </svg>
                    <span>Discard</span>
                  </button>

                  {composedBlobUrl && savedClipId && !hasUnsavedChanges ? (
                    <div className="clipnu-saved-success-pill">
                      <span className="clipnu-saved-success-icon">✓</span>
                      <span>Saved to Library</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="clipnu-save-clip-btn"
                      onClick={saveClip}
                      disabled={isRendering || !hasValidSaveSelection(frame1, frame2)}
                      title={
                        !hasValidSaveSelection(frame1, frame2)
                          ? 'Select at least Frame 1 on the video to save'
                          : 'Render and save clip'
                      }
                    >
                      {hasUnsavedChanges ? 'Save Updated Clip' : 'Save Clip'}
                    </button>
                  )}
                </div>
              )}
              {!hasValidSaveSelection(frame1, frame2) && !(composedBlobUrl && savedClipId && !hasUnsavedChanges) && (
                <p className="clipnu-frame-guard-hint" role="status">
                  Select at least Frame 1 on the video to enable Save Clip.
                </p>
              )}
            </section>
          ) : (
            /* CLIPPING TAB (STATE A: READY or STATE B: RECORDING) */
            <>
              {/* Connection Status (shown only when connected to a supported video) */}
              {isConnected && (
                <section className="clipnu-row clipnu-connection-row">
                  <div className="clipnu-connection-status">
                    <span className="clipnu-status-indicator connected">
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        <path
                          fillRule="evenodd"
                          d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                          clipRule="evenodd"
                        />
                      </svg>
                    </span>
                    <span className="clipnu-connection-text">{connectionLabel}</span>
                  </div>
                </section>
              )}

              {/* Non-YouTube / No Video Alert */}
              {!isConnected && workflowState === 'ready' && (
                <section className="clipnu-non-youtube-alert" role="alert">
                  <div className="clipnu-non-youtube-alert-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <line x1="12" y1="16" x2="12.01" y2="16" />
                    </svg>
                  </div>
                  <div className="clipnu-non-youtube-alert-body">
                    <h4 className="clipnu-non-youtube-alert-title">
                      {isMultiPlatformLocked
                        ? `${platformDisplayName} clipping requires Clipki Pro`
                        : 'Open a YouTube, Twitch, or Kick video to capture moments'}
                    </h4>
                    <p className="clipnu-non-youtube-alert-desc">
                      {isMultiPlatformLocked
                        ? 'YouTube is free for all users. Upgrade to Clipki Pro to unlock Twitch and Kick clipping.'
                        : detectedPlatform !== 'unsupported'
                        ? `Select any ${platformDisplayName} stream, VOD, or clip to start framing and recording.`
                        : 'Open a video on YouTube (Free), or Twitch and Kick (Pro) to start framing and recording.'}
                    </p>
                    {detectedPlatform === 'unsupported' && (
                      <div className="clipnu-non-youtube-alert-actions">
                        <button
                          type="button"
                          className="clipnu-non-youtube-btn primary"
                          onClick={() => {
                            window.open('https://www.youtube.com', '_blank', 'noopener,noreferrer');
                          }}
                        >
                          Open YouTube
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Source Video Information Card */}
              {isConnected && (
              <section className="clipnu-video-card">
                <div className="clipnu-thumbnail-wrap">
                  {videoState.thumbnailUrl ? (
                    <img
                      src={videoState.thumbnailUrl}
                      alt={videoState.title}
                      className="clipnu-thumbnail-img"
                    />
                  ) : (
                    <div className="clipnu-thumbnail-placeholder">
                      <span>No Thumbnail</span>
                    </div>
                  )}
                </div>

                <div className="clipnu-video-details">
                  <h3 className="clipnu-video-title" title={videoState.title}>
                    {videoState.title}
                  </h3>
                  <div className="clipnu-video-time-wrap">
                    <VideoTimestamp duration={videoState.duration} />
                  </div>
                </div>
              </section>
              )}

              {/* Moment Finder (Pro only; engine untouched) */}
              {workflowState === 'ready' && isConnected && (
                capabilities.canUseMomentFinder ? (
                  <MomentFinderPanel
                    state={momentFinderState}
                    selectedMomentIndex={selectedMomentIndex}
                    editedBoundsByIndex={editedBoundsByIndex}
                    previewStatus={previewStatus}
                    onFindMoments={handleFindMoments}
                    onCancel={() => cancelMomentFinderJob(true)}
                    onDismiss={() => {
                      cancelMomentFinderJob(true);
                      setMomentFinderState(INITIAL_MOMENT_FINDER_STATE);
                      setSelectedMomentIndex(null);
                    }}
                    onSelectMoment={handleSelectMoment}
                    onPreviewMoment={handlePreviewMoment}
                    onPausePreview={handlePausePreview}
                    onResumePreview={handleResumePreview}
                    onStopPreview={handleStopPreview}
                    onAdjustBounds={handleAdjustBounds}
                    onResetBounds={handleResetBounds}
                  />
                ) : (
                  <section className="clipnu-moment-locked-card" aria-label="Moment Finder Pro feature">
                    <div className="clipnu-moment-locked-row">
                      <div className="clipnu-settings-label-col">
                        <span className="clipnu-settings-label">Moment Finder</span>
                        <span className="clipnu-settings-sub">
                          Automatically detect highlight-worthy moments in this video.
                        </span>
                      </div>
                      <button
                        type="button"
                        className="clipnu-upgrade-highlight-btn"
                        onClick={() => openProUpgradePrompt('Moment Finder')}
                      >
                        Upgrade
                      </button>
                    </div>
                  </section>
                )
              )}

              {/* First-Run Onboarding Guide */}
              {workflowState === 'ready' && isConnected && !hasSeenOnboarding && (
                <section className="clipnu-onboarding-card" aria-label="Quick start guide">
                  <div className="clipnu-onboarding-header">
                    <span className="clipnu-onboarding-title">How Clipki works</span>
                    <button
                      type="button"
                      className="clipnu-onboarding-dismiss"
                      onClick={() => {
                        setHasSeenOnboarding(true);
                        try {
                          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                            chrome.storage.local.set({ clipki_onboarded: true });
                          } else {
                            localStorage.setItem('clipki_onboarded', 'true');
                          }
                        } catch {}
                      }}
                    >
                      Got it
                    </button>
                  </div>
                  <div className="clipnu-onboarding-steps">
                    <div className="clipnu-onboarding-step">
                      <span className="clipnu-step-num">1</span>
                      <span>Click <strong>Select Frame 1 &amp; 2</strong>, then drag on the video</span>
                    </div>
                    <div className="clipnu-onboarding-step">
                      <span className="clipnu-step-num">2</span>
                      <span>Hit <strong>Clip now</strong> (or press <kbd className="clipnu-kbd-inline">R</kbd>) to record</span>
                    </div>
                    <div className="clipnu-onboarding-step">
                      <span className="clipnu-step-num">3</span>
                      <span>Adjust framing, add captions &amp; save your clip</span>
                    </div>
                  </div>
                </section>
              )}

              {/* Low-Resolution Source Tip */}
              {workflowState === 'ready' &&
                isConnected &&
                ytQualityLabel &&
                !['hd1080', 'hd1440', 'hd2160', 'highres'].includes(ytQualityLabel) && (
                  <div className="clipnu-quality-tip-banner" role="note">
                    <span>
                      YouTube is at <strong>{ytQualityLabel}</strong> — switch YouTube to <strong>1080p+</strong> before recording for sharpest crops.
                    </span>
                  </div>
                )}

              {/* Prominent Frame Selection Section (Ready Mode) */}
              {workflowState === 'ready' && isConnected && (
                <section
                  className="clipnu-frame-picker-section"
                  aria-label="Select Video Frames"
                >
                  <div className="clipnu-frame-picker-header">
                    <span className="clipnu-frame-picker-label">Select capture frames</span>
                    <span className="clipnu-frame-picker-sub">Pick 1 for full-screen, or both to split</span>
                  </div>
                  <div className="clipnu-frame-picker-grid">
                    <button
                      type="button"
                      className={`clipnu-frame-card-btn frame1-btn ${
                        activeSelectingFrame === 'frame1'
                          ? 'selecting'
                          : frame1
                          ? 'selected'
                          : isConnected && !frame2
                          ? 'nudge-pulse'
                          : ''
                      }`}
                      onClick={() =>
                        setActiveSelectingFrame((prev) =>
                          prev === 'frame1' ? null : 'frame1'
                        )
                      }
                      title="Click, then drag on the video to define Frame 1 crop region"
                    >
                      <span className="clipnu-frame-card-icon" aria-hidden="true">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M6 2v14a2 2 0 0 0 2 2h14" />
                          <path d="M18 22V8a2 2 0 0 0-2-2H2" />
                        </svg>
                      </span>
                      <span className="clipnu-frame-card-text">
                        {activeSelectingFrame === 'frame1'
                          ? 'Draw on video...'
                          : frame1
                          ? 'Frame 1 ✓'
                          : 'Select Frame 1'}
                      </span>
                    </button>

                    <button
                      type="button"
                      className={`clipnu-frame-card-btn frame2-btn ${
                        activeSelectingFrame === 'frame2'
                          ? 'selecting'
                          : frame2
                          ? 'selected'
                          : ''
                      }`}
                      onClick={() =>
                        setActiveSelectingFrame((prev) =>
                          prev === 'frame2' ? null : 'frame2'
                        )
                      }
                      title="Click, then drag on the video to define Frame 2 crop region"
                    >
                      <span className="clipnu-frame-card-icon" aria-hidden="true">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M6 2v14a2 2 0 0 0 2 2h14" />
                          <path d="M18 22V8a2 2 0 0 0-2-2H2" />
                        </svg>
                      </span>
                      <span className="clipnu-frame-card-text">
                        {activeSelectingFrame === 'frame2'
                          ? 'Draw on video...'
                          : frame2
                          ? 'Frame 2 ✓'
                          : 'Select Frame 2'}
                      </span>
                    </button>
                  </div>
                </section>
              )}

              {/* STATE A: READY TO RECORD */}
              {workflowState === 'ready' && isConnected && (
                <section className="clipnu-state-ready-box">
                  <button
                    type="button"
                    className="clipnu-clip-now-btn full-width"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                    }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      startRecording();
                    }}
                    disabled={!isConnected}
                    title={
                      isConnected
                        ? 'Start clipping (Press R)'
                        : 'Open a supported video first'
                    }
                  >
                    <span>Clip now</span>
                  </button>
                </section>
              )}

              {/* Compact Bottom Sticky Help & Tips CTA */}
              {workflowState === 'ready' && (
                <div className="clipnu-studio-help-footer">
                  <button
                    type="button"
                    className="clipnu-studio-help-cta"
                    onClick={() => setShowQualityFaq(true)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="10" />
                      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                    <span>Help, Quality Tips &amp; Shortcuts</span>
                  </button>
                </div>
              )}


              {/* STATE B: RECORDING IN PROGRESS (Unified, single clean card) */}
              {workflowState === 'recording' && (
                <section className="clipnu-recording-banner">
                  <div className="clipnu-recording-status-row">
                    <div className="clipnu-recording-indicator">
                      <span className="clipnu-recording-pulse-dot" />
                      <span className="clipnu-recording-badge">
                        RECORDING
                      </span>
                      {isSourcePausedOrBuffering && (
                        <span className="clipnu-recording-paused-pill" role="status">
                          Video paused
                        </span>
                      )}
                    </div>
                    <div className="clipnu-recording-timer" aria-live="polite">
                      {formatTimestamp(recordingElapsed)}
                    </div>
                  </div>

                  <p className="clipnu-recording-hint">
                    Press <strong>R</strong> or click the button below to finish recording.
                  </p>

                  <button
                    type="button"
                    className="clipnu-stop-recording-btn"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                    }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      stopRecording();
                    }}
                    title="Stop (Press R)"
                  >
                    <span className="clipnu-stop-icon" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                </section>
              )}
            </>
          )}
        </div>

        {/* Toast Notification */}
        {showSaveToast && (
          <div
            className={`clipnu-save-toast variant-${saveToastVariant}`}
            role={saveToastVariant === 'error' ? 'alert' : 'status'}
            aria-live="polite"
          >
            <span className="clipnu-save-toast-icon" aria-hidden="true">
              {saveToastVariant === 'success'
                ? '✓'
                : saveToastVariant === 'error'
                  ? '!'
                  : saveToastVariant === 'warning'
                    ? '⚠'
                    : 'i'}
            </span>
            <span>{saveToastText}</span>
          </div>
        )}
      </aside>

      {/* Free Library Limit Upgrade Modal (10 clips) — rendered outside transformed <aside> */}
      {showLibraryLimitModal && (
        <div
          className="clipnu-download-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Library limit reached"
          onClick={() => setShowLibraryLimitModal(false)}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div
            className="clipnu-download-dialog clipnu-pro-comparison-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="clipnu-download-header">
              <div>
                <h3 className="clipnu-download-title">
                  Library Limit Reached ({savedClips.length}/{capabilities.savedClipsMax})
                </h3>
                <p className="clipnu-download-subtitle">
                  Your current recording is preserved in Review. Delete an existing clip or upgrade to store up to 50 clips.
                </p>
              </div>
              <button
                type="button"
                className="clipnu-download-close-btn"
                onClick={() => setShowLibraryLimitModal(false)}
                aria-label="Close library limit modal"
              >
                ✕
              </button>
            </div>
            <PlanPricingGrid
              pricing={publicPricing}
              plan={capabilities.plan}
              licenceType={capabilities.licenceType}
              onUpgradeLifetime={() => {
                setShowLibraryLimitModal(false);
                window.open(
                  `${DEFAULT_WEBSITE_BASE_URL}/pricing?plan=lifetime`,
                  '_blank',
                  'noopener,noreferrer'
                );
              }}
            />
            <div className="clipnu-limit-modal-actions">
              <button
                type="button"
                className="clipnu-settings-secondary-btn full-width"
                onClick={() => setShowLibraryLimitModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Free Monthly Export Quota Upgrade Modal (6/month) — rendered outside transformed <aside> */}
      {showExportQuotaModal && (
        <div
          className="clipnu-download-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Monthly export quota reached"
          onClick={() => setShowExportQuotaModal(false)}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div
            className="clipnu-download-dialog clipnu-pro-comparison-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="clipnu-download-header">
              <div>
                <h3 className="clipnu-download-title">
                  Monthly Export Quota Reached ({authState.usage?.exportsUsed ?? 6}/
                  {capabilities.monthlyExportsMax ?? 6})
                </h3>
                <p className="clipnu-download-subtitle">
                  You have used all 6 Free monthly exports for this UTC calendar month. Your clip and edits remain safely preserved.
                </p>
              </div>
              <button
                type="button"
                className="clipnu-download-close-btn"
                onClick={() => setShowExportQuotaModal(false)}
                aria-label="Close export quota modal"
              >
                ✕
              </button>
            </div>
            <PlanPricingGrid
              pricing={publicPricing}
              plan={capabilities.plan}
              licenceType={capabilities.licenceType}
              onUpgradeLifetime={() => {
                setShowExportQuotaModal(false);
                window.open(
                  `${DEFAULT_WEBSITE_BASE_URL}/pricing?plan=lifetime`,
                  '_blank',
                  'noopener,noreferrer'
                );
              }}
            />
            <div className="clipnu-limit-modal-actions">
              <button
                type="button"
                className="clipnu-settings-secondary-btn full-width"
                onClick={() => setShowExportQuotaModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Universal Free vs Pro Comparison Modal — rendered outside transformed <aside> */}
      {proUpgradeFeature && (
        <div
          className="clipnu-download-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${proUpgradeFeature} requires Clipki Pro`}
          onClick={() => setProUpgradeFeature(null)}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setProUpgradeFeature(null);
          }}
        >
          <div
            className="clipnu-download-dialog clipnu-pro-comparison-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="clipnu-download-header">
              <div>
                <h3 className="clipnu-download-title">{proUpgradeFeature} is a Pro feature</h3>
                <p className="clipnu-download-subtitle">
                  Compare all Clipki plans and unlock creator tools.
                </p>
              </div>
              <button
                type="button"
                className="clipnu-download-close-btn"
                onClick={() => setProUpgradeFeature(null)}
                aria-label="Close Pro upgrade modal"
              >
                ✕
              </button>
            </div>

            <PlanPricingGrid
              pricing={publicPricing}
              plan={capabilities.plan}
              licenceType={capabilities.licenceType}
              onUpgradeLifetime={() => {
                setProUpgradeFeature(null);
                window.open(
                  `${DEFAULT_WEBSITE_BASE_URL}/pricing?plan=lifetime`,
                  '_blank',
                  'noopener,noreferrer'
                );
              }}
            />
          </div>
        </div>
      )}

      {/* Refresh / Discard Confirmation Modal */}
      {confirmRefresh && (
        <div
          className="clipnu-download-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm refresh"
          onClick={() => setConfirmRefresh(false)}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setConfirmRefresh(false);
          }}
        >
          <div className="clipnu-download-dialog clipnu-confirm-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="clipnu-download-header">
              <h3 className="clipnu-download-title">Discard this recording?</h3>
              <button
                type="button"
                className="clipnu-download-close-btn"
                onClick={() => setConfirmRefresh(false)}
                aria-label="Close confirmation modal"
              >
                ✕
              </button>
            </div>
            <p className="clipnu-limit-modal-body">
              Your current recording and unsaved edits will be lost.
            </p>
            <div className="clipnu-confirm-modal-actions">
              <button
                type="button"
                className="clipnu-settings-secondary-btn"
                onClick={() => setConfirmRefresh(false)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="clipnu-settings-danger-btn"
                onClick={() => {
                  setConfirmRefresh(false);
                  restoreSelectionBoxes();
                  setWorkflowState('ready');
                  setRecordingElapsed(0);
                  setBlobUrl(null);
                  setComposedUrl(null);
                  setSavedClipId(null);
                  setHasUnsavedChanges(false);
                  setRenderError(null);
                  setReviewAiCaptions(null);
                  setAiCaptionPhase('idle');
                  setAiCaptionError(null);
                  setAiCaptionProgressPct(null);
                  setAiCaptionProgressText('');
                  rawRecordedBlobRef.current = null;
                  lastComposedResultRef.current = null;
                }}
              >
                Discard recording
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear All Confirmation Modal (Pro) */}
      {confirmClearAll && (
        <div
          className="clipnu-download-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm clear all clips"
          onClick={() => setConfirmClearAll(false)}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setConfirmClearAll(false);
          }}
        >
          <div className="clipnu-download-dialog clipnu-confirm-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="clipnu-download-header">
              <h3 className="clipnu-download-title">Delete all saved clips?</h3>
              <button
                type="button"
                className="clipnu-download-close-btn"
                onClick={() => setConfirmClearAll(false)}
                aria-label="Close confirmation modal"
              >
                ✕
              </button>
            </div>
            <p className="clipnu-limit-modal-body">
              All clips in your local library will be permanently removed.
            </p>
            <div className="clipnu-confirm-modal-actions">
              <button
                type="button"
                className="clipnu-settings-secondary-btn"
                onClick={() => setConfirmClearAll(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="clipnu-settings-danger-btn"
                onClick={handleClearAllClips}
              >
                Delete all
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Help, Quality Tips & Keyboard Shortcuts Modal */}
      {showQualityFaq && (
        <div
          className="clipnu-download-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Help, Quality Tips and Shortcuts"
          onClick={() => setShowQualityFaq(false)}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setShowQualityFaq(false);
          }}
        >
          <div className="clipnu-download-dialog clipnu-faq-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="clipnu-download-header">
              <div>
                <h3 className="clipnu-download-title">Help, Tips &amp; Shortcuts</h3>
                <p className="clipnu-download-subtitle">Get the sharpest clips and faster workflow</p>
              </div>
              <button
                type="button"
                className="clipnu-download-close-btn"
                onClick={() => setShowQualityFaq(false)}
                aria-label="Close Help and Tips modal"
              >
                ✕
              </button>
            </div>

            <div className="clipnu-faq-modal-body">
              <div className="clipnu-faq-list">
                <div className="clipnu-faq-item">
                  <strong>1. Set the video player to 1080p or higher first</strong>
                  <p>Cropping zooms into a smaller region of the player. Switching the source video to 1080p+ before clipping gives much sharper results.</p>
                </div>
                <div className="clipnu-faq-item">
                  <strong>2. Keep the video tab visible while recording</strong>
                  <p>Minimizing or covering the browser window can cause Chrome to throttle video playback. Keep it visible on screen during capture.</p>
                </div>
                <div className="clipnu-faq-item">
                  <strong>3. Use Enhanced Export on download for small crops</strong>
                  <p>When cropping a small facecam or screen area, choose Enhanced Export when downloading for sharper edges.</p>
                </div>
                <div className="clipnu-faq-item">
                  <strong>4. Close heavy background tabs if frames drop</strong>
                  <p>Closing other screen recorders or heavy video tabs keeps frame pacing smooth.</p>
                </div>
              </div>

              <div className="clipnu-faq-shortcuts-box">
                <h4 className="clipnu-faq-shortcuts-title">Keyboard Shortcuts</h4>
                <div className="clipnu-shortcuts-list">
                  <div className="clipnu-shortcut-item">
                    <span>Start / Stop recording</span>
                    <kbd className="clipnu-kbd-inline">R</kbd>
                  </div>
                  <div className="clipnu-shortcut-item">
                    <span>Cancel selection / Close modal</span>
                    <kbd className="clipnu-kbd-inline">Esc</kbd>
                  </div>
                  <div className="clipnu-shortcut-item">
                    <span>Zoom &amp; reposition frame</span>
                    <kbd className="clipnu-kbd-inline">Double-click</kbd>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Redesigned Modal for playing saved 1080×1920 composed clips */}
      {activePlayingClip && (
        <div
          ref={playbackModalRef}
          className="clipnu-saved-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Playing ${activePlayingClip.title}`}
          onClick={closeModal}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') closeModal();
          }}
          onKeyUp={(e) => e.stopPropagation()}
          title="Click backdrop to close preview"
        >
          {/* Top-Right Action Bar: Download Button Next to Cross Button */}
          <div
            className="clipnu-saved-modal-top-actions"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="clipnu-saved-modal-top-download-btn"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleDownloadClip(activePlayingClip);
              }}
              title="Download video"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Download</span>
            </button>

            <button
              type="button"
              className="clipnu-saved-modal-top-close-btn"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                closeModal();
              }}
              aria-label="Close Preview"
              title="Close preview"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          <div
            className="clipnu-saved-modal-container"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseUp={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            onKeyUp={(e) => e.stopPropagation()}
          >
            {/* Vertical 9:16 Full Filled Height Video Card */}
            <div className="clipnu-saved-modal-preview-box">
              {activePlayingClip.blobUrl && (
                <video
                  ref={modalVideoRef}
                  src={activePlayingClip.blobUrl}
                  controls
                  controlsList="nodownload"
                  disablePictureInPicture
                  autoPlay
                  loop
                  playsInline
                  preload="auto"
                  className="clipnu-saved-modal-video"
                  onClick={(e) => {
                    e.stopPropagation();
                    const v = modalVideoRef.current;
                    if (v) {
                      if (v.paused) {
                        v.play().catch(() => {});
                      } else {
                        v.pause();
                      }
                    }
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    v.currentTime = 0;
                    const p = v.play();
                    if (p !== undefined) {
                      p.catch((err) => {
                        if (err?.name === 'NotAllowedError') {
                          v.muted = true;
                          v.play().catch(() => {});
                        }
                      });
                    }
                  }}
                  onPlay={(e) => e.stopPropagation()}
                  onError={(e) => {
                    const err = e.currentTarget.error;
                    if (err && err.code !== 1 /* MEDIA_ERR_ABORTED */) {
                      reportPlaybackDiagnostic(
                        'SavedClipModalVideo:onError',
                        e.currentTarget,
                        err
                      );
                    }
                  }}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Caption Style Preview Modal (Milestone 3) */}
      {!EXPERIMENTAL_CAPTION_STYLING_PAUSED && styleModalTarget && (styleModalTarget === 'edit' ? editAiCaptions : reviewAiCaptions) && (
        <CaptionStyleModal
          isOpen={Boolean(styleModalTarget)}
          videoUrl={styleModalTarget === 'edit' ? editBlobUrl : recordedBlobUrl}
          aiCaptions={(styleModalTarget === 'edit' ? editAiCaptions : reviewAiCaptions)!}
          initialStyle={styleModalInitialStyle}
          aspectRatio={styleModalTarget === 'edit' ? editAspectRatio : exportAspectRatio}
          compositionRatio={styleModalTarget === 'edit' ? editCompositionRatio : compositionRatio}
          splitPercent={styleModalTarget === 'edit' ? editSplitPercent : splitPercent}
          swapOrder={styleModalTarget === 'edit' ? editSwapOrder : swapOrder}
          frame1={styleModalTarget === 'edit' ? editFrame1 : frame1}
          frame2={styleModalTarget === 'edit' ? editFrame2 : frame2}
          isDirectElement={styleModalTarget === 'edit' ? (editingClip?.isDirectElement ?? true) : isDirectCaptureRef.current}
          initialDuration={styleModalTarget === 'edit' ? (editingClip?.duration || 0) : (captureDiagnostics.blobDuration || recordingElapsed)}
          trimStart={styleModalTarget === 'edit' ? editTrimStart : reviewTrimStart}
          trimEnd={styleModalTarget === 'edit' ? editTrimEnd : reviewTrimEnd}
          onApply={handleApplyCaptionStyle}
          onCancel={() => setStyleModalTarget(null)}
        />
      )}

      {/* Download Options & Remaster Modal Dialog */}
      {downloadTargetClip && (
        <div
          ref={downloadModalRef}
          className="clipnu-download-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Download and Remaster options"
          onClick={() => {
            if (!isRemastering) setDownloadTargetClip(null);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape' && !isRemastering) {
              setDownloadTargetClip(null);
            }
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
        >
          <div
            className="clipnu-download-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            {isRemastering ? (
              <div className="clipnu-remaster-box">
                <div className="clipnu-remaster-spinner-text">
                  Exporting {remasterResolution === '2k' ? '2K QHD' : '1080p HD'}... {remasterProgress}%
                </div>
                <div className="clipnu-remaster-progress-track">
                  <div
                    className="clipnu-remaster-progress-fill"
                    style={{ width: `${remasterProgress}%` }}
                  />
                </div>
                <div className="clipnu-remaster-subtext">
                  Enhancing clarity and preparing your clip for download.
                </div>
              </div>
            ) : (
              <>
                <div className="clipnu-download-header">
                  <div>
                    <h3 className="clipnu-download-title">Download</h3>
                    <p className="clipnu-download-subtitle">Choose export quality and clarity</p>
                  </div>
                  <button
                    type="button"
                    className="clipnu-download-close-btn"
                    onClick={() => setDownloadTargetClip(null)}
                    aria-label="Close download modal"
                    title="Close"
                  >
                    ✕
                  </button>
                </div>

                {renderFallbackPrompt && renderFallbackPrompt.target === 'remaster' && (
                  <div className="clipnu-m2-fallback-alert" role="alert" style={{ marginBottom: '10px' }}>
                    <p className="clipnu-m2-fallback-msg">{renderFallbackPrompt.message}</p>
                    <div className="clipnu-m2-fallback-actions">
                      <button
                        type="button"
                        className="clipnu-m1-small-btn primary"
                        disabled={isExportPreparing || isRemastering}
                        onClick={() => {
                          setRenderFallbackPrompt(null);
                          handleRemasterDownload('1080p');
                        }}
                      >
                        {isExportPreparing ? 'Preparing export…' : 'Export as 1080p instead'}
                      </button>
                      <button
                        type="button"
                        className="clipnu-m1-small-btn"
                        onClick={() => setRenderFallbackPrompt(null)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                <div className="clipnu-download-form">
                  <label className="clipnu-download-field">
                    <span className="clipnu-download-field-label">Resolution &amp; Mode</span>
                    <select
                      className="clipnu-download-select"
                      value={downloadChoice}
                      onChange={(e) => {
                        const next = e.target.value as 'quick_1080p' | 'enhanced_1080p' | 'enhanced_2k';
                        if (next === 'enhanced_2k' && !capabilities.allowedResolutions.includes('2k')) {
                          setDownloadTargetClip(null);
                          openProUpgradePrompt('2K Export');
                          return;
                        }
                        setDownloadChoice(next);
                      }}
                    >
                      <option value="enhanced_1080p">1080p HD — Enhanced Export</option>
                      <option value="quick_1080p">1080p HD — Quick Export</option>
                      <option value="enhanced_2k">
                        {capabilities.allowedResolutions.includes('2k')
                          ? '2K QHD — Enhanced Export'
                          : '2K QHD — Enhanced Export (Pro)'}
                      </option>
                    </select>
                  </label>

                  {downloadChoice !== 'quick_1080p' && (
                    <label className="clipnu-download-field">
                      <span className="clipnu-download-field-label">Clarity</span>
                      <select
                        className="clipnu-download-select"
                        value={capabilities.canUseAdvancedDeblur ? deblurPreset : 'balanced'}
                        onChange={(e) => {
                          const next = e.target.value as 'balanced' | 'maximum';
                          if (next === 'maximum' && !capabilities.canUseAdvancedDeblur) {
                            setDownloadTargetClip(null);
                            openProUpgradePrompt('Maximum Clarity');
                            return;
                          }
                          setDeblurPreset(next);
                        }}
                      >
                        <option value="balanced">Balanced</option>
                        <option value="maximum">
                          {capabilities.canUseAdvancedDeblur ? 'Maximum Clarity' : 'Maximum Clarity (Pro)'}
                        </option>
                      </select>
                    </label>
                  )}

                  <div className="clipnu-download-field-row">
                    <label className="clipnu-download-field">
                      <span className="clipnu-download-field-label">Frame Rate</span>
                      <select
                        className="clipnu-download-select"
                        value={capabilities.allowedFps.includes(exportFps) ? exportFps : 30}
                        onChange={(e) => {
                          const next = Number(e.target.value) as ExportFps;
                          if (!capabilities.allowedFps.includes(next)) {
                            setDownloadTargetClip(null);
                            openProUpgradePrompt('60 FPS Export');
                            return;
                          }
                          setExportFps(next);
                        }}
                      >
                        <option value={30}>30 FPS</option>
                        <option value={60}>
                          {capabilities.allowedFps.includes(60) ? '60 FPS' : '60 FPS (Pro)'}
                        </option>
                      </select>
                    </label>

                    <label className="clipnu-download-field">
                      <span className="clipnu-download-field-label">Quality</span>
                      <select
                        className="clipnu-download-select"
                        value={capabilities.allowedQualityPresets.includes(exportQuality) ? exportQuality : 'standard'}
                        onChange={(e) => {
                          const next = e.target.value as ExportQualityPreset;
                          if (!capabilities.allowedQualityPresets.includes(next)) {
                            setDownloadTargetClip(null);
                            openProUpgradePrompt('Studio Quality Export');
                            return;
                          }
                          setExportQuality(next);
                        }}
                      >
                        <option value="standard">Standard</option>
                        <option value="high">
                          {capabilities.allowedQualityPresets.includes('high') ? 'High' : 'High (Pro)'}
                        </option>
                        <option value="studio">
                          {capabilities.allowedQualityPresets.includes('studio') ? 'Studio' : 'Studio (Pro)'}
                        </option>
                      </select>
                    </label>
                  </div>
                </div>

                <div className="clipnu-download-footer">
                  <button
                    type="button"
                    className="clipnu-save-clip-btn full-width"
                    disabled={isExportPreparing || isRemastering}
                    aria-busy={isExportPreparing || isRemastering}
                    onClick={() => {
                      if (isExportPreparing || isRemastering) return;
                      if (downloadChoice === 'quick_1080p') {
                        handleQuickDownload();
                      } else if (downloadChoice === 'enhanced_2k') {
                        handleRemasterDownload('2k');
                      } else {
                        handleRemasterDownload('1080p');
                      }
                    }}
                  >
                    {isExportPreparing ? 'Preparing export…' : 'Export'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default OverlayApp;
