import { getSavedClipById, SavedClipRecord } from '../shared/clipStorage';
import { remasterVideo, RemasterConfig } from './remaster';
import { createZipBlob, ZipEntryInput } from '../shared/zipExport';
import {
  BatchExportProgress,
  BatchExportResult,
  ExportFps,
  ExportQualityPreset,
  ExportResolution,
} from '../shared/types';

export const BATCH_MEMORY_WARNING_BYTES = 300 * 1024 * 1024; // 300 MB advisory threshold

export interface BatchExportOptions {
  clipIds: string[];
  mode: 'quick' | 'remaster';
  resolution?: ExportResolution;
  fps?: ExportFps;
  quality?: ExportQualityPreset;
  deblurPreset?: 'balanced' | 'maximum';
  signal?: AbortSignal;
  onProgress?: (progress: BatchExportProgress) => void;
  // Optional dependency overrides for unit testing
  getClipById?: (id: string) => Promise<SavedClipRecord | null>;
  remasterFn?: (
    blob: Blob,
    onProg?: (p: number) => void,
    config?: RemasterConfig
  ) => Promise<Blob>;
}

export interface BatchExportOutput {
  zipBlob: Blob | null;
  zipFilename: string;
  result: BatchExportResult;
}

function buildClipFilename(record: SavedClipRecord, mode: 'quick' | 'remaster', isMp4: boolean): string {
  const sanitizedTitle = (record.title || 'clipki-clip')
    .replace(/[^a-zA-Z0-9_\-\s]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  const ext = isMp4 ? 'mp4' : 'webm';
  const suffix = mode === 'remaster' ? '-1080p-remastered' : '';
  return `${sanitizedTitle || 'clipki'}-${record.id}${suffix}.${ext}`;
}

export async function runBatchExport(options: BatchExportOptions): Promise<BatchExportOutput> {
  const exportAttemptId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const {
    clipIds,
    mode,
    resolution = '1080p',
    fps = 30,
    quality = 'standard',
    deblurPreset = 'balanced',
    signal,
    onProgress,
    getClipById = getSavedClipById,
    remasterFn = remasterVideo,
  } = options;

  const totalCount = clipIds.length;
  const completedClipIds: string[] = [];
  const failedClipIds: string[] = [];
  const zipEntries: ZipEntryInput[] = [];
  const sharpness = deblurPreset === 'maximum' ? 1.45 : 1.05;

  const dateTag = new Date().toISOString().slice(0, 10);
  const zipFilename = `clipki-batch-${dateTag}.zip`;

  for (let i = 0; i < totalCount; i++) {
    if (signal?.aborted) {
      return {
        zipBlob: null,
        zipFilename,
        result: {
          exportAttemptId,
          mode,
          totalRequested: totalCount,
          completedClipIds,
          failedClipIds,
          zipDispatched: false,
          cancelled: true,
          totalBytes: 0,
        },
      };
    }

    const clipId = clipIds[i];
    let record: SavedClipRecord | null = null;

    try {
      record = await getClipById(clipId);
    } catch {
      record = null;
    }

    const clipTitle = record?.title || `Clip ${i + 1}`;
    onProgress?.({
      currentIndex: i + 1,
      totalCount,
      currentClipTitle: clipTitle,
      clipProgress: 0,
      overallProgress: Math.round((i / Math.max(1, totalCount)) * 90),
      phase: mode === 'remaster' ? 'remastering' : 'preparing',
    });

    const sourceBlob = record?.videoBlob?.size ? record.videoBlob : record?.previewBlob;
    if (!record || !sourceBlob || sourceBlob.size === 0) {
      failedClipIds.push(clipId);
      continue;
    }

    try {
      let outputBlob: Blob = sourceBlob;

      if (mode === 'remaster') {
        outputBlob = await remasterFn(
          sourceBlob,
          (clipProg) => {
            if (signal?.aborted) return;
            const overall = Math.round(((i + clipProg / 100) / Math.max(1, totalCount)) * 90);
            onProgress?.({
              currentIndex: i + 1,
              totalCount,
              currentClipTitle: clipTitle,
              clipProgress: clipProg,
              overallProgress: overall,
              phase: 'remastering',
            });
          },
          {
            resolution,
            aspectRatio: record.aspectRatio || '9:16',
            fps,
            quality,
            sharpness,
          }
        );

        // Check cancellation immediately after remasterVideo completes
        if (signal?.aborted) {
          return {
            zipBlob: null,
            zipFilename,
            result: {
              exportAttemptId,
              mode,
              totalRequested: totalCount,
              completedClipIds,
              failedClipIds,
              zipDispatched: false,
              cancelled: true,
              totalBytes: 0,
            },
          };
        }
      }

      const arrayBuf = await outputBlob.arrayBuffer();
      const data = new Uint8Array(arrayBuf);
      const isMp4 =
        outputBlob.type?.includes('mp4') ||
        record.mimeType?.includes('mp4') ||
        (data.length >= 8 &&
          data[4] === 0x66 &&
          data[5] === 0x74 &&
          data[6] === 0x79 &&
          data[7] === 0x70);

      zipEntries.push({
        filename: buildClipFilename(record, mode, isMp4),
        data,
        lastModified: new Date(record.savedAt || Date.now()),
      });
      completedClipIds.push(clipId);
    } catch (err) {
      console.warn(`Clipnu BatchExport: Failed processing clip ${clipId}:`, err);
      failedClipIds.push(clipId);
    }
  }

  if (signal?.aborted) {
    return {
      zipBlob: null,
      zipFilename,
      result: {
        exportAttemptId,
        mode,
        totalRequested: totalCount,
        completedClipIds,
        failedClipIds,
        zipDispatched: false,
        cancelled: true,
        totalBytes: 0,
      },
    };
  }

  if (zipEntries.length === 0) {
    return {
      zipBlob: null,
      zipFilename,
      result: {
        exportAttemptId,
        mode,
        totalRequested: totalCount,
        completedClipIds,
        failedClipIds,
        zipDispatched: false,
        cancelled: false,
        totalBytes: 0,
        errorMessage: 'No valid clips were available to package.',
      },
    };
  }

  onProgress?.({
    currentIndex: totalCount,
    totalCount,
    currentClipTitle: 'Creating ZIP archive...',
    clipProgress: 100,
    overallProgress: 95,
    phase: 'packaging',
  });

  try {
    const { blob, totalBytes } = createZipBlob(zipEntries, { signal });
    onProgress?.({
      currentIndex: totalCount,
      totalCount,
      currentClipTitle: 'ZIP ready',
      clipProgress: 100,
      overallProgress: 100,
      phase: 'completed',
    });

    return {
      zipBlob: blob,
      zipFilename,
      result: {
        exportAttemptId,
        mode,
        totalRequested: totalCount,
        completedClipIds,
        failedClipIds,
        zipDispatched: false, // Caller sets true after download dispatch succeeds
        cancelled: false,
        totalBytes,
      },
    };
  } catch (err: any) {
    const isCancelled = err?.name === 'AbortError' || Boolean(signal?.aborted);
    return {
      zipBlob: null,
      zipFilename,
      result: {
        exportAttemptId,
        mode,
        totalRequested: totalCount,
        completedClipIds,
        failedClipIds,
        zipDispatched: false,
        cancelled: isCancelled,
        totalBytes: 0,
        errorMessage: isCancelled ? undefined : err?.message || 'Failed to package ZIP archive',
      },
    };
  }
}
