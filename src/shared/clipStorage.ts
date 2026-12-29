// IndexedDB persistence and thumbnail generation for Clipnu Saved Clips
import {
  AiCaptionsData,
  AspectRatioOption,
  CompositionRatio,
  ExportFps,
  ExportQualityPreset,
  ExportResolution,
  FrameRegionSelection,
} from './types';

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
  aspectRatio?: AspectRatioOption;
  resolution?: ExportResolution;
  fps?: ExportFps;
  qualityPreset?: ExportQualityPreset;
  aiCaptions?: AiCaptionsData;
}

export interface SavedClipMetadata {
  id: string;
  title: string;
  duration: number;
  thumbnailUrl: string;
  savedAt: number;
  compositionRatio: CompositionRatio;
  splitPercent?: number;
  swapOrder?: boolean;
  captionText?: string;
  captionColor?: 'white' | 'black';
  captionY?: number;
  trimStart?: number;
  trimEnd?: number;
  mimeType: string;
  blobSize: number;
  isDirectElement?: boolean;
  hasRawBlob: boolean;
  aspectRatio?: AspectRatioOption;
  resolution?: ExportResolution;
  fps?: ExportFps;
  qualityPreset?: ExportQualityPreset;
  aiCaptions?: AiCaptionsData;
}

const DB_NAME = 'ClipkiDB';
const DB_VERSION = 1;
const STORE_NAME = 'saved_clips';
const DEFAULT_MAX_SAVED_CLIPS = 10;
const LEGACY_MIGRATION_STORAGE_KEY = 'clipki_idb_migrated_v1';

interface SerializedSavedClipRecord extends Omit<SavedClipRecord, 'videoBlob' | 'previewBlob' | 'rawBlob'> {
  videoBlobDataUrl: string;
  previewBlobDataUrl?: string;
  rawBlobDataUrl?: string;
}

function shouldUseExtensionStorageBridge(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome.runtime?.sendMessage) &&
    typeof location !== 'undefined' &&
    location.protocol !== 'chrome-extension:'
  );
}

export async function blobToTransferDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  const base64 = btoa(parts.join(''));
  const mime = blob.type || 'application/octet-stream';
  return `data:${mime};base64,${base64}`;
}

export function transferDataUrlToBlob(dataUrl: string, fallbackMime = 'video/mp4'): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    return new Blob([], { type: fallbackMime });
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binStr = atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function serializeClipRecordForIpc(
  record: SavedClipRecord
): Promise<SerializedSavedClipRecord> {
  const { videoBlob, previewBlob, rawBlob, ...rest } = record;
  return {
    ...rest,
    videoBlobDataUrl: await blobToTransferDataUrl(videoBlob),
    previewBlobDataUrl: previewBlob ? await blobToTransferDataUrl(previewBlob) : undefined,
    rawBlobDataUrl: rawBlob ? await blobToTransferDataUrl(rawBlob) : undefined,
  };
}

export function deserializeClipRecordFromIpc(
  serialized: SerializedSavedClipRecord
): SavedClipRecord {
  const { videoBlobDataUrl, previewBlobDataUrl, rawBlobDataUrl, ...rest } = serialized;
  return {
    ...rest,
    videoBlob: transferDataUrlToBlob(videoBlobDataUrl, rest.mimeType || 'video/mp4'),
    previewBlob: previewBlobDataUrl
      ? transferDataUrlToBlob(previewBlobDataUrl, rest.mimeType || 'video/mp4')
      : undefined,
    rawBlob: rawBlobDataUrl
      ? transferDataUrlToBlob(rawBlobDataUrl, rest.mimeType || 'video/webm')
      : undefined,
  };
}

function sendStorageBridgeMessage<T = any>(
  type: string,
  payload?: unknown
): Promise<T> {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage({ type, payload }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Storage bridge IPC error'));
          return;
        }
        resolve(response as T);
      });
    } catch (err) {
      reject(err);
    }
  });
}

let legacyMigrationPromise: Promise<void> | null = null;

async function migrateLegacyOriginClipsOnce(): Promise<void> {
  if (!shouldUseExtensionStorageBridge()) return;
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(LEGACY_MIGRATION_STORAGE_KEY) === '1') {
      return;
    }
  } catch {}

  if (!legacyMigrationPromise) {
    legacyMigrationPromise = (async () => {
      try {
        const db = await openDB();
        const localRecords = await new Promise<SavedClipRecord[]>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAll();
          req.onsuccess = () => resolve((req.result as SavedClipRecord[]) || []);
          req.onerror = () => reject(req.error || new Error('Failed to read legacy origin clips'));
        });

        if (localRecords.length > 0) {
          const serializedBatch: SerializedSavedClipRecord[] = [];
          for (const rec of localRecords) {
            if (rec && rec.id && rec.videoBlob) {
              serializedBatch.push(await serializeClipRecordForIpc(rec));
            }
          }
          if (serializedBatch.length > 0) {
            await sendStorageBridgeMessage('CLIP_STORAGE_IMPORT_BATCH', { records: serializedBatch });
          }
        }
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(LEGACY_MIGRATION_STORAGE_KEY, '1');
          }
        } catch {}
      } catch (err) {
        console.warn('Clipnu clipStorage: Legacy origin migration warning:', err);
      }
    })();
  }

  return legacyMigrationPromise;
}

export class LibraryLimitError extends Error {
  public readonly maxClips: number;

  constructor(maxClips: number) {
    super(`Library limit of ${maxClips} clips reached`);
    this.name = 'LibraryLimitError';
    this.maxClips = maxClips;
  }
}

function normalizeMaxClips(maxClips?: number): number {
  return typeof maxClips === 'number' && Number.isFinite(maxClips) && maxClips >= 1
    ? Math.floor(maxClips)
    : DEFAULT_MAX_SAVED_CLIPS;
}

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
export async function getAllSavedClips(maxClips?: number): Promise<SavedClipRecord[]> {
  const limit = normalizeMaxClips(maxClips);
  if (shouldUseExtensionStorageBridge()) {
    try {
      await migrateLegacyOriginClipsOnce();
      const res = await sendStorageBridgeMessage<{ ok: boolean; records?: SerializedSavedClipRecord[] }>(
        'CLIP_STORAGE_GET_ALL',
        { maxClips: limit }
      );
      if (res?.ok && Array.isArray(res.records)) {
        return res.records.map(deserializeClipRecordFromIpc);
      }
      return [];
    } catch (err) {
      console.warn('Clipnu clipStorage: Bridge getAllSavedClips error:', err);
      return [];
    }
  }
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
        resolve(results.slice(0, limit));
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

// Retrieve lightweight metadata for all saved clips (avoids holding video/raw Blobs in React state)
export async function getAllSavedClipMetadata(maxClips?: number): Promise<SavedClipMetadata[]> {
  const limit = normalizeMaxClips(maxClips);
  if (shouldUseExtensionStorageBridge()) {
    try {
      await migrateLegacyOriginClipsOnce();
      const res = await sendStorageBridgeMessage<{ ok: boolean; metadata?: SavedClipMetadata[] }>(
        'CLIP_STORAGE_GET_ALL_META',
        { maxClips: limit }
      );
      if (res?.ok && Array.isArray(res.metadata)) {
        return res.metadata;
      }
      return [];
    } catch (err) {
      console.warn('Clipnu clipStorage: Bridge getAllSavedClipMetadata error:', err);
      return [];
    }
  }
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('savedAt');
      const request = index.getAll();

      request.onsuccess = () => {
        const results = (request.result as SavedClipRecord[]) || [];
        results.sort((a, b) => b.savedAt - a.savedAt);
        const metadata = results.slice(0, limit).map((rec) => ({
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
          mimeType: rec.mimeType,
          blobSize: rec.blobSize,
          isDirectElement: rec.isDirectElement,
          hasRawBlob: Boolean(rec.rawBlob && rec.rawBlob.size > 0),
          aspectRatio: rec.aspectRatio,
          resolution: rec.resolution,
          fps: rec.fps,
          qualityPreset: rec.qualityPreset,
          aiCaptions: rec.aiCaptions,
        }));
        resolve(metadata);
      };

      request.onerror = () => {
        reject(request.error || new Error('Failed to get saved clip metadata from IndexedDB'));
      };
    });
  } catch (err) {
    console.warn('Clipnu clipStorage: Error retrieving saved clip metadata:', err);
    return [];
  }
}

// Retrieve a single saved clip record (with blobs) on demand
export async function getSavedClipById(id: string): Promise<SavedClipRecord | null> {
  if (shouldUseExtensionStorageBridge()) {
    try {
      await migrateLegacyOriginClipsOnce();
      const res = await sendStorageBridgeMessage<{ ok: boolean; record?: SerializedSavedClipRecord | null }>(
        'CLIP_STORAGE_GET_BY_ID',
        { id }
      );
      if (res?.ok && res.record) {
        return deserializeClipRecordFromIpc(res.record);
      }
      return null;
    } catch (err) {
      console.warn('Clipnu clipStorage: Bridge getSavedClipById error:', err);
      return null;
    }
  }
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(id);

      request.onsuccess = () => {
        resolve((request.result as SavedClipRecord) || null);
      };

      request.onerror = () => {
        reject(request.error || new Error(`Failed to get clip ${id} from IndexedDB`));
      };
    });
  } catch (err) {
    console.warn('Clipnu clipStorage: Error retrieving clip by ID:', err);
    return null;
  }
}

// Save a clip record and enforce configured maximum clips limit without silent deletion
export async function saveClipRecord(
  record: SavedClipRecord,
  maxClips?: number,
  options?: { rejectWhenFull?: boolean }
): Promise<void> {
  const limit = normalizeMaxClips(maxClips);
  const rejectWhenFull = options?.rejectWhenFull ?? true;
  if (shouldUseExtensionStorageBridge()) {
    await migrateLegacyOriginClipsOnce();
    const serialized = await serializeClipRecordForIpc(record);
    const res = await sendStorageBridgeMessage<{
      ok: boolean;
      limitError?: boolean;
      maxClips?: number;
      error?: string;
    }>('CLIP_STORAGE_SAVE', {
      record: serialized,
      maxClips: limit,
      rejectWhenFull,
    });
    if (!res?.ok) {
      if (res?.limitError) {
        throw new LibraryLimitError(res.maxClips || limit);
      }
      throw new Error(res?.error || 'Failed to save clip via extension storage');
    }
    return;
  }
  const db = await openDB();

  const existing = await getSavedClipById(record.id);
  if (!existing) {
    const currentClips = await getAllSavedClips(limit + 1);
    if (currentClips.length >= limit) {
      if (rejectWhenFull) {
        throw new LibraryLimitError(limit);
      }
      const toDelete = currentClips.slice(limit - 1);
      for (const oldClip of toDelete) {
        await deleteSavedClipRecord(oldClip.id);
      }
    }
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
  if (shouldUseExtensionStorageBridge()) {
    try {
      await migrateLegacyOriginClipsOnce();
      await sendStorageBridgeMessage('CLIP_STORAGE_DELETE', { id });
      return;
    } catch (err) {
      console.warn('Clipnu clipStorage: Bridge delete error:', err);
      return;
    }
  }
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
