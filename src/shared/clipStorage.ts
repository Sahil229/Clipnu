// IndexedDB persistence and thumbnail generation for Clipnu Saved Clips
import { CompositionRatio, FrameRegionSelection } from './types';

export interface SavedClipRecord {
  id: string;
  title: string;
  duration: number; // in seconds
  thumbnailUrl: string; // JPEG data URL of the composed video
  savedAt: number; // timestamp ms
  compositionRatio: CompositionRatio;
  splitPercent?: number;
  swapOrder?: boolean;
  captionText?: string;
  captionColor?: 'white' | 'black';
  captionY?: number;
  trimStart?: number;
  trimEnd?: number;
  videoBlob: Blob; // 1080x1920 High Resolution master Blob for download
  previewBlob?: Blob; // 540x960 Optimized preview Blob
  rawBlob?: Blob; // Original recorded WebM for non-destructive re-editing in Library
  frame1?: FrameRegionSelection | null;
  frame2?: FrameRegionSelection | null;
  mimeType: string;
  blobSize: number;
  isDirectElement?: boolean;
}

const DB_NAME = 'ClipkiDB';
const DB_VERSION = 1;
const STORE_NAME = 'saved_clips';
const MAX_SAVED_CLIPS = 10;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this context'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('savedAt', 'savedAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to open Clipnu IndexedDB'));
    };
  });
}

// Retrieve all saved clips, sorted newest first
export async function getAllSavedClips(): Promise<SavedClipRecord[]> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('savedAt');
      const request = index.getAll();

      request.onsuccess = () => {
        const results = (request.result as SavedClipRecord[]) || [];
        // Sort descending (newest first)
        results.sort((a, b) => b.savedAt - a.savedAt);
        resolve(results.slice(0, MAX_SAVED_CLIPS));
      };

      request.onerror = () => {
        reject(request.error || new Error('Failed to get saved clips from IndexedDB'));
      };
    });
  } catch (err) {
    console.warn('Clipnu clipStorage: Error retrieving saved clips:', err);
    return [];
  }
}

// Save a clip record and enforce maximum 10 clips limit
export async function saveClipRecord(record: SavedClipRecord): Promise<void> {
  const db = await openDB();

  // Prune oldest if at or above limit
  try {
    const currentClips = await getAllSavedClips();
    if (currentClips.length >= MAX_SAVED_CLIPS) {
      const toDelete = currentClips.slice(MAX_SAVED_CLIPS - 1);
      for (const oldClip of toDelete) {
        await deleteSavedClipRecord(oldClip.id);
      }
    }
  } catch (pruneErr) {
    console.warn('Clipnu clipStorage: Pruning warning:', pruneErr);
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.put(record);

    request.onsuccess = () => {
      resolve();
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to save clip record to IndexedDB'));
    };
  });
}

// Delete a clip record by id
export async function deleteSavedClipRecord(id: string): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const request = store.delete(id);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(request.error || new Error(`Failed to delete clip ${id}`));
      };
    });
  } catch (err) {
    console.warn('Clipnu clipStorage: Delete error:', err);
  }
}

// Generate real 9:16 thumbnail from composed video Blob
export function generateThumbnailFromVideoBlob(
  videoBlob: Blob,
  width = 270,
  height = 480
): Promise<string> {
  return new Promise((resolve) => {
    if (!videoBlob || videoBlob.size === 0) {
      resolve('');
      return;
    }

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const blobUrl = URL.createObjectURL(videoBlob);
    video.src = blobUrl;

    let isDone = false;
    const cleanup = () => {
      if (isDone) return;
      isDone = true;
      URL.revokeObjectURL(blobUrl);
      video.removeAttribute('src');
      video.load();
    };

    const capture = () => {
      if (isDone) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx && video.videoWidth > 0 && video.videoHeight > 0) {
          ctx.drawImage(video, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          cleanup();
          resolve(dataUrl);
          return;
        }
      } catch (e) {
        console.warn('Clipnu: Error capturing thumbnail frame:', e);
      }
      cleanup();
      resolve('');
    };

    video.onloadeddata = () => {
      // If video has data immediately, attempt capture
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        capture();
      }
    };

    video.onloadedmetadata = () => {
      // Seek slightly into video (0.05s) to ensure first frame is painted
      const dur = typeof video.duration === 'number' && isFinite(video.duration) ? video.duration : 1;
      const targetTime = Math.min(0.1, dur * 0.1);
      try {
        video.currentTime = targetTime;
      } catch {}
    };

    video.onseeked = () => {
      capture();
    };

    video.onerror = () => {
      cleanup();
      resolve('');
    };

    // Fallback safety timeout (1.5 seconds)
    setTimeout(() => {
      if (!isDone) {
        if (video.readyState >= 2) {
          capture();
        } else {
          cleanup();
          resolve('');
        }
      }
    }, 1500);
  });
}
