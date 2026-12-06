// Shared utilities for formatting, duration patching, and time display

export function formatTimestamp(seconds: number): string {
  if (isNaN(seconds) || seconds < 0 || !isFinite(seconds)) {
    return '00:00';
  }

  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  const pad = (n: number) => n.toString().padStart(2, '0');

  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(secs)}`;
  }
  return `${pad(minutes)}:${pad(secs)}`;
}

// Inlined EBML Duration Patcher for WebM files (injects millisecond duration into Segment Info)
export async function fixWebmDuration(blob: Blob, durationSeconds: number): Promise<Blob> {
  if (!blob || blob.size === 0 || !durationSeconds || durationSeconds <= 0 || blob.type?.includes('mp4')) {
    return blob;
  }
  const durationMs = durationSeconds * 1000;
  try {
    const headerSize = Math.min(4096, blob.size);
    const headerSlice = blob.slice(0, headerSize);
    const arrayBuf = await headerSlice.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    const view = new DataView(arrayBuf);

    for (let i = 0; i < bytes.length - 6; i++) {
      if (bytes[i] === 0x44 && bytes[i + 1] === 0x89) {
        const sizeByte = bytes[i + 2];
        if (sizeByte === 0x84 && i + 7 <= bytes.length) {
          view.setFloat32(i + 3, durationMs, false);
          return new Blob([arrayBuf, blob.slice(headerSize)], { type: blob.type || 'video/webm' });
        } else if (sizeByte === 0x88 && i + 11 <= bytes.length) {
          view.setFloat64(i + 3, durationMs, false);
          return new Blob([arrayBuf, blob.slice(headerSize)], { type: blob.type || 'video/webm' });
        }
      }
    }
  } catch (err) {
    console.warn('Clipnu: WebM duration patch skipped:', err);
  }
  return blob;
}

// Inlined MP4 Header Duration Patcher (mvhd, tkhd, mdhd, mehd)
export async function fixMp4Duration(blob: Blob, durationSeconds: number): Promise<Blob> {
  if (!blob || blob.size === 0 || !durationSeconds || durationSeconds <= 0) {
    return blob;
  }
  try {
    const arrayBuf = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    const view = new DataView(arrayBuf);

    let movieTimescale = 1000;

    function patchBoxes(start: number, end: number) {
      let offset = start;
      while (offset + 8 <= end) {
        const size = view.getUint32(offset, false);
        if (size === 0 || size > end - offset) break;
        const type = String.fromCharCode(
          bytes[offset + 4],
          bytes[offset + 5],
          bytes[offset + 6],
          bytes[offset + 7]
        );
        const boxEnd = offset + size;

        if (type === 'mvhd') {
          const version = bytes[offset + 8];
          if (version === 0 && offset + 28 <= boxEnd) {
            movieTimescale = view.getUint32(offset + 20, false) || 1000;
            const dur = Math.round(durationSeconds * movieTimescale);
            view.setUint32(offset + 24, dur, false);
          } else if (version === 1 && offset + 40 <= boxEnd) {
            movieTimescale = view.getUint32(offset + 28, false) || 1000;
            const dur = BigInt(Math.round(durationSeconds * movieTimescale));
            view.setBigUint64(offset + 32, dur, false);
          }
        } else if (type === 'tkhd') {
          const version = bytes[offset + 8];
          if (version === 0 && offset + 32 <= boxEnd) {
            const dur = Math.round(durationSeconds * movieTimescale);
            view.setUint32(offset + 28, dur, false);
          } else if (version === 1 && offset + 44 <= boxEnd) {
            const dur = BigInt(Math.round(durationSeconds * movieTimescale));
            view.setBigUint64(offset + 36, dur, false);
          }
        } else if (type === 'mdhd') {
          const version = bytes[offset + 8];
          if (version === 0 && offset + 28 <= boxEnd) {
            const mediaTimescale = view.getUint32(offset + 20, false) || 1000;
            const dur = Math.round(durationSeconds * mediaTimescale);
            view.setUint32(offset + 24, dur, false);
          } else if (version === 1 && offset + 40 <= boxEnd) {
            const mediaTimescale = view.getUint32(offset + 28, false) || 1000;
            const dur = BigInt(Math.round(durationSeconds * mediaTimescale));
            view.setBigUint64(offset + 32, dur, false);
          }
        } else if (type === 'mehd') {
          const version = bytes[offset + 8];
          if (version === 0 && offset + 16 <= boxEnd) {
            view.setUint32(offset + 12, Math.round(durationSeconds * movieTimescale), false);
          } else if (version === 1 && offset + 20 <= boxEnd) {
            view.setBigUint64(offset + 12, BigInt(Math.round(durationSeconds * movieTimescale)), false);
          }
        }

        if (['moov', 'trak', 'mdia', 'minf', 'mvex'].includes(type)) {
          patchBoxes(offset + 8, boxEnd);
        }

        offset = boxEnd;
      }
    }

    patchBoxes(0, bytes.length);

    return new Blob([arrayBuf], { type: 'video/mp4' });
  } catch (err) {
    console.warn('Clipnu: MP4 duration patch skipped:', err);
    return blob;
  }
}
