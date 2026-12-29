import { sanitizeDownloadFilename } from './downloadValidation';

export interface ZipEntryInput {
  filename: string;
  data: Uint8Array;
  lastModified?: Date;
}

export interface ZipBuildOptions {
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

// Lazy-initialized IEEE 802.3 CRC32 lookup table
let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  crcTable = table;
  return table;
}

export function computeCrc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Sanitizes and deduplicates filenames within a ZIP archive.
 * e.g. "clip.mp4", "clip (2).mp4"
 */
export function deduplicateZipFilename(rawName: string, usedNames: Set<string>): string {
  const safe = sanitizeDownloadFilename(rawName, 'clipki-clip.mp4');
  const lowerSafe = safe.toLowerCase();
  if (!usedNames.has(lowerSafe)) {
    usedNames.add(lowerSafe);
    return safe;
  }

  const dotIdx = safe.lastIndexOf('.');
  const stem = dotIdx > 0 ? safe.slice(0, dotIdx) : safe;
  const ext = dotIdx > 0 ? safe.slice(dotIdx) : '';

  let counter = 2;
  while (counter < 10_000) {
    const candidate = `${stem} (${counter})${ext}`;
    const lowerCand = candidate.toLowerCase();
    if (!usedNames.has(lowerCand)) {
      usedNames.add(lowerCand);
      return candidate;
    }
    counter++;
  }

  const fallback = `${stem}-${Date.now()}${ext}`;
  usedNames.add(fallback.toLowerCase());
  return fallback;
}

/**
 * Builds PKZIP STORE-mode (method 0) parts without copying all file payloads into one contiguous buffer.
 */
export function createZipParts(
  entries: ZipEntryInput[],
  options?: ZipBuildOptions
): { parts: Uint8Array[]; totalBytes: number; filenames: string[] } {
  const encoder = new TextEncoder();
  const usedNames = new Set<string>();
  const parts: Uint8Array[] = [];
  const centralRecords: Uint8Array[] = [];
  const filenames: string[] = [];

  let offset = 0;
  let centralDirSize = 0;
  const total = entries.length;

  for (let i = 0; i < total; i++) {
    if (options?.signal?.aborted) {
      throw new DOMException('ZIP packaging aborted', 'AbortError');
    }

    const entry = entries[i];
    const uniqueName = deduplicateZipFilename(entry.filename, usedNames);
    filenames.push(uniqueName);

    const nameBytes = encoder.encode(uniqueName);
    const data = entry.data;
    const crc = computeCrc32(data);
    const size = data.length;
    const { dosTime, dosDate } = toDosTimeDate(entry.lastModified || new Date());

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lhv = new DataView(localHeader.buffer);
    lhv.setUint32(0, 0x04034b50, true); // Local file header signature
    lhv.setUint16(4, 20, true); // Version needed to extract (2.0)
    lhv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lhv.setUint16(8, 0, true); // Compression method 0 (STORE)
    lhv.setUint16(10, dosTime, true);
    lhv.setUint16(12, dosDate, true);
    lhv.setUint32(14, crc, true);
    lhv.setUint32(18, size, true); // Compressed size
    lhv.setUint32(22, size, true); // Uncompressed size
    lhv.setUint16(26, nameBytes.length, true);
    lhv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    parts.push(localHeader);
    parts.push(data);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const chv = new DataView(centralHeader.buffer);
    chv.setUint32(0, 0x02014b50, true); // Central file header signature
    chv.setUint16(4, 20, true); // Version made by
    chv.setUint16(6, 20, true); // Version needed
    chv.setUint16(8, 0x0800, true); // UTF-8 flag
    chv.setUint16(10, 0, true); // STORE
    chv.setUint16(12, dosTime, true);
    chv.setUint16(14, dosDate, true);
    chv.setUint32(16, crc, true);
    chv.setUint32(20, size, true);
    chv.setUint32(24, size, true);
    chv.setUint16(28, nameBytes.length, true);
    chv.setUint16(30, 0, true); // Extra field length
    chv.setUint16(32, 0, true); // File comment length
    chv.setUint16(34, 0, true); // Disk number start
    chv.setUint16(36, 0, true); // Internal file attributes
    chv.setUint32(38, 0, true); // External file attributes
    chv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralRecords.push(centralHeader);
    centralDirSize += centralHeader.length;
    offset += localHeader.length + size;

    options?.onProgress?.(Math.round(((i + 1) / Math.max(1, total)) * 90));
  }

  for (const cr of centralRecords) {
    parts.push(cr);
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true); // EOCD signature
  eocdView.setUint16(4, 0, true); // Disk number
  eocdView.setUint16(6, 0, true); // Central dir start disk
  eocdView.setUint16(8, total, true); // Entries on this disk
  eocdView.setUint16(10, total, true); // Total entries
  eocdView.setUint32(12, centralDirSize, true);
  eocdView.setUint32(16, offset, true); // Offset of start of central directory
  eocdView.setUint16(20, 0, true); // Comment length
  parts.push(eocd);

  options?.onProgress?.(100);

  return {
    parts,
    totalBytes: offset + centralDirSize + eocd.length,
    filenames,
  };
}

export function createZipBlob(
  entries: ZipEntryInput[],
  options?: ZipBuildOptions
): { blob: Blob; totalBytes: number; filenames: string[] } {
  const { parts, totalBytes, filenames } = createZipParts(entries, options);
  const blob = new Blob(parts as BlobPart[], { type: 'application/zip' });
  return { blob, totalBytes, filenames };
}
