import { VideoContentBounds } from '../shared/types';

export function getActiveVideoElement(): HTMLVideoElement | null {
  return (
    document.querySelector('#movie_player video.html5-main-video') ||
    document.querySelector('video.html5-main-video') ||
    document.querySelector('video')
  ) as HTMLVideoElement | null;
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
