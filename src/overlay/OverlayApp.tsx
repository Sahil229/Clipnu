import React, { useState, useEffect, useCallback, useRef } from 'react';
import { youtubeDetector } from '../content/detector';
import {
  YouTubeVideoState,
  CompositionRatio,
  SavedClip,
  CaptureDiagnostics,
  FrameRegionSelection,
  RenderCompositionOptions,
  RenderDiagnostics,
} from '../shared/types';
import {
  getAllSavedClips,
  saveClipRecord,
  deleteSavedClipRecord,
  generateThumbnailFromVideoBlob,
  SavedClipRecord,
} from '../shared/clipStorage';
import { formatTimestamp } from '../shared/utils';
import { getActiveVideoElement, getVideoContentBounds } from '../content/videoBounds';
import VideoTimestamp from './VideoTimestamp';
import PhonePreview from './PhonePreview';
import SavedClipsView from './SavedClipsView';
import VideoSelectionOverlay from './VideoSelectionOverlay';
import { safePlayVideo, reportPlaybackDiagnostic } from '../shared/playbackDiagnostics';
import {
  renderVerticalCompositionInContent,
  startLiveElementRecording,
  LiveRecordingSession,
  CompositionResult,
} from './composer';
import { remasterVideo } from './remaster';
import {
  startDirectVideoRecording,
  DirectRecordingSession,
} from '../content/directCapture';
import { ClipkiIcon, ClipkiWordmark } from './ClipkiLogo';

type WorkflowState = 'ready' | 'recording' | 'review';
type ThemePreference = 'dark' | 'light' | 'system';
type DefaultDownloadMode = 'ask' | 'quick' | 'remaster';

interface ClipkiSettings {
  theme: ThemePreference;
  defaultDownloadMode: DefaultDownloadMode;
  defaultSplitRatio: CompositionRatio;
  defaultCaptionColor: 'white' | 'black';
  enableRShortcut: boolean;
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
    youtubeDetector.getState()
  );

  // Workflow state management: 'ready' | 'recording' | 'review'
  const [workflowState, setWorkflowState] = useState<WorkflowState>('ready');
  const [recordingElapsed, setRecordingElapsed] = useState(0);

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
  const [reviewTrimStart, setReviewTrimStart] = useState(0);
  const [reviewTrimEnd, setReviewTrimEnd] = useState(0);
  const [reviewTitle, setReviewTitle] = useState('');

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
  const [composedBlobUrl, setComposedBlobUrl] = useState<string | null>(null);
  const composedBlobUrlRef = useRef<string | null>(null);
  const [savedClipId, setSavedClipId] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [activePlayingClip, setActivePlayingClip] = useState<SavedClip | null>(null);
  const [downloadTargetClip, setDownloadTargetClip] = useState<SavedClip | null>(null);
  const [confirmRefresh, setConfirmRefresh] = useState(false);
  const [showSaveToast, setShowSaveToast] = useState(false);
  const [saveToastText, setSaveToastText] = useState('Clip saved to Library');
  const saveToastTimerRef = useRef<number | null>(null);
  const [hasSeenOnboarding, setHasSeenOnboarding] = useState<boolean>(true);
  const [settings, setSettings] = useState<ClipkiSettings>(DEFAULT_SETTINGS);
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches;
    } catch {
      return false;
    }
  });
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  // Load onboarding flag & settings from chrome.storage.local (with localStorage fallback)
  useEffect(() => {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.get(['clipki_onboarded', 'clipki_settings'], (res) => {
          if (chrome.runtime.lastError) return;
          setHasSeenOnboarding(Boolean(res?.clipki_onboarded));
          if (res?.clipki_settings && typeof res.clipki_settings === 'object') {
            setSettings({ ...DEFAULT_SETTINGS, ...res.clipki_settings });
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
        }
        localStorage.setItem('clipki_settings', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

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
  const [remasterResolution, setRemasterResolution] = useState<'1080p'>('1080p');
  const [deblurPreset, setDeblurPreset] = useState<'balanced' | 'maximum'>('balanced');
  const modalVideoRef = useRef<HTMLVideoElement>(null);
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

  // Load persistent saved clips from IndexedDB on startup & pre-warm offscreen recording document
  useEffect(() => {
    let isMounted = true;

    // Pre-warm offscreen document in background so recording starts instantaneously without process spin-up lag
    try {
      chrome.runtime.sendMessage({ type: 'PREWARM_OFFSCREEN' });
    } catch {}

    getAllSavedClips().then((records) => {
      if (!isMounted) return;
      const loaded: SavedClip[] = records.map((rec) => {
        const playBlob = rec.previewBlob || rec.videoBlob;
        const blobUrl = playBlob ? URL.createObjectURL(playBlob) : '';
        return {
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
          blobUrl,
          previewBlob: rec.previewBlob,
          videoBlob: rec.videoBlob,
          rawBlob: rec.rawBlob,
          frame1: rec.frame1 ?? null,
          frame2: rec.frame2 ?? null,
          blobSize: rec.blobSize,
          mimeType: rec.mimeType,
          isDirectElement: rec.isDirectElement,
        };
      });
      setSavedClips(loaded);
    });

    return () => {
      isMounted = false;
    };
  }, []);

  // Option 2: Pre-arm tab capture stream silently once frames are ready
  useEffect(() => {
    if (isOpen && workflowState === 'ready' && (frame1 || frame2)) {
      chrome.runtime.sendMessage({ type: 'PREPARE_TAB_CAPTURE' }, () => {
        if (chrome.runtime.lastError) {
          // ignore
        }
      });
    } else if (!isOpen) {
      chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }, () => {
        if (chrome.runtime.lastError) {
          // ignore
        }
      });
    }
  }, [isOpen, workflowState, frame1, frame2]);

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

  // Listen for real-time RENDER_PROGRESS_UPDATE from Offscreen Document via background
  useEffect(() => {
    const handleExtensionMessage = (msg: any) => {
      if (msg && msg.type === 'RENDER_PROGRESS_UPDATE') {
        const prog = typeof msg.payload?.progress === 'number' ? msg.payload.progress : 0;
        setRenderProgress(prog);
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
      if (!next) {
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
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }, () => {
      if (chrome.runtime.lastError) {}
    });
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
    const unsubscribe = youtubeDetector.subscribeState((newState) => {
      setVideoState(newState);
    });
    return unsubscribe;
  }, []);

  // Shared state-transition functions
  const startRecording = useCallback(async () => {
    if (workflowStateRef.current === 'ready') {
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

      const ytVid = getActiveVideoElement();
      if (!ytVid) {
        console.warn('Clipnu: No active YouTube video element found');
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

      // Ensure YouTube player is streaming in >= 1080p (skip forcing a quality switch if already HD/4K to avoid buffering)
      try {
        const moviePlayer = document.getElementById('movie_player') as any;
        if (moviePlayer) {
          const currentQuality: string =
            typeof moviePlayer.getPlaybackQuality === 'function' ? moviePlayer.getPlaybackQuality() : '';
          const alreadyHighRes = ['hd1080', 'hd1440', 'hd2160', 'highres'].includes(currentQuality);

          if (!alreadyHighRes) {
            let targetQuality = 'hd1080';
            if (typeof moviePlayer.getAvailableQualityLevels === 'function') {
              const available: string[] = moviePlayer.getAvailableQualityLevels() || [];
              // Prioritize highest crisp resolution: 4K (hd2160/highres) -> 1440p (hd1440) -> 1080p (hd1080)
              if (available.includes('hd2160') || available.includes('highres')) {
                targetQuality = available.includes('hd2160') ? 'hd2160' : 'highres';
              } else if (available.includes('hd1440')) {
                targetQuality = 'hd1440';
              } else if (available.includes('hd1080')) {
                targetQuality = 'hd1080';
              } else if (available.length > 0) {
                targetQuality = available[0];
              }
            }
            if (typeof moviePlayer.setPlaybackQualityRange === 'function') {
              moviePlayer.setPlaybackQualityRange(targetQuality, targetQuality);
            } else if (typeof moviePlayer.setPlaybackQuality === 'function') {
              moviePlayer.setPlaybackQuality(targetQuality);
            }
          }
          if (ytVid.paused && typeof moviePlayer.playVideo === 'function') {
            moviePlayer.playVideo();
          } else if (ytVid.paused) {
            ytVid.play().catch(() => {});
          }
        } else if (ytVid.paused) {
          ytVid.play().catch(() => {});
        }
      } catch {
        if (ytVid.paused) ytVid.play().catch(() => {});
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
  }, [setBlobUrl, setComposedUrl]);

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

      // 1. Primary: Stop Direct Video Element Recording if active
      if (directSessionRef.current) {
        try {
          const session = directSessionRef.current;
          directSessionRef.current = null;
          const rawBlob = await session.stop();

          setWorkflowState('review');
          lastComposedResultRef.current = null;

          if (rawBlob && rawBlob.size > 0) {
            rawRecordedBlobRef.current = rawBlob;
            const previewUrl = URL.createObjectURL(rawBlob);
            setBlobUrl(previewUrl);
          }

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

  const triggerToast = useCallback((message: string) => {
    if (saveToastTimerRef.current) window.clearTimeout(saveToastTimerRef.current);
    setSaveToastText(message);
    setShowSaveToast(true);
    saveToastTimerRef.current = window.setTimeout(() => setShowSaveToast(false), 2800);
  }, []);

  const closeEditClip = useCallback(() => {
    if (editBlobUrlRef.current) {
      URL.revokeObjectURL(editBlobUrlRef.current);
      editBlobUrlRef.current = null;
    }
    setEditBlobUrl(null);
    setEditingClip(null);
    setIsSavingEdit(false);
    setEditRenderProgress(0);
    setEditRenderError(null);
  }, []);

  const handleStartEditClip = useCallback((clip: SavedClip) => {
    if (!clip.rawBlob) return;
    if (editBlobUrlRef.current) {
      URL.revokeObjectURL(editBlobUrlRef.current);
      editBlobUrlRef.current = null;
    }
    const rawUrl = URL.createObjectURL(clip.rawBlob);
    editBlobUrlRef.current = rawUrl;
    setEditBlobUrl(rawUrl);
    setEditingClip(clip);
    setEditTitle(clip.title || 'Untitled Clip');
    setEditSplitPercent(typeof clip.splitPercent === 'number' ? clip.splitPercent : 50);
    setEditCompositionRatio(clip.compositionRatio || '50/50');
    setEditSwapOrder(Boolean(clip.swapOrder));
    setEditCaptionText(clip.captionText || '');
    setEditCaptionColor(clip.captionColor || 'white');
    setEditCaptionY(typeof clip.captionY === 'number' ? clip.captionY : 72);
    setEditFrame1(clip.frame1 ?? null);
    setEditFrame2(clip.frame2 ?? null);
    setEditRawDuration(clip.duration || 0);
    setEditTrimStart(typeof clip.trimStart === 'number' ? clip.trimStart : 0);
    setEditTrimEnd(typeof clip.trimEnd === 'number' && clip.trimEnd > 0 ? clip.trimEnd : clip.duration || 0);
    setIsSavingEdit(false);
    setEditRenderProgress(0);
    setEditRenderError(null);
  }, []);

  const handleSaveEditedClip = useCallback(async () => {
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

    const renderOptions: RenderCompositionOptions = {
      ratio: editCompositionRatio,
      splitPercent: editSplitPercent,
      swapOrder: editSwapOrder,
      frame1: effectiveFrame1,
      frame2: hasAnyFrame ? editFrame2 : null,
      captionText: editCaptionText.trim() ? editCaptionText.trim() : undefined,
      captionColor: editCaptionColor,
      captionY: editCaptionY,
      durationSeconds: editingClip.duration || 5,
      trimStart: editTrimStart,
      trimEnd: editTrimEnd > editTrimStart + 0.2 ? editTrimEnd : undefined,
      isDirectElement: editingClip.isDirectElement ?? true,
    };

    try {
      const compResult = await renderVerticalCompositionInContent(
        editingClip.rawBlob,
        renderOptions,
        (prog) => setEditRenderProgress(prog)
      );

      if (!compResult || !compResult.highResBlob || compResult.highResBlob.size === 0) {
        setIsSavingEdit(false);
        setEditRenderError('Failed to render updated clip');
        return;
      }

      const newPreviewUrl = URL.createObjectURL(compResult.previewBlob);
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
      };

      try {
        await saveClipRecord(updatedRecord);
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
        trimStart: updatedRecord.trimStart,
        trimEnd: updatedRecord.trimEnd,
        blobUrl: newPreviewUrl,
        previewBlob: compResult.previewBlob,
        videoBlob: compResult.highResBlob,
        rawBlob: editingClip.rawBlob,
        frame1: editFrame1,
        frame2: editFrame2,
        blobSize: updatedRecord.blobSize,
        mimeType: updatedRecord.mimeType,
        isDirectElement: updatedRecord.isDirectElement,
      };

      setSavedClips((prev) =>
        prev.map((c) => {
          if (c.id === updatedClip.id) {
            if (c.blobUrl && c.blobUrl !== newPreviewUrl) {
              try { URL.revokeObjectURL(c.blobUrl); } catch {}
            }
            return updatedClip;
          }
          return c;
        })
      );

      closeEditClip();
      triggerToast('Clip updated in Library');
    } catch (err: any) {
      setIsSavingEdit(false);
      setEditRenderError(err?.message || 'Failed to update clip');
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
    editTrimStart,
    editTrimEnd,
    closeEditClip,
    triggerToast,
  ]);

  const saveClip = useCallback(async () => {
    if (workflowStateRef.current === 'review') {
      if (isRendering) return;

      setIsRendering(true);
      setRenderProgress(5);
      setRenderError(null);

      // Honor single-frame mode: only invent default full-screen frame if neither frame was drawn
      const hasAnyFrame = Boolean(frame1 || frame2);
      const effectiveFrame1: FrameRegionSelection | null = hasAnyFrame
        ? frame1
        : {
            id: 'frame1',
            normalized: { x: 0, y: 0, width: 1, height: 1 },
            contentBounds: { left: 0, top: 0, width: 1920, height: 1080, videoWidth: 1920, videoHeight: 1080 },
            viewport: { width: window.innerWidth, height: window.innerHeight },
            timestamp: Date.now(),
            isComplete: true,
          };

      const renderOptions: RenderCompositionOptions = {
        ratio: compositionRatio,
        splitPercent,
        swapOrder,
        frame1: effectiveFrame1,
        frame2: hasAnyFrame ? frame2 : null,
        captionText: captionText.trim() ? captionText.trim() : undefined,
        captionColor,
        captionY,
        durationSeconds: captureDiagnostics.blobDuration || recordingElapsed || 5,
        trimStart: reviewTrimStart,
        trimEnd: reviewTrimEnd > reviewTrimStart + 0.2 ? reviewTrimEnd : undefined,
        isDirectElement: isDirectCaptureRef.current,
      };

      try {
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
            setRenderError('No recorded video available in memory to compose');
            return;
          }

          compResult = await renderVerticalCompositionInContent(
            sourceBlob,
            renderOptions,
            (prog) => setRenderProgress(prog)
          );
          lastComposedResultRef.current = compResult;
        }

        if (!compResult || !compResult.highResBlob || compResult.highResBlob.size === 0) {
          setIsRendering(false);
          setRenderError('No recorded video available in memory to compose');
          return;
        }

        setIsRendering(false);

        // Preview URL for the Library clip
        const previewUrl = URL.createObjectURL(compResult.previewBlob);

        const newClipId = Date.now().toString();
        const newClipRecord: SavedClipRecord = {
          id: newClipId,
          title: reviewTitle.trim() || videoState.title || 'Untitled Clip',
          duration: compResult.duration || recordingElapsed,
          thumbnailUrl: compResult.thumbnailDataUrl,
          savedAt: Date.now(),
          compositionRatio,
          splitPercent,
          swapOrder,
          captionText: captionText.trim() ? captionText.trim() : undefined,
          captionColor,
          captionY,
          trimStart: reviewTrimStart,
          trimEnd: reviewTrimEnd > reviewTrimStart + 0.2 ? reviewTrimEnd : undefined,
          videoBlob: compResult.highResBlob, // 1080×1920 High Resolution master clip for download
          previewBlob: compResult.previewBlob, // 540×960 Optimized preview clip for smooth modal preview
          rawBlob: sourceBlob || undefined,
          frame1,
          frame2,
          mimeType: compResult.highResBlob.type || 'video/mp4',
          blobSize: compResult.highResBlob.size,
          isDirectElement: isDirectCaptureRef.current,
        };

        // Persist in IndexedDB (enforcing max 10 clips limit)
        try {
          await saveClipRecord(newClipRecord);
        } catch (storageErr) {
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
          trimStart: newClipRecord.trimStart,
          trimEnd: newClipRecord.trimEnd,
          blobUrl: previewUrl,
          previewBlob: compResult.previewBlob,
          videoBlob: compResult.highResBlob,
          rawBlob: sourceBlob || undefined,
          frame1,
          frame2,
          blobSize: newClipRecord.blobSize,
          mimeType: newClipRecord.mimeType,
          isDirectElement: isDirectCaptureRef.current,
        };

        setSavedClips((prev) => [newClip, ...prev].slice(0, 10));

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
        setReviewRawDuration(0);
        setReviewTrimStart(0);
        setReviewTrimEnd(0);

        triggerToast('Clip saved to Library');
      } catch (err: any) {
        setIsRendering(false);
        setRenderError(err?.message || 'Failed to render composition');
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
  ]);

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
  }, []);

  const handleClearAllClips = useCallback(async () => {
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
    triggerToast('Library cleared');
  }, [savedClips, triggerToast]);

  const handlePlayClip = useCallback(async (clip: SavedClip) => {
    let previewBlob: Blob | undefined = clip.previewBlob;
    let highResBlob: Blob | undefined = clip.videoBlob;

    if (!previewBlob && !highResBlob) {
      try {
        const records = await getAllSavedClips();
        const found = records.find((r) => r.id === clip.id);
        if (found) {
          previewBlob = found.previewBlob;
          highResBlob = found.videoBlob;
        }
      } catch (e) {
        console.warn('Clipnu: Failed to retrieve blob from IndexedDB:', e);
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
      previewBlob,
      videoBlob: highResBlob,
    });
  }, []);

  const getClipBlob = useCallback(async (clip: SavedClip): Promise<Blob | null> => {
    if (clip.videoBlob && clip.videoBlob.size > 0) return clip.videoBlob;
    if (clip.previewBlob && clip.previewBlob.size > 0) return clip.previewBlob;
    try {
      const records = await getAllSavedClips();
      const found = records.find((r) => r.id === clip.id);
      return found?.videoBlob || found?.previewBlob || null;
    } catch {
      return null;
    }
  }, []);

  const executeDownload = useCallback(async (clip: SavedClip, blob: Blob, tag = '') => {
    const sanitizedTitle = (clip.title || 'clipnu-clip')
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

    try {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          chrome.runtime.sendMessage({
            type: 'DOWNLOAD_CLIP',
            payload: { url: reader.result, filename },
          });
        }
      };
      reader.readAsDataURL(downloadBlob);
    } catch (readErr) {
      console.warn('Clipnu: FileReader error for download:', readErr);
    }

    const dlUrl = URL.createObjectURL(downloadBlob);
    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    const evt = new MouseEvent('click', {
      view: window,
      bubbles: false,
      cancelable: true,
    });
    a.dispatchEvent(evt);
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(dlUrl);
    }, 2000);
  }, []);

  const handleDownloadClip = useCallback(async (clip: SavedClip) => {
    if (settings.defaultDownloadMode === 'quick') {
      const blob = await getClipBlob(clip);
      if (blob) {
        executeDownload(clip, blob, '');
      }
      return;
    }
    if (settings.defaultDownloadMode === 'remaster') {
      setDownloadTargetClip(clip);
      setIsRemastering(true);
      setRemasterProgress(5);
      const blob = await getClipBlob(clip);
      if (!blob) {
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
        executeDownload(clip, enhancedBlob, '1080p-remastered');
      } catch {
        executeDownload(clip, blob, '');
      } finally {
        setIsRemastering(false);
        setDownloadTargetClip(null);
      }
      return;
    }
    setDownloadTargetClip(clip);
    setIsRemastering(false);
    setRemasterProgress(0);
  }, [settings.defaultDownloadMode, getClipBlob, executeDownload, deblurPreset]);

  const handleQuickDownload = useCallback(async () => {
    if (!downloadTargetClip) return;
    const clip = downloadTargetClip;
    setDownloadTargetClip(null);
    const blob = await getClipBlob(clip);
    if (blob) {
      executeDownload(clip, blob, '');
    }
  }, [downloadTargetClip, getClipBlob, executeDownload]);

  const handleRemasterDownload = useCallback(async (res: '1080p' = '1080p') => {
    if (!downloadTargetClip || isRemastering) return;
    const clip = downloadTargetClip;
    const blob = await getClipBlob(clip);
    if (!blob) {
      setDownloadTargetClip(null);
      return;
    }

    setRemasterResolution(res);
    setIsRemastering(true);
    setRemasterProgress(5);

    const sharpness = deblurPreset === 'maximum' ? 1.45 : 1.05;

    try {
      const enhancedBlob = await remasterVideo(
        blob,
        (prog) => setRemasterProgress(prog),
        { resolution: res, sharpness }
      );
      executeDownload(clip, enhancedBlob, '1080p-remastered');
    } catch (err) {
      console.warn('Clipnu: Remaster error, downloading original:', err);
      executeDownload(clip, blob, '');
    } finally {
      setIsRemastering(false);
      setDownloadTargetClip(null);
    }
  }, [downloadTargetClip, isRemastering, deblurPreset, getClipBlob, executeDownload]);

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

  // Elapsed recording timer effect (ticks only while video is actively playing, not buffering/paused)
  useEffect(() => {
    if (workflowState !== 'recording') {
      return;
    }

    const interval = window.setInterval(() => {
      const ytVid = getActiveVideoElement();
      if (ytVid && !ytVid.paused && ytVid.readyState >= 3) {
        setRecordingElapsed((prev) => prev + 1);
      }
    }, 1000);

    return () => {
      clearInterval(interval);
    };
  }, [workflowState]);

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

  const isConnected = videoState.isYouTube && videoState.isVideoPage;
  const connectionLabel = isConnected
    ? 'YouTube Connected'
    : videoState.isYouTube
    ? 'No Video Detected'
    : 'YouTube Not Connected';

  return (
    <>
      {/* 0. Video Region Selection Layer over YouTube video - Visible ONLY in Ready mode */}
      {isOpen && !isFullscreen && workflowState === 'ready' && (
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
            <span className="clipnu-version-badge">v1.0</span>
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
            aria-selected={activeTab === 'clipping'}
            className={`clipnu-tab-btn ${activeTab === 'clipping' ? 'active' : ''}`}
            onClick={() => setActiveTab('clipping')}
          >
          Studio
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'saved'}
            className={`clipnu-tab-btn ${activeTab === 'saved' ? 'active' : ''}`}
            onClick={() => setActiveTab('saved')}
          >
            Library{savedClips.length > 0 ? ` (${savedClips.length})` : ''}
          </button>
          <button
            type="button"
            role="tab"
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
        <div className="clipnu-content-body">
          {activeTab === 'settings' ? (
            /* SETTINGS TAB */
            <section className="clipnu-settings-view" aria-label="Clipki Settings">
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
                        { id: 'quick', label: 'Quick 1080p' },
                        { id: 'remaster', label: 'Remaster' },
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

                  <div className="clipnu-settings-row">
                    <span className="clipnu-settings-label">Default Caption Style</span>
                    <div className="clipnu-m3-segmented" style={{ width: '146px' }}>
                      <button
                        type="button"
                        className={`clipnu-m3-segment-btn ${settings.defaultCaptionColor === 'white' ? 'selected' : ''}`}
                        onClick={() => updateSettings({ defaultCaptionColor: 'white' })}
                      >
                        <span className="clipnu-color-swatch white" />
                        <span>Light</span>
                      </button>
                      <button
                        type="button"
                        className={`clipnu-m3-segment-btn ${settings.defaultCaptionColor === 'black' ? 'selected' : ''}`}
                        onClick={() => updateSettings({ defaultCaptionColor: 'black' })}
                      >
                        <span className="clipnu-color-swatch black" />
                        <span>Dark</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. Controls & Shortcuts */}
              <div className="clipnu-settings-section">
                <h3 className="clipnu-settings-heading">Controls & Shortcuts</h3>
                <div className="clipnu-settings-card">
                  <div className="clipnu-settings-row">
                    <div className="clipnu-settings-label-col">
                      <span className="clipnu-settings-label">Quick Record Key (R)</span>
                      <span className="clipnu-settings-sub">Press R to start or stop recording</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.enableRShortcut}
                      className={`clipnu-switch ${settings.enableRShortcut ? 'on' : ''}`}
                      onClick={() => updateSettings({ enableRShortcut: !settings.enableRShortcut })}
                      aria-label="Toggle R keyboard shortcut"
                    >
                      <span className="clipnu-switch-thumb" />
                    </button>
                  </div>

                  <div className="clipnu-settings-divider" />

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
                      <span>Zoom & pan frame</span>
                      <kbd className="clipnu-kbd-inline">Double-click</kbd>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4. Storage & Guide */}
              <div className="clipnu-settings-section">
                <h3 className="clipnu-settings-heading">Storage & Help</h3>
                <div className="clipnu-settings-card">
                  <div className="clipnu-settings-row">
                    <div className="clipnu-settings-label-col">
                      <span className="clipnu-settings-label">Local Library</span>
                      <span className="clipnu-settings-sub">{savedClips.length} / 10 clips stored locally</span>
                    </div>
                    {confirmClearAll ? (
                      <div className="clipnu-discard-confirm-group">
                        <button
                          type="button"
                          className="clipnu-settings-danger-btn"
                          onClick={handleClearAllClips}
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          className="clipnu-settings-secondary-btn"
                          onClick={() => setConfirmClearAll(false)}
                        >
                          Cancel
                        </button>
                      </div>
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
                          }
                          localStorage.setItem('clipki_onboarded', 'false');
                        } catch {}
                        setActiveTab('clipping');
                      }}
                    >
                      Show Guide
                    </button>
                  </div>
                </div>
              </div>

              {/* 5. About & Disabled Feedback CTA */}
              <div className="clipnu-settings-footer">
                <p className="clipnu-settings-privacy-note">
                  Clipki v1.0 · 100% local browser processing — zero data collected.
                </p>

                <div className="clipnu-feedback-box">
                  <button
                    type="button"
                    className="clipnu-feedback-cta"
                    disabled
                    aria-disabled="true"
                    title="Feedback portal coming soon"
                  >
                    <span className="clipnu-feedback-icon" aria-hidden="true">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                      </svg>
                    </span>
                    <span className="clipnu-feedback-label">Give feedback</span>
                  </button>
                  <p className="clipnu-feedback-sub">
                    Share bugs, ideas, or feature requests — website link coming soon.
                  </p>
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

                {/* Interaction Tip Above Preview */}
                <div className="clipnu-preview-interaction-hint" style={{ marginBottom: '12px', marginTop: 0 }}>
                  <span className="hint-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="16" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12.01" y2="8" />
                  </svg>
                </span>
                  {editFrame1 && editFrame2 ? (
                    <span>Drag the divider to resize frames. <strong>Double-click</strong> any frame to zoom & scale.</span>
                  ) : (
                    <span><strong>Double-click</strong> the frame to zoom & scale.</span>
                  )}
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
                    onDurationLoaded={(dur) => {
                      setEditRawDuration(dur);
                      setEditTrimEnd((prev) => (prev <= 0 || prev > dur ? dur : prev));
                    }}
                    isDirectElement={editingClip.isDirectElement ?? true}
                  />
                </div>

                {/* Start / End Trim Bar */}
                {editRawDuration > 0.5 && (
                  <div className="clipnu-trim-card">
                    <div className="clipnu-trim-header">
                      <span className="clipnu-control-label" style={{ marginBottom: 0 }}>Trim Clip</span>
                      <span className="clipnu-trim-summary">
                        {editTrimStart.toFixed(1)}s – {editTrimEnd.toFixed(1)}s ({Math.max(0.2, editTrimEnd - editTrimStart).toFixed(1)}s)
                      </span>
                    </div>
                    <div className="clipnu-trim-sliders">
                      <label className="clipnu-trim-slider-row">
                        <span>Start</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, editTrimEnd - 0.5)}
                          step={0.1}
                          value={editTrimStart}
                          onChange={(e) => setEditTrimStart(parseFloat(e.target.value))}
                        />
                      </label>
                      <label className="clipnu-trim-slider-row">
                        <span>End</span>
                        <input
                          type="range"
                          min={Math.min(editRawDuration, editTrimStart + 0.5)}
                          max={editRawDuration}
                          step={0.1}
                          value={editTrimEnd}
                          onChange={(e) => setEditTrimEnd(parseFloat(e.target.value))}
                        />
                      </label>
                    </div>
                  </div>
                )}

                {/* Editable Clip Title */}
                <div className="clipnu-title-field">
                  <label className="clipnu-control-label" htmlFor="clipki-edit-title">Clip Title</label>
                  <input
                    id="clipki-edit-title"
                    type="text"
                    className="clipnu-title-input"
                    value={editTitle}
                    placeholder="Untitled Clip"
                    onChange={(e) => setEditTitle(e.target.value)}
                    onKeyDown={(e) => e.stopPropagation()}
                    onKeyUp={(e) => e.stopPropagation()}
                  />
                </div>

                {/* Editable Clip Title */}
              <div className="clipnu-title-field">
                <label className="clipnu-control-label" htmlFor="clipki-review-title">Clip Title</label>
                <input
                  id="clipki-review-title"
                  type="text"
                  className="clipnu-title-input"
                  value={reviewTitle}
                  placeholder="Untitled Clip"
                  onChange={(e) => setReviewTitle(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  onKeyUp={(e) => e.stopPropagation()}
                />
              </div>

              {/* Caption Input & Color Selector Row */}
                <div className="clipnu-review-caption-row">
                  <div className="clipnu-caption-col">
                    <label className="clipnu-control-label">Edit Caption (optional)</label>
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
                      Drag caption on preview to make adjustment
                    </span>
                  </div>

                <div className="clipnu-color-col">
                  <label className="clipnu-control-label">Caption style</label>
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

                <div className="clipnu-review-bottom-actions">
                  <button
                    type="button"
                    className="clipnu-review-refresh-btn"
                    onClick={closeEditClip}
                    disabled={isSavingEdit}
                  >
                    <span>Cancel</span>
                  </button>

                  {isSavingEdit ? (
                    <div className="clipnu-rendering-status-row">
                      <span className="clipnu-btn-spinner" />
                      <span>Updating 1080×1920... {editRenderProgress}%</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="clipnu-save-clip-btn"
                      onClick={handleSaveEditedClip}
                      disabled={isSavingEdit}
                    >
                      Save Changes
                    </button>
                  )}
                </div>
              </section>
            ) : (
              /* STATE D: SAVED CLIPS TAB */
              <SavedClipsView
                savedClips={savedClips}
                onDeleteClip={deleteSavedClip}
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
                      className="clipnu-swap-frames-btn"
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
                  {captureDiagnostics.blobSize && captureDiagnostics.blobSize > 0 && (
                    <span className="clipnu-review-specs-tag" title="Recorded WebM video blob in memory">
                      {(captureDiagnostics.blobSize / (1024 * 1024)).toFixed(1)} MB • {captureDiagnostics.mimeType?.split(';')[0]?.replace('video/', '')}
                      {captureDiagnostics.playbackVerified ? ' ✓ Playable' : ''}
                    </span>
                  )}
                </div>
              </div>

              {/* Clean User Tip Above Preview */}
              <div className="clipnu-preview-interaction-hint" style={{ marginBottom: '12px', marginTop: 0 }}>
                <span className="hint-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="16" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12.01" y2="8" />
                  </svg>
                </span>
                {frame1 && frame2 ? (
                  <span>Drag the divider to resize frames. <strong>Double-click</strong> any frame to zoom & scale.</span>
                ) : (
                  <span><strong>Double-click</strong> the frame to zoom & scale.</span>
                )}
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
                  onDurationLoaded={(dur) => {
                    setReviewRawDuration(dur);
                    setReviewTrimEnd((prev) => (prev <= 0 || prev > dur ? dur : prev));
                  }}
                  isDirectElement={isDirectCapture}
                />
              </div>

              {/* Start / End Trim Bar */}
              {reviewRawDuration > 0.5 && (
                <div className="clipnu-trim-card">
                  <div className="clipnu-trim-header">
                    <span className="clipnu-control-label" style={{ marginBottom: 0 }}>Trim Clip</span>
                    <span className="clipnu-trim-summary">
                      {reviewTrimStart.toFixed(1)}s – {reviewTrimEnd.toFixed(1)}s ({Math.max(0.2, reviewTrimEnd - reviewTrimStart).toFixed(1)}s)
                    </span>
                  </div>
                  <div className="clipnu-trim-sliders">
                    <label className="clipnu-trim-slider-row">
                      <span>Start</span>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, reviewTrimEnd - 0.5)}
                        step={0.1}
                        value={reviewTrimStart}
                        onChange={(e) => {
                          setReviewTrimStart(parseFloat(e.target.value));
                          setComposedUrl(null);
                          setHasUnsavedChanges(true);
                        }}
                      />
                    </label>
                    <label className="clipnu-trim-slider-row">
                      <span>End</span>
                      <input
                        type="range"
                        min={Math.min(reviewRawDuration, reviewTrimStart + 0.5)}
                        max={reviewRawDuration}
                        step={0.1}
                        value={reviewTrimEnd}
                        onChange={(e) => {
                          setReviewTrimEnd(parseFloat(e.target.value));
                          setComposedUrl(null);
                          setHasUnsavedChanges(true);
                        }}
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* Editable Clip Title */}
              <div className="clipnu-title-field">
                <label className="clipnu-control-label" htmlFor="clipki-review-title">Clip Title</label>
                <input
                  id="clipki-review-title"
                  type="text"
                  className="clipnu-title-input"
                  value={reviewTitle}
                  placeholder="Untitled Clip"
                  onChange={(e) => setReviewTitle(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  onKeyUp={(e) => e.stopPropagation()}
                />
              </div>

              {/* Caption Input & Color Selector Row */}
              <div className="clipnu-review-caption-row">
                <div className="clipnu-caption-col">
                  <label className="clipnu-control-label">Add Caption (optional)</label>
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
                    Drag caption on preview to make adjustment
                  </span>
                </div>

                <div className="clipnu-color-col">
                  <label className="clipnu-control-label">Caption style</label>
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
              <div className="clipnu-review-bottom-actions">
                {confirmRefresh ? (
                  <div className="clipnu-discard-confirm-group">
                    <button
                      type="button"
                      className="clipnu-discard-confirm-btn"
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
                      }}
                    >
                      Discard?
                    </button>
                    <button
                      type="button"
                      className="clipnu-discard-cancel-btn"
                      onClick={() => setConfirmRefresh(false)}
                      aria-label="Cancel discard"
                    >
                      Keep
                    </button>
                  </div>
                ) : (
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
                    <span>Refresh</span>
                  </button>
                )}

                {isRendering ? (
                  <div className="clipnu-rendering-status-row">
                    <span className="clipnu-btn-spinner" />
                    <span>Rendering 1080×1920... {renderProgress}%</span>
                  </div>
                ) : composedBlobUrl && savedClipId && !hasUnsavedChanges ? (
                  <div className="clipnu-saved-success-pill">
                    <span className="clipnu-saved-success-icon">✓</span>
                    <span>Saved to Library</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="clipnu-save-clip-btn"
                    onClick={saveClip}
                    disabled={isRendering}
                    title="Render 1080×1920 video and save clip"
                  >
                    {hasUnsavedChanges ? 'Save Updated Clip' : 'Save Clip'}
                  </button>
                )}
              </div>
            </section>
          ) : (
            /* CLIPPING TAB (STATE A: READY or STATE B: RECORDING) */
            <>
              {/* Connection Status */}
              <section className="clipnu-row clipnu-connection-row">
                <div className="clipnu-connection-status">
                  <span
                    className={`clipnu-status-indicator ${
                      isConnected ? 'connected' : 'disconnected'
                    }`}
                  >
                    {isConnected ? (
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
                    ) : (
                      <span className="clipnu-dot" />
                    )}
                  </span>
                  <span className="clipnu-connection-text">{connectionLabel}</span>
                </div>

                {workflowState === 'recording' && (
                  <div className="clipnu-frame-selectors">
                    {frame1 && (
                      <span className="clipnu-status-frame frame1">
                        <span className="frame-dot" />
                        <span>Frame 1</span>
                      </span>
                    )}
                    {frame2 && (
                      <span className="clipnu-status-frame frame2">
                        <span className="frame-dot" />
                        <span>Frame 2</span>
                      </span>
                    )}
                  </div>
                )}
              </section>

              {/* Source Video Information Card */}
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

              {/* First-Run Onboarding Guide */}
              {workflowState === 'ready' && !hasSeenOnboarding && (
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
                          }
                          localStorage.setItem('clipki_onboarded', 'true');
                        } catch {}
                      }}
                    >
                      Got it
                    </button>
                  </div>
                  <div className="clipnu-onboarding-steps">
                    <div className="clipnu-onboarding-step">
                      <span className="clipnu-step-num">1</span>
                      <span>Click <strong>Select Frame 1 & 2</strong>, then drag on the video</span>
                    </div>
                    <div className="clipnu-onboarding-step">
                      <span className="clipnu-step-num">2</span>
                      <span>Hit <strong>Clip now</strong> (or press <kbd className="clipnu-kbd-inline">R</kbd>) to record</span>
                    </div>
                    <div className="clipnu-onboarding-step">
                      <span className="clipnu-step-num">3</span>
                      <span>Adjust split, add captions & save 9:16 Short</span>
                    </div>
                  </div>
                </section>
              )}

              {/* Prominent Frame Selection Section (Ready Mode) */}
              {workflowState === 'ready' && (
                <section className="clipnu-frame-picker-section" aria-label="Select Video Frames">
                  <div className="clipnu-frame-picker-header">
                    <span className="clipnu-frame-picker-label">Select crop frames</span>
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

              {/* STATE A: READY TO RECORD (Default state.png) */}
              {workflowState === 'ready' && (
                <section className="clipnu-state-ready-box">
                  <div className="clipnu-ready-checklist">
                    <span className={`clipnu-checklist-item ${frame1 ? 'done' : ''}`}>
                      {frame1 ? '✓' : '○'} Frame 1
                    </span>
                    <span className="clipnu-checklist-sep">·</span>
                    <span className={`clipnu-checklist-item ${frame2 ? 'done' : ''}`}>
                      {frame2 ? '✓' : '○'} Frame 2
                    </span>
                    <span className="clipnu-checklist-sep">·</span>
                    <span className={`clipnu-checklist-item ${isConnected ? 'done' : ''}`}>
                      {isConnected ? 'Ready' : 'Waiting for video'}
                    </span>
                  </div>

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
                        : 'Connect to a YouTube video first'
                    }
                  >
                    <span className="clipnu-record-dot-btn" aria-hidden="true" />
                    <span>Clip now</span>
                    <kbd className="clipnu-kbd-badge">⌨ R</kbd>
                  </button>
                </section>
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
                    title="Stop Recording (Press R)"
                  >
                    <span className="clipnu-stop-icon" aria-hidden="true" />
                    <span>Stop Recording</span>
                  </button>
                </section>
              )}
            </>
          )}
        </div>

        {/* Save Success Toast */}
        {showSaveToast && (
          <div className="clipnu-save-toast" role="status" aria-live="polite">
            <span className="clipnu-save-toast-icon">✓</span>
            <span>{saveToastText}</span>
          </div>
        )}
      </aside>

      {/* Redesigned Modal for playing saved 1080×1920 composed clips */}
      {activePlayingClip && (
        <div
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
                  onCanPlay={(e) => {
                    const v = e.currentTarget;
                    if (v.paused) {
                      v.play().catch(() => {});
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

      {/* Download Options & Remaster Modal Dialog */}
      {downloadTargetClip && (
        <div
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
                  Remastering in 1080p Full HD ({remasterProgress}%)
                </div>
                <div className="clipnu-remaster-progress-track">
                  <div
                    className="clipnu-remaster-progress-fill"
                    style={{ width: `${remasterProgress}%` }}
                  />
                </div>
                <div className="clipnu-remaster-subtext">
                  Applying 9-tap GPU de-blurring & 16 Mbps studio re-encode
                </div>
              </div>
            ) : (
              <>
                <div className="clipnu-download-header">
                  <div>
                    <h3 className="clipnu-download-title">Download & Remaster</h3>
                    <p className="clipnu-download-subtitle">Choose output enhancement and de-blur intensity</p>
                  </div>
                  <button
                    type="button"
                    className="clipnu-download-close-btn"
                    onClick={() => setDownloadTargetClip(null)}
                    title="Close"
                  >
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                    >
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>

                {/* De-Blur Strength Selector */}
                <div className="clipnu-download-deblur-row">
                  <div className="clipnu-download-deblur-label-col">
                    <span className="clipnu-download-deblur-label">De-Blur & Clarity</span>
                    <span className="clipnu-download-deblur-hint">
                      {deblurPreset === 'maximum' ? 'Maximum edge sharpening for blurry webcams' : 'Natural balanced sharpening'}
                    </span>
                  </div>
                  <div className="clipnu-download-deblur-toggle">
                    <button
                      type="button"
                      className={`clipnu-download-pill-btn ${deblurPreset === 'balanced' ? 'active' : ''}`}
                      onClick={() => setDeblurPreset('balanced')}
                    >
                      Balanced
                    </button>
                    <button
                      type="button"
                      className={`clipnu-download-pill-btn ${deblurPreset === 'maximum' ? 'active' : ''}`}
                      onClick={() => setDeblurPreset('maximum')}
                    >
                      Max De-Blur
                    </button>
                  </div>
                </div>

                <div className="clipnu-download-cards">
                  {/* Option 1: 1080p Studio Remaster */}
                  <button
                    type="button"
                    className="clipnu-download-card primary"
                    onClick={() => handleRemasterDownload('1080p')}
                  >
                    <div className="clipnu-download-icon-box" aria-hidden="true">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z" />
                      </svg>
                    </div>
                    <div className="clipnu-download-card-body">
                      <div className="clipnu-download-card-header">
                        <span className="clipnu-download-card-title">Studio Remaster (1080p Full HD)</span>
                        <span className="clipnu-download-card-badge">Best Quality</span>
                      </div>
                      <p className="clipnu-download-card-desc">
                        1080×1920 30fps Full HD + 9-tap GPU de-blurring & studio color grading @ 16 Mbps.
                      </p>
                    </div>
                  </button>

                  {/* Option 2: Quick Download */}
                  <button
                    type="button"
                    className="clipnu-download-card"
                    onClick={handleQuickDownload}
                  >
                    <div className="clipnu-download-icon-box" aria-hidden="true">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                      </svg>
                    </div>
                    <div className="clipnu-download-card-body">
                      <div className="clipnu-download-card-header">
                        <span className="clipnu-download-card-title">Quick Download (1080p)</span>
                        <span className="clipnu-download-card-badge instant">Instant</span>
                      </div>
                      <p className="clipnu-download-card-desc">
                        Instantly saves current 1080p 30fps clip directly without waiting.
                      </p>
                    </div>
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
