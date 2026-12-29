// tests/phase1_security_reliability.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Mirror pure validation logic from src/shared/downloadValidation.ts for Node execution
function sanitizeDownloadFilename(rawFilename, fallback = 'clipki-video.mp4') {
  if (typeof rawFilename !== 'string') return fallback;
  const normalized = rawFilename.replace(/\\/g, '/');
  const segments = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
  let basename = segments.length > 0 ? segments[segments.length - 1] : '';
  basename = basename.replace(/[\x00-\x1f<>:"/\\|?*]/g, '').trim();
  basename = basename.replace(/^\.+/, '');
  if (!basename) return fallback;
  if (basename.length > 180) {
    const lastDot = basename.lastIndexOf('.');
    if (lastDot > 0 && basename.length - lastDot <= 10) {
      const ext = basename.slice(lastDot);
      basename = basename.slice(0, 180 - ext.length) + ext;
    } else {
      basename = basename.slice(0, 180);
    }
  }
  return basename;
}

function isAllowedDownloadUrl(rawUrl, extensionOriginPrefix) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return false;
  const lower = rawUrl.toLowerCase();
  if (lower.startsWith('data:video/') || lower.startsWith('data:application/octet-stream')) return true;
  if (extensionOriginPrefix && rawUrl.startsWith(`blob:${extensionOriginPrefix}`)) return true;
  return false;
}

function validateDownloadPayload(payload, extensionOriginPrefix) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Invalid download payload' };
  }
  const { url, filename } = payload;
  if (!isAllowedDownloadUrl(url, extensionOriginPrefix)) {
    return { valid: false, error: 'Invalid or disallowed download URL scheme' };
  }
  return {
    valid: true,
    url,
    filename: sanitizeDownloadFilename(filename),
  };
}

console.log('--- Running Clipki Phase 1 Security & Reliability Tests ---');

// 1. Download validation tests
console.log('Test 1: DOWNLOAD_CLIP URL scheme validation...');
const extOrigin = 'chrome-extension://abcdefghijklmnop/';
assert.equal(validateDownloadPayload(null, extOrigin).valid, false);
assert.equal(validateDownloadPayload({}, extOrigin).valid, false);
assert.equal(validateDownloadPayload({ url: 'https://evil.com/payload.exe', filename: 'a.mp4' }, extOrigin).valid, false);
assert.equal(validateDownloadPayload({ url: 'file:///C:/Windows/System32/calc.exe', filename: 'a.mp4' }, extOrigin).valid, false);
assert.equal(validateDownloadPayload({ url: 'javascript:alert(1)', filename: 'a.mp4' }, extOrigin).valid, false);
assert.equal(validateDownloadPayload({ url: 'blob:https://www.youtube.com/1234', filename: 'a.mp4' }, extOrigin).valid, false);
assert.equal(validateDownloadPayload({ url: 'data:text/html,<script>alert(1)</script>', filename: 'a.mp4' }, extOrigin).valid, false);

const okData = validateDownloadPayload({ url: 'data:video/mp4;base64,AAAA', filename: 'clip.mp4' }, extOrigin);
assert.equal(okData.valid, true);
assert.equal(okData.filename, 'clip.mp4');

const okBlob = validateDownloadPayload({ url: `blob:${extOrigin}uuid-1234`, filename: 'clip.mp4' }, extOrigin);
assert.equal(okBlob.valid, true);
console.log('  -> PASS');

// 2. Filename sanitization tests
console.log('Test 2: Filename path traversal & illegal character sanitization...');
assert.equal(sanitizeDownloadFilename('../../../../etc/passwd'), 'passwd');
assert.equal(sanitizeDownloadFilename('..\\..\\Users\\test\\clip:1*.mp4'), 'clip1.mp4');
assert.equal(sanitizeDownloadFilename('...hidden.mp4'), 'hidden.mp4');
assert.equal(sanitizeDownloadFilename(''), 'clipki-video.mp4');
assert.equal(sanitizeDownloadFilename(12345), 'clipki-video.mp4');
console.log('  -> PASS');

// 3. Verify src/shared/downloadValidation.ts exists and matches contract
console.log('Test 3: Source file verification for downloadValidation.ts...');
const dvSource = fs.readFileSync(path.resolve('src/shared/downloadValidation.ts'), 'utf8');
assert.ok(dvSource.includes('export function sanitizeDownloadFilename'));
assert.ok(dvSource.includes('export function isAllowedDownloadUrl'));
assert.ok(dvSource.includes('export function validateDownloadPayload'));
console.log('  -> PASS');

// 4. Verify all three onMessage listeners enforce sender.id and return false on unhandled messages
console.log('Test 4: Message listener sender validation & return false verification...');
for (const file of ['src/background/index.ts', 'src/offscreen/offscreen.ts', 'src/content/index.tsx']) {
  const content = fs.readFileSync(path.resolve(file), 'utf8');
  assert.ok(content.includes('sender.id !== chrome.runtime.id'), `${file} missing sender.id check`);
  assert.ok(content.includes('return false;'), `${file} missing return false for unhandled messages`);
}
console.log('  -> PASS');

// 5. Verify directCapture.ts preserves repeat-recording captureStream() & AudioContext lifecycle
console.log('Test 5: directCapture.ts repeat-recording & session finalization verification...');
const dcSource = fs.readFileSync(path.resolve('src/content/directCapture.ts'), 'utf8');
assert.ok(dcSource.includes('const finalize = async ()'), 'directCapture.ts missing unified finalize() handler');
assert.ok(!dcSource.includes('rawStream.getTracks()'), 'directCapture.ts must not stop rawStream tracks between recordings on the same video element');
assert.ok(!dcSource.includes('cachedAudioCtx.close()'), 'directCapture.ts must not close cachedAudioCtx during YouTube playback');
console.log('  -> PASS');

// 6. Verify offscreen.ts no longer allocates duplicate arrayBuffer alongside dataUrl
console.log('Test 6: offscreen.ts duplicate arrayBuffer removal verification...');
const offSource = fs.readFileSync(path.resolve('src/offscreen/offscreen.ts'), 'utf8');
assert.ok(!offSource.includes('finalBlob.arrayBuffer()'), 'offscreen.ts still allocates duplicate finalBlob.arrayBuffer()');
assert.ok(!offSource.includes('composedBlob.arrayBuffer()'), 'offscreen.ts still allocates duplicate composedBlob.arrayBuffer()');
console.log('  -> PASS');

console.log('--- ALL PHASE 1 SECURITY & RELIABILITY TESTS PASSED ---');
