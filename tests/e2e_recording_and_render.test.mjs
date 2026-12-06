// tests/e2e_recording_and_render.test.mjs
import assert from 'node:assert/strict';

// TimestampMapper mirroring src/overlay/synchronizer.ts
class TimestampMapper {
  constructor(options) {
    this.targetFps = options?.targetFps ?? 30;
    this.expectedSampleRate = options?.expectedSampleRate ?? 48000;
  }

  calculateRationalVideoPts(slot) {
    const ptsUs = Math.round((slot * 1_000_000) / this.targetFps);
    const durationUs = Math.round(1_000_000 / this.targetFps);
    return { ptsUs, durationUs };
  }

  quantizeMediaTimeToSlot(mediaTimeSeconds) {
    return Math.floor(mediaTimeSeconds * this.targetFps + 0.5);
  }
}

// Inlined EBML Duration Patcher for WebM files
async function fixWebmDuration(blob, durationSeconds) {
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

// Inlined MP4 Header Duration Patcher
async function fixMp4Duration(blob, durationSeconds) {
  if (!blob || blob.size === 0 || !durationSeconds || durationSeconds <= 0) {
    return blob;
  }
  try {
    const arrayBuf = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    const view = new DataView(arrayBuf);

    let movieTimescale = 1000;

    function patchBoxes(start, end) {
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
    return blob;
  }
}

console.log('--- Running Clipnu E2E Recording & Render Continuity Tests ---');

// Test 1: Timestamp continuity across jittered frames
console.log('Test 1: Timestamp continuity across jittered frames...');
const mapper = new TimestampMapper({ targetFps: 30, expectedSampleRate: 48000 });
let lastEncodedSlot = -1;
const encodedSlots = [];

const simulatedMediaTimes = [0.0, 0.033, 0.075, 0.110, 0.133, 0.205, 0.233];

for (const time of simulatedMediaTimes) {
  const targetSlot = mapper.quantizeMediaTimeToSlot(time);
  if (targetSlot > lastEncodedSlot) {
    for (let slot = lastEncodedSlot + 1; slot <= targetSlot; slot++) {
      encodedSlots.push(slot);
    }
    lastEncodedSlot = targetSlot;
  }
}

for (let i = 0; i < encodedSlots.length; i++) {
  assert.strictEqual(encodedSlots[i], i, `Expected slot ${i} but got ${encodedSlots[i]}`);
}
console.log(`  -> PASS: All ${encodedSlots.length} slots emitted sequentially without holes (0 to ${encodedSlots.length - 1})`);

// Test 2: Rational PTS strictly monotonic
console.log('Test 2: Rational PTS strictly monotonic...');
for (let i = 0; i < encodedSlots.length; i++) {
  const { ptsUs, durationUs } = mapper.calculateRationalVideoPts(encodedSlots[i]);
  assert.strictEqual(durationUs, 33333);
  const expectedPts = Math.round((i * 1_000_000) / 30);
  assert.strictEqual(ptsUs, expectedPts);
}
console.log('  -> PASS: All PTS timestamps rational and strictly monotonic');

// Test 3: WebM EBML duration patcher
console.log('Test 3: WebM duration patching...');
const fakeWebmHeader = new Uint8Array([
  0x1A, 0x45, 0xDF, 0xA3, 0x01, 0x00, 0x00, 0x00,
  0x44, 0x89, 0x84, 0x00, 0x00, 0x00, 0x00, 0x00
]);
const fakeBlob = new Blob([fakeWebmHeader], { type: 'video/webm' });
const patchedBlob = await fixWebmDuration(fakeBlob, 12.5);
assert.strictEqual(patchedBlob.type, 'video/webm');
const buf = await patchedBlob.arrayBuffer();
const view = new DataView(buf);
const patchedMs = view.getFloat32(11, false);
assert.strictEqual(patchedMs, 12500, `Expected 12500ms but got ${patchedMs}`);
console.log(`  -> PASS: WebM duration patched correctly to ${patchedMs}ms`);

// Test 4: MP4 mvhd duration patcher
console.log('Test 4: MP4 mvhd box duration patching...');
const fakeMp4 = new Uint8Array(48);
const mp4View = new DataView(fakeMp4.buffer);
mp4View.setUint32(0, 48, false);
fakeMp4[4] = 'm'.charCodeAt(0);
fakeMp4[5] = 'v'.charCodeAt(0);
fakeMp4[6] = 'h'.charCodeAt(0);
fakeMp4[7] = 'd'.charCodeAt(0);
fakeMp4[8] = 0;
mp4View.setUint32(20, 1000, false);
mp4View.setUint32(24, 0, false);

const mp4Blob = new Blob([fakeMp4], { type: 'video/mp4' });
const patchedMp4 = await fixMp4Duration(mp4Blob, 8.2);
const mp4Buf = await patchedMp4.arrayBuffer();
const patchedMp4View = new DataView(mp4Buf);
const patchedDur = patchedMp4View.getUint32(24, false);
assert.strictEqual(patchedDur, 8200, `Expected 8200ms but got ${patchedDur}`);
console.log(`  -> PASS: MP4 mvhd duration patched correctly to ${patchedDur} units`);

// Test 5: Reconstructing Blob from Chrome IPC DataURL transfer
console.log('Test 5: Blob reconstruction from DataURL transfer...');
const testBytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
const base64Str = Buffer.from(testBytes).toString('base64');
const dataUrl = `data:video/webm;codecs=vp9;base64,${base64Str}`;

// Mimic extractBlobFromTransfer
const commaIdx = dataUrl.lastIndexOf(',');
const pureBase64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
const decodedBuf = Buffer.from(pureBase64, 'base64');
const reconstructedBlob = new Blob([decodedBuf], { type: 'video/webm' });

assert.strictEqual(reconstructedBlob.size, 16);
assert.strictEqual(reconstructedBlob.type, 'video/webm');
console.log(`  -> PASS: Reconstructed blob size ${reconstructedBlob.size} bytes from dataUrl`);

// Test 6: Direct Video Element Crop Calculation vs Tab Capture
console.log('Test 6: Direct Video Element crop calculation vs Tab Capture...');

function calculateCrop(frame, dw, dh, vW, vH, isDirectElement = false) {
  if (!frame) return null;
  let sx = frame.normalized.x * vW;
  let sy = frame.normalized.y * vH;
  let sw = frame.normalized.width * vW;
  let sh = frame.normalized.height * vH;

  if (!isDirectElement && frame.contentBounds && frame.viewport && frame.viewport.width > 0) {
    const scaleX = vW / frame.viewport.width;
    const scaleY = vH / frame.viewport.height;
    const videoX = frame.contentBounds.left * scaleX;
    const videoY = frame.contentBounds.top * scaleY;
    const videoW = frame.contentBounds.width * scaleX;
    const videoH = frame.contentBounds.height * scaleY;

    sx = Math.max(0, videoX + frame.normalized.x * videoW);
    sy = Math.max(0, videoY + frame.normalized.y * videoH);
    sw = Math.min(vW - sx, frame.normalized.width * videoW);
    sh = Math.min(vH - sy, frame.normalized.height * videoH);
  }

  const borderInsetX = 1;
  const borderInsetY = 1;
  sx = Math.min(vW - 10, sx + borderInsetX);
  sy = Math.min(vH - 10, sy + borderInsetY);
  sw = Math.max(10, sw - borderInsetX * 2);
  sh = Math.max(10, sh - borderInsetY * 2);

  return { sx, sy, sw, sh };
}

const mockFrame = {
  normalized: { x: 0.2, y: 0.1, width: 0.6, height: 0.4 },
  contentBounds: { left: 100, top: 50, width: 800, height: 450 },
  viewport: { width: 1000, height: 600 }
};

// 1. Direct Video Element mode: (0,0) is video surface, completely ignores viewport/tab offset
const directCrop = calculateCrop(mockFrame, 1080, 960, 1920, 1080, true);
assert.strictEqual(Math.round(directCrop.sx), Math.round(0.2 * 1920 + 1));
assert.strictEqual(Math.round(directCrop.sy), Math.round(0.1 * 1080 + 1));
console.log(`  -> PASS: Direct capture maps directly to video element coordinates (sx=${directCrop.sx}, sy=${directCrop.sy})`);

// 2. Tab Capture mode: offsets using contentBounds in viewport
const tabCrop = calculateCrop(mockFrame, 1080, 960, 1920, 1080, false);
assert.notStrictEqual(tabCrop.sx, directCrop.sx);
console.log(`  -> PASS: Fallback tab capture correctly applies viewport offset math (sx=${tabCrop.sx}, sy=${tabCrop.sy})`);

console.log('--- ALL CONTINUITY & VERIFICATION TESTS PASSED ---');
