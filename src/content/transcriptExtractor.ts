/**
 * Clipki Moment Finder — Transcript Extraction & Media Classification (M1)
 *
 * Extracts timestamped transcript segments strictly via permitted browser-accessible
 * interfaces (YouTube DOM transcript panel and standard HTML5 TextTrack cues).
 * Never uses undocumented private APIs, timedtext scraping, or stream downloading.
 */

import { SupportedPlatform } from '../shared/types';
import { parsePlatformRoute } from './platformAdapter';

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export type MomentFinderMediaKind =
  | 'prerecorded_video'
  | 'completed_vod'
  | 'active_livestream'
  | 'unsupported'
  | 'unknown';

export interface MediaClassification {
  platform: SupportedPlatform;
  kind: MomentFinderMediaKind;
  isSupported: boolean;
  reason: string;
  videoId: string | null;
}

export type TranscriptExtractionStatus =
  | 'ok'
  | 'unsupported_livestream'
  | 'unsupported_platform'
  | 'no_transcript_available'
  | 'cancelled';

export interface TranscriptExtractionResult {
  status: TranscriptExtractionStatus;
  classification: MediaClassification;
  segments: TranscriptSegment[];
  source: 'youtube_dom' | 'text_tracks' | 'none';
  language: string | null;
  limitation?: string;
}

export interface LiveDomProbe {
  hasActiveLiveBadge?: boolean;
  duration?: number;
}

/**
 * Parses YouTube-style transcript timestamps ("05:12", "1:04:20", "0:00") into seconds.
 * Returns null for malformed or negative inputs.
 */
export function parseTranscriptTimestamp(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!/^\d+(?::\d{1,2}){1,2}$/.test(cleaned)) return null;

  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (parts.length === 2) {
    const [m, s] = parts;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [h, m, s] = parts;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

/**
 * Probes the current YouTube player DOM for active livestream indicators
 * (handles DVR livestreams that expose a finite, growing video.duration).
 */
export function probeYouTubeLiveBadge(root: ParentNode = document): boolean {
  try {
    const badge = root.querySelector(
      '.ytp-live-badge, button.ytp-live-badge, .ytp-live-badge-is-livehead'
    ) as HTMLElement | null;
    if (!badge) return false;
    if ((badge as HTMLButtonElement).disabled) return false;
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(badge) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    const text = (badge.textContent || '').trim().toLowerCase();
    const isLiveClass =
      badge.classList.contains('ytp-live-badge-is-livehead') ||
      badge.getAttribute('aria-disabled') === 'false' ||
      text === 'live' ||
      badge.closest('.ytp-live') !== null;
    return isLiveClass;
  } catch {
    return false;
  }
}

/**
 * Classifies whether the active URL + media state is a supported prerecorded video / completed VOD
 * or an unsupported active livestream / non-video page.
 */
export function classifyMediaForMomentFinder(
  urlString: string,
  probe: LiveDomProbe = {}
): MediaClassification {
  const route = parsePlatformRoute(urlString);
  const { platform, isVideoPage, videoId, routeKind } = route;

  if (platform === 'unsupported' || !isVideoPage) {
    return {
      platform,
      kind: platform === 'unsupported' ? 'unsupported' : 'unknown',
      isSupported: false,
      reason:
        platform === 'unsupported'
          ? 'Moment Finder supports YouTube prerecorded videos and Twitch/Kick completed VODs.'
          : 'Open a prerecorded video or completed VOD to use Moment Finder.',
      videoId,
    };
  }

  if (platform === 'youtube') {
    const dur = probe.duration;
    const hasInvalidDuration = typeof dur === 'number' && (!Number.isFinite(dur) || dur <= 0);
    if (probe.hasActiveLiveBadge || hasInvalidDuration) {
      return {
        platform,
        kind: 'active_livestream',
        isSupported: false,
        reason:
          'Moment Finder supports prerecorded videos and completed VODs only. Use manual clipping (R) for active livestreams.',
        videoId,
      };
    }
    return {
      platform,
      kind: 'prerecorded_video',
      isSupported: true,
      reason: 'Prerecorded YouTube video ready for Moment Finder.',
      videoId,
    };
  }

  // Twitch & Kick route-based classification (completed VODs/clips supported; live paused)
  if (routeKind === 'live') {
    return {
      platform,
      kind: 'active_livestream',
      isSupported: false,
      reason: `Moment Finder supports completed ${platform === 'twitch' ? 'Twitch' : 'Kick'} VODs only. Use manual clipping (R) for active livestreams.`,
      videoId,
    };
  }

  if (routeKind === 'vod' || routeKind === 'clip') {
    return {
      platform,
      kind: 'completed_vod',
      isSupported: true,
      reason: `Completed ${platform === 'twitch' ? 'Twitch' : 'Kick'} ${routeKind.toUpperCase()} detected.`,
      videoId,
    };
  }

  return {
    platform,
    kind: 'unknown',
    isSupported: false,
    reason: 'Unable to verify whether this media is prerecorded or live.',
    videoId,
  };
}

/**
 * Extracts normalized TranscriptSegment[] from a YouTube transcript container DOM.
 * Defensively handles multiple YouTube DOM selector variants and missing/broken timestamps.
 */
export function extractYouTubeTranscriptFromRoot(
  root: ParentNode,
  videoDurationSec?: number
): TranscriptSegment[] {
  const segmentEls = Array.from(
    root.querySelectorAll(
      'transcript-segment-view-model, ytd-transcript-segment-renderer, [data-testid="transcript-segment"], .ytd-transcript-segment-renderer'
    )
  );
  if (segmentEls.length === 0) return [];

  const rawParsed: Array<{ start: number; text: string }> = [];

  for (const el of segmentEls) {
    const tsEl = el.querySelector(
      '.ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp, yt-formatted-string.segment-timestamp, [class*="timestamp"]'
    );
    const textCandidates = Array.from(
      el.querySelectorAll(
        'span.ytAttributedStringHost, .segment-text, yt-formatted-string.segment-text, [class*="segment-text"], span[role="text"]'
      )
    );
    const textEl =
      textCandidates.find(
        (cand) =>
          cand !== tsEl &&
          !cand.classList?.contains('ytwTranscriptSegmentViewModelTimestamp') &&
          !cand.closest?.('.ytwTranscriptSegmentViewModelTimestamp')
      ) ?? null;

    const start = parseTranscriptTimestamp(tsEl?.textContent);
    const text = (textEl?.textContent || '').replace(/\s+/g, ' ').trim();
    if (start === null || !text) continue;

    rawParsed.push({ start, text });
  }

  if (rawParsed.length === 0) return [];

  // Ensure monotonic order and compute bounded [start, end] per segment
  rawParsed.sort((a, b) => a.start - b.start);
  const maxDur =
    typeof videoDurationSec === 'number' && Number.isFinite(videoDurationSec) && videoDurationSec > 0
      ? videoDurationSec
      : null;

  const segments: TranscriptSegment[] = [];
  for (let i = 0; i < rawParsed.length; i++) {
    const cur = rawParsed[i];
    const next = rawParsed[i + 1];
    let end = next ? Math.max(cur.start + 0.5, next.start) : cur.start + 4.0;
    if (maxDur !== null) {
      end = Math.min(maxDur, end);
    }
    if (end <= cur.start) {
      end = cur.start + 0.5;
    }
    segments.push({
      start: Number(cur.start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text: cur.text,
    });
  }

  return segments;
}

/**
 * Reads standard HTML5 TextTrack cues if the player has populated them (e.g. VTT captions).
 */
export function extractFromHtmlTextTracks(videoEl: HTMLVideoElement | null): TranscriptSegment[] {
  if (!videoEl || !videoEl.textTracks || videoEl.textTracks.length === 0) {
    return [];
  }

  for (let i = 0; i < videoEl.textTracks.length; i++) {
    const track = videoEl.textTracks[i];
    if (!track || (track.kind !== 'captions' && track.kind !== 'subtitles')) continue;
    const cues = track.cues;
    if (!cues || cues.length === 0) continue;

    const segments: TranscriptSegment[] = [];
    for (let c = 0; c < cues.length; c++) {
      const cue = cues[c] as VTTCue;
      const text = (cue.text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!text || !Number.isFinite(cue.startTime) || !Number.isFinite(cue.endTime)) continue;
      if (cue.endTime <= cue.startTime) continue;
      segments.push({
        start: Number(cue.startTime.toFixed(3)),
        end: Number(cue.endTime.toFixed(3)),
        text,
      });
    }
    if (segments.length > 0) {
      return segments;
    }
  }
  return [];
}

const YOUTUBE_TRANSCRIPT_PANEL_SELECTOR =
  'ytd-engagement-panel-section-list-renderer[target-id="PAmodern_transcript_view"], ytd-transcript-renderer, ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]';

const YOUTUBE_TRANSCRIPT_CLOSE_SELECTOR =
  'ytd-engagement-panel-section-list-renderer[target-id="PAmodern_transcript_view"] #visibility-button button, ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"] #visibility-button button';

function findActiveYouTubeTranscriptPanel(root: ParentNode = document): Element | null {
  const panels = Array.from(root.querySelectorAll(YOUTUBE_TRANSCRIPT_PANEL_SELECTOR));
  if (panels.length === 0) return null;

  // Prefer an expanded panel or one that already contains transcript segments
  const expanded = panels.find(
    (p) => p.getAttribute?.('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED'
  );
  if (expanded) return expanded;

  const withSegments = panels.find(
    (p) =>
      p.querySelectorAll(
        'transcript-segment-view-model, ytd-transcript-segment-renderer, [data-testid="transcript-segment"], .ytd-transcript-segment-renderer'
      ).length > 0
  );
  return withSegments ?? panels[0];
}

async function waitForTranscriptPanelSegments(
  timeoutMs = 2500,
  signal?: AbortSignal,
  root: ParentNode = document,
  videoDurationSec?: number
): Promise<{ segments: TranscriptSegment[]; panel: Element | null }> {
  const startMs = Date.now();
  while (Date.now() - startMs < timeoutMs) {
    if (signal?.aborted) return { segments: [], panel: null };
    const panels = Array.from(root.querySelectorAll(YOUTUBE_TRANSCRIPT_PANEL_SELECTOR));
    for (const panel of panels) {
      const segs = extractYouTubeTranscriptFromRoot(panel, videoDurationSec);
      if (segs.length > 0) return { segments: segs, panel };
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return { segments: [], panel: null };
}

function isElementHidden(el: Element | null): boolean {
  if (!el) return true;
  const htmlEl = el as HTMLElement;
  if (htmlEl.hidden) return true;
  if (typeof htmlEl.getAttribute === 'function' && htmlEl.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  return false;
}

export function findYouTubeTranscriptToggleButton(root: ParentNode = document): HTMLButtonElement | null {
  const queryToggle = (): HTMLButtonElement | null => {
    const candidates = Array.from(
      root.querySelectorAll(
        'ytd-video-description-transcript-section-renderer button, button[aria-label*="transcript" i]'
      )
    ) as HTMLButtonElement[];
    return candidates.find((b) => !b.disabled && !isElementHidden(b)) || null;
  };

  // Avoid unnecessary description clicks if transcript button is already visible & enabled
  const existing = queryToggle();
  const expander = root.querySelector('#description-inline-expander');
  const isCollapsed = Boolean(expander && !expander.hasAttribute?.('is-expanded'));
  if (existing && !isCollapsed) {
    return existing;
  }

  // Expand collapsed video description when needed so "Show transcript" becomes accessible
  if (!existing || isCollapsed) {
    const expandBtn = root.querySelector(
      'tp-yt-paper-button#expand, #description-inline-expander #expand'
    ) as HTMLButtonElement | null;
    if (expandBtn && !expandBtn.disabled && !isElementHidden(expandBtn)) {
      expandBtn.click?.();
    }
  }

  return queryToggle() ?? existing;
}

/**
 * Extracts timestamped transcript segments for the current page using only
 * permitted browser-accessible DOM/TextTrack interfaces.
 */
export async function extractTranscriptForCurrentMedia(options?: {
  url?: string;
  videoElement?: HTMLVideoElement | null;
  restorePanelState?: boolean;
  signal?: AbortSignal;
}): Promise<TranscriptExtractionResult> {
  const url = options?.url ?? (typeof window !== 'undefined' ? window.location.href : '');
  const videoEl =
    options?.videoElement ??
    (typeof document !== 'undefined' ? (document.querySelector('video') as HTMLVideoElement | null) : null);

  const hasLiveBadge =
    typeof document !== 'undefined' ? probeYouTubeLiveBadge(document) : false;
  const classification = classifyMediaForMomentFinder(url, {
    hasActiveLiveBadge: hasLiveBadge,
    duration: videoEl?.duration,
  });

  if (!classification.isSupported) {
    return {
      status:
        classification.kind === 'active_livestream'
          ? 'unsupported_livestream'
          : 'unsupported_platform',
      classification,
      segments: [],
      source: 'none',
      language: null,
      limitation: classification.reason,
    };
  }

  if (options?.signal?.aborted) {
    return {
      status: 'cancelled',
      classification,
      segments: [],
      source: 'none',
      language: null,
    };
  }

  if (classification.platform === 'youtube' && typeof document !== 'undefined') {
    const existingPanel = findActiveYouTubeTranscriptPanel(document);
    const wasPanelOpen = Boolean(
      existingPanel &&
        existingPanel.getAttribute?.('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED'
    );

    let segments = existingPanel
      ? extractYouTubeTranscriptFromRoot(existingPanel, videoEl?.duration)
      : [];
    let activePanel: Element | null = existingPanel;

    let openedByExtractor = false;
    if (segments.length === 0) {
      let toggleBtn = findYouTubeTranscriptToggleButton(document);
      if (!toggleBtn) {
        // Give YouTube one short tick after description expansion to hydrate the transcript button
        await new Promise((r) => setTimeout(r, 150));
        toggleBtn = findYouTubeTranscriptToggleButton(document);
      }
      if (toggleBtn) {
        toggleBtn.click();
        openedByExtractor = !wasPanelOpen;
        const waited = await waitForTranscriptPanelSegments(
          2500,
          options?.signal,
          document,
          videoEl?.duration
        );
        segments = waited.segments;
        activePanel = waited.panel ?? activePanel;
      }
    }

    if (openedByExtractor && options?.restorePanelState !== false) {
      const closeBtn =
        (activePanel?.querySelector('#visibility-button button') as HTMLButtonElement | null) ??
        (document.querySelector(YOUTUBE_TRANSCRIPT_CLOSE_SELECTOR) as HTMLButtonElement | null);
      closeBtn?.click();
    }

    if (options?.signal?.aborted) {
      return {
        status: 'cancelled',
        classification,
        segments: [],
        source: 'none',
        language: null,
      };
    }

    if (segments.length > 0) {
      const lang =
        document.documentElement.lang ||
        videoEl?.getAttribute('lang') ||
        null;
      return {
        status: 'ok',
        classification,
        segments,
        source: 'youtube_dom',
        language: lang,
      };
    }

    return {
      status: 'no_transcript_available',
      classification,
      segments: [],
      source: 'none',
      language: null,
      limitation:
        'This YouTube video does not have an accessible transcript panel (captions may be disabled).',
    };
  }

  // Twitch & Kick completed VODs: check standard HTML5 TextTracks if populated
  const trackSegments = extractFromHtmlTextTracks(videoEl);
  if (trackSegments.length > 0) {
    return {
      status: 'ok',
      classification,
      segments: trackSegments,
      source: 'text_tracks',
      language: null,
    };
  }

  return {
    status: 'no_transcript_available',
    classification,
    segments: [],
    source: 'none',
    language: null,
    limitation: `${
      classification.platform === 'twitch' ? 'Twitch' : 'Kick'
    } completed VODs do not expose a full-video DOM transcript panel in the browser; only live/populated TextTrack cues are accessible without undocumented APIs.`,
  };
}
