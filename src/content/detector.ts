import { YouTubeVideoState } from '../shared/types';

export type StateListener = (state: YouTubeVideoState) => void;
export type TimeListener = (currentTime: number) => void;

class YouTubeDetector {
  private state: YouTubeVideoState = {
    isYouTube: false,
    isVideoPage: false,
    isPlayerAvailable: false,
    isMetadataLoaded: false,
    videoId: null,
    title: 'YouTube video Title',
    thumbnailUrl: null,
    currentTime: 0,
    duration: 0,
    isPlaying: false,
  };

  private currentVideoEl: HTMLVideoElement | null = null;
  private stateListeners: Set<StateListener> = new Set();
  private timeListeners: Set<TimeListener> = new Set();
  private lastReportedSecond: number = -1;
  private mutationObserver: MutationObserver | null = null;
  private pollIntervalId: number | null = null;
  private boundVideoHandlers: { [key: string]: EventListener } = {};

  constructor() {
    this.boundVideoHandlers = {
      timeupdate: this.handleTimeUpdate.bind(this),
      play: this.handlePlay.bind(this),
      pause: this.handlePause.bind(this),
      ended: this.handleEnded.bind(this),
      loadedmetadata: this.handleMetadata.bind(this),
      durationchange: this.handleDurationChange.bind(this),
      seeking: this.handleSeeking.bind(this),
      seeked: this.handleSeeked.bind(this),
    };
  }

  public init(): void {
    this.checkCurrentPage();
    this.setupPageListeners();
    this.setupMutationObserver();
  }

  public getState(): YouTubeVideoState {
    return { ...this.state };
  }

  public subscribeState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  public subscribeTime(listener: TimeListener): () => void {
    this.timeListeners.add(listener);
    listener(this.state.currentTime);
    return () => {
      this.timeListeners.delete(listener);
    };
  }

  private notifyStateChange(): void {
    const currentState = this.getState();
    this.stateListeners.forEach((listener) => {
      try {
        listener(currentState);
      } catch (e) {
        console.warn('Clipnu: Notice in state listener:', e);
      }
    });
  }

  private notifyTimeChange(time: number): void {
    this.timeListeners.forEach((listener) => {
      try {
        listener(time);
      } catch (e) {
        console.warn('Clipnu: Notice in time listener:', e);
      }
    });
  }

  private checkCurrentPage(): void {
    const isYouTube =
      window.location.hostname.includes('youtube.com') ||
      window.location.hostname.includes('youtu.be');

    const videoId = this.extractVideoId();
    const isVideoPage = isYouTube && !!videoId;

    let hasChanged = false;

    if (this.state.isYouTube !== isYouTube) {
      this.state.isYouTube = isYouTube;
      hasChanged = true;
    }

    if (this.state.isVideoPage !== isVideoPage) {
      this.state.isVideoPage = isVideoPage;
      hasChanged = true;
    }

    if (this.state.videoId !== videoId) {
      this.state.videoId = videoId;
      this.state.thumbnailUrl = videoId
        ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
        : null;
      this.lastReportedSecond = -1;
      this.state.currentTime = 0;
      this.state.duration = 0;
      this.state.isMetadataLoaded = false;
      hasChanged = true;
    }

    if (!isVideoPage) {
      this.detachVideoElement();
      this.state.isPlayerAvailable = false;
      this.state.isMetadataLoaded = false;
      this.state.title = 'No video detected';
      this.state.isPlaying = false;
      this.notifyStateChange();
      return;
    }

    // Attempt to locate title
    const title = this.extractTitle();
    if (title && title !== this.state.title) {
      this.state.title = title;
      hasChanged = true;
    }

    // Attach to video element
    const attached = this.findAndAttachVideoElement();
    if (attached) {
      hasChanged = true;
    }

    if (hasChanged) {
      this.notifyStateChange();
    }
  }

  private extractVideoId(): string | null {
    if (!window.location.pathname.startsWith('/watch')) {
      if (window.location.pathname.startsWith('/shorts/')) {
        const parts = window.location.pathname.split('/');
        return parts[2] || null;
      }
      return null;
    }
    return new URLSearchParams(window.location.search).get('v');
  }

  private extractTitle(): string {
    // 1. YouTube watch metadata title element
    const titleSelectors = [
      'ytd-watch-metadata #title h1 yt-formatted-string',
      'h1.ytd-watch-metadata yt-formatted-string',
      '#title.ytd-watch-metadata h1',
      'h1.title.ytd-video-primary-info-renderer',
      'ytd-watch-flexy #container #title h1',
    ];

    for (const selector of titleSelectors) {
      const el = document.querySelector(selector);
      if (el && el.textContent && el.textContent.trim().length > 0) {
        return el.textContent.trim();
      }
    }

    // 2. Fallback to document.title
    const docTitle = document.title.replace(/ - YouTube$/, '').trim();
    if (docTitle && docTitle !== 'YouTube') {
      return docTitle;
    }

    return this.state.title || 'YouTube video Title';
  }

  private findAndAttachVideoElement(): boolean {
    const video = (document.querySelector('#movie_player video.html5-main-video') ||
      document.querySelector('video.html5-main-video') ||
      document.querySelector('video')) as HTMLVideoElement | null;

    if (!video) {
      if (this.state.isPlayerAvailable) {
        this.state.isPlayerAvailable = false;
        this.detachVideoElement();
        return true;
      }
      // Start short fallback polling until video element appears
      this.schedulePlayerCheck();
      return false;
    }

    if (this.currentVideoEl === video) {
      return false;
    }

    // If switching to a new video element
    this.detachVideoElement();
    this.currentVideoEl = video;
    this.state.isPlayerAvailable = true;

    // Attach media listeners
    for (const [event, handler] of Object.entries(this.boundVideoHandlers)) {
      video.addEventListener(event, handler);
    }

    // Read initial playback state
    this.state.isPlaying = !video.paused && !video.ended;
    this.state.currentTime = video.currentTime || 0;
    this.state.duration = isFinite(video.duration) ? video.duration : 0;
    this.state.isMetadataLoaded = this.state.duration > 0;

    return true;
  }

  private detachVideoElement(): void {
    if (this.currentVideoEl) {
      for (const [event, handler] of Object.entries(this.boundVideoHandlers)) {
        this.currentVideoEl.removeEventListener(event, handler);
      }
      this.currentVideoEl = null;
    }
  }

  private schedulePlayerCheck(): void {
    if (this.pollIntervalId !== null) return;

    let attempts = 0;
    this.pollIntervalId = window.setInterval(() => {
      attempts++;
      if (this.findAndAttachVideoElement() || attempts > 15) {
        if (this.pollIntervalId !== null) {
          clearInterval(this.pollIntervalId);
          this.pollIntervalId = null;
        }
        this.notifyStateChange();
      }
    }, 400);
  }

  private handleTimeUpdate(): void {
    if (!this.currentVideoEl) return;
    const current = this.currentVideoEl.currentTime || 0;
    const currentSecond = Math.floor(current);

    // Only broadcast when integer second changes to avoid excessive re-renders
    if (currentSecond !== this.lastReportedSecond) {
      this.lastReportedSecond = currentSecond;
      this.state.currentTime = current;
      this.notifyTimeChange(current);
    }
  }

  private handlePlay(): void {
    if (this.state.isPlaying) return;
    this.state.isPlaying = true;
    this.notifyStateChange();
  }

  private handlePause(): void {
    if (!this.state.isPlaying) return;
    this.state.isPlaying = false;
    this.notifyStateChange();
  }

  private handleEnded(): void {
    this.state.isPlaying = false;
    this.notifyStateChange();
  }

  private handleMetadata(): void {
    if (!this.currentVideoEl) return;
    const dur = this.currentVideoEl.duration;
    if (isFinite(dur) && dur > 0) {
      this.state.duration = dur;
      this.state.isMetadataLoaded = true;
      const title = this.extractTitle();
      if (title) this.state.title = title;
      this.notifyStateChange();
    }
  }

  private handleDurationChange(): void {
    if (!this.currentVideoEl) return;
    const dur = this.currentVideoEl.duration;
    if (isFinite(dur) && dur > 0 && this.state.duration !== dur) {
      this.state.duration = dur;
      this.state.isMetadataLoaded = true;
      this.notifyStateChange();
    }
  }

  private handleSeeking(): void {
    if (!this.currentVideoEl) return;
    this.state.currentTime = this.currentVideoEl.currentTime || 0;
    this.notifyTimeChange(this.state.currentTime);
  }

  private handleSeeked(): void {
    if (!this.currentVideoEl) return;
    this.state.currentTime = this.currentVideoEl.currentTime || 0;
    this.notifyTimeChange(this.state.currentTime);
  }

  private setupPageListeners(): void {
    // YouTube SPA navigation events
    window.addEventListener('yt-navigate-finish', () => {
      setTimeout(() => this.checkCurrentPage(), 100);
      setTimeout(() => this.checkCurrentPage(), 500);
    });

    window.addEventListener('yt-page-data-updated', () => {
      this.checkCurrentPage();
    });

    window.addEventListener('popstate', () => {
      this.checkCurrentPage();
    });

    window.addEventListener('hashchange', () => {
      this.checkCurrentPage();
    });
  }

  private setupMutationObserver(): void {
    if (this.mutationObserver) return;

    // Observe title or metadata changes in DOM
    this.mutationObserver = new MutationObserver(() => {
      if (!this.state.isVideoPage) return;

      const newTitle = this.extractTitle();
      if (newTitle && newTitle !== this.state.title && newTitle !== 'YouTube') {
        this.state.title = newTitle;
        this.notifyStateChange();
      }

      if (!this.currentVideoEl) {
        if (this.findAndAttachVideoElement()) {
          this.notifyStateChange();
        }
      }
    });

    // Observe document head title and body elements
    const head = document.querySelector('head');
    if (head) {
      this.mutationObserver.observe(head, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    const titleContainer = document.querySelector('ytd-watch-metadata') || document.body;
    if (titleContainer) {
      this.mutationObserver.observe(titleContainer, {
        childList: true,
        subtree: true,
      });
    }
  }

  public destroy(): void {
    this.detachVideoElement();
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }
    if (this.pollIntervalId !== null) {
      clearInterval(this.pollIntervalId);
      this.pollIntervalId = null;
    }
    this.stateListeners.clear();
    this.timeListeners.clear();
  }
}

export const youtubeDetector = new YouTubeDetector();
