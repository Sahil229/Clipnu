/**
 * Clipki M4 Platform Adapter
 * Unified multi-platform detection for YouTube (via protected detector.ts), Twitch, and Kick.
 * Preserves detector.ts and directCapture.ts completely untouched.
 */

import { SupportedPlatform, YouTubeVideoState } from '../shared/types';
import { youtubeDetector } from './detector';
import { getActiveVideoElement } from './videoBounds';

export type PlatformStateListener = (state: YouTubeVideoState) => void;

export interface ParsedPlatformRoute {
  platform: SupportedPlatform;
  isVideoPage: boolean;
  videoId: string | null;
  routeKind: 'watch' | 'shorts' | 'live' | 'vod' | 'clip' | null;
}

const TWITCH_NON_VIDEO_ROOTS = new Set([
  'directory',
  'settings',
  'inventory',
  'wallet',
  'subscriptions',
  'drops',
  'search',
  'u',
  'downloads',
  'jobs',
  'turbo',
  'p',
  'following',
  'friends',
  'messages',
  'payments',
  'store',
  'prime',
]);

const KICK_NON_VIDEO_ROOTS = new Set([
  'browse',
  'categories',
  'following',
  'dashboard',
  'settings',
  'transactions',
  'search',
  'about',
  'terms',
  'privacy',
  'dmca',
  'community-guidelines',
]);

export function detectPlatformFromHostname(hostname: string): SupportedPlatform {
  const host = (hostname || '').toLowerCase();
  if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
    return 'youtube';
  }
  if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) {
    return 'twitch';
  }
  if (host === 'kick.com' || host.endsWith('.kick.com')) {
    return 'kick';
  }
  return 'unsupported';
}

export function isSupportedPlatformUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return detectPlatformFromHostname(parsed.hostname) !== 'unsupported';
  } catch {
    return false;
  }
}

export function parsePlatformRoute(urlString: string): ParsedPlatformRoute {
  try {
    const parsed = new URL(urlString);
    const platform = detectPlatformFromHostname(parsed.hostname);
    const pathname = parsed.pathname || '/';
    const segments = pathname.split('/').filter(Boolean);

    if (platform === 'youtube') {
      if (pathname.startsWith('/watch')) {
        const v = parsed.searchParams.get('v');
        return { platform, isVideoPage: Boolean(v), videoId: v, routeKind: v ? 'watch' : null };
      }
      if (pathname.startsWith('/shorts/') && segments[1]) {
        return { platform, isVideoPage: true, videoId: segments[1], routeKind: 'shorts' };
      }
      return { platform, isVideoPage: false, videoId: null, routeKind: null };
    }

    if (platform === 'twitch') {
      if (parsed.hostname.toLowerCase() === 'clips.twitch.tv' && segments[0]) {
        return { platform, isVideoPage: true, videoId: `twitch-clip:${segments[0]}`, routeKind: 'clip' };
      }
      if (segments.length === 0) {
        return { platform, isVideoPage: false, videoId: null, routeKind: null };
      }
      const root = segments[0].toLowerCase();
      if (TWITCH_NON_VIDEO_ROOTS.has(root)) {
        return { platform, isVideoPage: false, videoId: null, routeKind: null };
      }
      if (root === 'videos' && segments[1]) {
        return { platform, isVideoPage: true, videoId: `twitch-vod:${segments[1]}`, routeKind: 'vod' };
      }
      if (segments[1]?.toLowerCase() === 'clip' && segments[2]) {
        return { platform, isVideoPage: true, videoId: `twitch-clip:${segments[2]}`, routeKind: 'clip' };
      }
      // Live channel route: /<channel>
      return { platform, isVideoPage: true, videoId: `twitch-live:${root}`, routeKind: 'live' };
    }

    if (platform === 'kick') {
      if (segments.length === 0) {
        return { platform, isVideoPage: false, videoId: null, routeKind: null };
      }
      const root = segments[0].toLowerCase();
      if (KICK_NON_VIDEO_ROOTS.has(root)) {
        return { platform, isVideoPage: false, videoId: null, routeKind: null };
      }
      if ((root === 'video' && segments[1]) || (segments[1]?.toLowerCase() === 'videos' && segments[2])) {
        const vodId = root === 'video' ? segments[1] : segments[2];
        return { platform, isVideoPage: true, videoId: `kick-vod:${vodId}`, routeKind: 'vod' };
      }
      if (segments[1]?.toLowerCase() === 'clips' && segments[2]) {
        return { platform, isVideoPage: true, videoId: `kick-clip:${segments[2]}`, routeKind: 'clip' };
      }
      // Live channel route: /<channel>
      return { platform, isVideoPage: true, videoId: `kick-live:${root}`, routeKind: 'live' };
    }

    return { platform: 'unsupported', isVideoPage: false, videoId: null, routeKind: null };
  } catch {
    return { platform: 'unsupported', isVideoPage: false, videoId: null, routeKind: null };
  }
}

class PlatformAdapter {
  private initialized = false;
  private listeners = new Set<PlatformStateListener>();
  private state: YouTubeVideoState = {
    isYouTube: false,
    platform: 'unsupported',
    isLive: false,
    isVideoPage: false,
    isPlayerAvailable: false,
    isMetadataLoaded: false,
    videoId: null,
    title: 'No video detected',
    thumbnailUrl: null,
    currentTime: 0,
    duration: 0,
    isPlaying: false,
  };
  private currentVideoEl: HTMLVideoElement | null = null;
  private pollTimer: number | null = null;
  private mutationObserver: MutationObserver | null = null;
  private boundHandlers: Record<string, EventListener> = {};

  constructor() {
    this.boundHandlers = {
      play: () => this.syncFromVideo(),
      pause: () => this.syncFromVideo(),
      ended: () => this.syncFromVideo(),
      loadedmetadata: () => this.syncFromVideo(),
      durationchange: () => this.syncFromVideo(),
      timeupdate: () => this.syncFromVideo(),
    };
  }

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;

    const platform = detectPlatformFromHostname(window.location.hostname);
    if (platform === 'youtube') {
      youtubeDetector.init();
      youtubeDetector.subscribeState((ytState) => {
        this.state = {
          ...ytState,
          platform: ytState.isYouTube ? 'youtube' : 'unsupported',
          isLive: ytState.isPlayerAvailable && (!Number.isFinite(ytState.duration) || ytState.duration === 0),
        };
        this.notify();
      });
      return;
    }

    if (platform === 'twitch' || platform === 'kick') {
      this.patchHistoryForSpa();
      this.refreshNonYouTubeState();
      window.addEventListener('popstate', () => this.refreshNonYouTubeState());
      window.addEventListener('clipki-spa-navigate', () => this.refreshNonYouTubeState());
      this.mutationObserver = new MutationObserver(() => {
        if (!this.currentVideoEl || !document.contains(this.currentVideoEl)) {
          this.refreshNonYouTubeState();
        }
      });
      if (document.body) {
        this.mutationObserver.observe(document.body, { childList: true, subtree: true });
      }
    }
  }

  public getState(): YouTubeVideoState {
    if (detectPlatformFromHostname(window.location.hostname) === 'youtube') {
      const yt = youtubeDetector.getState();
      return {
        ...yt,
        platform: yt.isYouTube ? 'youtube' : 'unsupported',
        isLive: yt.isPlayerAvailable && (!Number.isFinite(yt.duration) || yt.duration === 0),
      };
    }
    return { ...this.state };
  }

  public subscribeState(listener: PlatformStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snap = this.getState();
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {}
    });
  }

  private patchHistoryForSpa(): void {
    const w = window as any;
    if (w.__CLIPKI_HISTORY_PATCHED__) return;
    w.__CLIPKI_HISTORY_PATCHED__ = true;

    const wrap = (method: 'pushState' | 'replaceState') => {
      const orig = history[method] as (...a: any[]) => void;
      history[method] = function (this: History, ...args: any[]) {
        const ret = orig.apply(this, args);
        window.dispatchEvent(new Event('clipki-spa-navigate'));
        return ret;
      };
    };
    wrap('pushState');
    wrap('replaceState');
  }

  private extractTitle(platform: SupportedPlatform): string {
    if (platform === 'twitch') {
      const el =
        document.querySelector('[data-a-target="stream-title"]') ||
        document.querySelector('h2[data-a-target="stream-title"]') ||
        document.querySelector('h1');
      const txt = el?.textContent?.trim();
      if (txt) return txt;
      return document.title.replace(/ - Twitch$/, '').trim() || 'Twitch Stream';
    }
    if (platform === 'kick') {
      const el =
        document.querySelector('[data-testid="stream-title"]') ||
        document.querySelector('h1');
      const txt = el?.textContent?.trim();
      if (txt) return txt;
      return document.title.replace(/ \| Kick$/, '').trim() || 'Kick Stream';
    }
    return document.title || 'Untitled Clip';
  }

  private refreshNonYouTubeState(): void {
    const route = parsePlatformRoute(window.location.href);
    const title = this.extractTitle(route.platform);

    if (!route.isVideoPage) {
      this.detachVideo();
      this.state = {
        isYouTube: false,
        platform: route.platform,
        isLive: false,
        isVideoPage: false,
        isPlayerAvailable: false,
        isMetadataLoaded: false,
        videoId: null,
        title: 'No video detected',
        thumbnailUrl: null,
        currentTime: 0,
        duration: 0,
        isPlaying: false,
      };
      this.notify();
      return;
    }

    const video = getActiveVideoElement();
    if (!video) {
      this.detachVideo();
      this.state = {
        ...this.state,
        isYouTube: false,
        platform: route.platform,
        isLive: route.routeKind === 'live',
        isVideoPage: true,
        isPlayerAvailable: false,
        isMetadataLoaded: false,
        videoId: route.videoId,
        title,
      };
      this.schedulePoll();
      this.notify();
      return;
    }

    this.attachVideo(video, route, title);
  }

  private attachVideo(video: HTMLVideoElement, route: ParsedPlatformRoute, title: string): void {
    if (this.currentVideoEl !== video) {
      this.detachVideo();
      this.currentVideoEl = video;
      for (const [ev, handler] of Object.entries(this.boundHandlers)) {
        video.addEventListener(ev, handler);
      }
    }
    const rawDur = video.duration;
    const isLive = route.routeKind === 'live' || !Number.isFinite(rawDur) || rawDur === 0;
    const safeDuration = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0;

    this.state = {
      isYouTube: false,
      platform: route.platform,
      isLive,
      isVideoPage: true,
      isPlayerAvailable: true,
      isMetadataLoaded: video.readyState >= 1 || safeDuration > 0,
      videoId: route.videoId,
      title,
      thumbnailUrl: null,
      currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      duration: safeDuration,
      isPlaying: !video.paused && !video.ended,
    };
    this.notify();
  }

  private syncFromVideo(): void {
    if (!this.currentVideoEl) return;
    const rawDur = this.currentVideoEl.duration;
    const safeDuration = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0;
    const isLive = !Number.isFinite(rawDur) || rawDur === 0;
    this.state = {
      ...this.state,
      isLive,
      isMetadataLoaded: this.currentVideoEl.readyState >= 1 || safeDuration > 0,
      currentTime: Number.isFinite(this.currentVideoEl.currentTime) ? this.currentVideoEl.currentTime : 0,
      duration: safeDuration,
      isPlaying: !this.currentVideoEl.paused && !this.currentVideoEl.ended,
    };
    this.notify();
  }

  private detachVideo(): void {
    if (this.currentVideoEl) {
      for (const [ev, handler] of Object.entries(this.boundHandlers)) {
        this.currentVideoEl.removeEventListener(ev, handler);
      }
      this.currentVideoEl = null;
    }
  }

  private schedulePoll(): void {
    if (this.pollTimer !== null) return;
    let attempts = 0;
    this.pollTimer = window.setInterval(() => {
      attempts++;
      const video = getActiveVideoElement();
      if (video || attempts > 20) {
        if (this.pollTimer !== null) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        if (video) this.refreshNonYouTubeState();
      }
    }, 400);
  }
}

export const platformAdapter = new PlatformAdapter();
