import { VideoContentBounds } from '../shared/types';

function isVisibleVideo(el: Element | null): el is HTMLVideoElement {
  if (!el || el.tagName !== 'VIDEO') return false;
  const v = el as HTMLVideoElement;
  const rect = v.getBoundingClientRect();
  return rect.width >= 120 && rect.height >= 80;
}

export function getActiveVideoElement(): HTMLVideoElement | null {
  const prioritySelectors = [
    '#movie_player video.html5-main-video',
    'video.html5-main-video',
    '.video-player__container video',
    '[data-a-target="video-player"] video',
    'video#video-player',
    'video.vjs-tech',
    '.vjs-tech video',
  ];

  for (const selector of prioritySelectors) {
    const el = document.querySelector(selector);
    if (isVisibleVideo(el)) return el;
  }

  // Fallback: pick largest visible <video> element in the viewport (avoids tiny muted previews)
  const videos = Array.from(document.querySelectorAll('video'));
  let best: HTMLVideoElement | null = null;
  let bestArea = 0;
  for (const v of videos) {
    const rect = v.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (rect.width >= 120 && rect.height >= 80 && area > bestArea) {
      bestArea = area;
      best = v;
    }
  }
  return best || (document.querySelector('video') as HTMLVideoElement | null);
}

export function getVideoContentBounds(): VideoContentBounds | null {
  const video = getActiveVideoElement();
  if (!video) return null;

  const rect = video.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;

  const videoWidth = video.videoWidth || rect.width;
  const videoHeight = video.videoHeight || rect.height;

  // Prevent division by zero
  if (videoWidth === 0 || videoHeight === 0) {
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      videoWidth: rect.width,
      videoHeight: rect.height,
    };
  }

  const elementRatio = rect.width / rect.height;
  const intrinsicRatio = videoWidth / videoHeight;

  let width = rect.width;
  let height = rect.height;
  let left = rect.left;
  let top = rect.top;

  // Handle letterboxing (horizontal black bars) and pillarboxing (vertical black bars)
  if (elementRatio > intrinsicRatio) {
    // Element is wider than video content -> pillarboxed
    width = rect.height * intrinsicRatio;
    left = rect.left + (rect.width - width) / 2;
  } else if (elementRatio < intrinsicRatio) {
    // Element is taller than video content -> letterboxed
    height = rect.width / intrinsicRatio;
    top = rect.top + (rect.height - height) / 2;
  }

  return {
    left,
    top,
    width,
    height,
    videoWidth,
    videoHeight,
  };
}
