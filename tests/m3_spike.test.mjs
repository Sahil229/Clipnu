// tests/m3_spike.test.mjs
// Run via: node tests/m3_spike.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const ROOT = process.cwd();

const tsModuleCache = new Map();

function createTsRequire(fromDir) {
  return (id) => {
    if (id.startsWith('.')) {
      const candidateTs = path.resolve(fromDir, id.endsWith('.ts') ? id : `${id}.ts`);
      if (fs.existsSync(candidateTs)) {
        return loadTsModule(path.relative(ROOT, candidateTs));
      }
    }
    return require(id);
  };
}

function loadTsModule(relPath) {
  const absPath = path.resolve(ROOT, relPath);
  if (tsModuleCache.has(absPath)) {
    return tsModuleCache.get(absPath).exports;
  }
  const source = fs.readFileSync(absPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: absPath,
  }).outputText;

  const mod = { exports: {} };
  tsModuleCache.set(absPath, mod);
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', transpiled);
  fn(mod.exports, createTsRequire(path.dirname(absPath)), mod, absPath, path.dirname(absPath));
  return mod.exports;
}

console.log('--- Clipki M3-Spike Unit & Bundle Verification Tests ---');

// Test 1: audioExtractor.ts 16 kHz mono mixdown & resampling
{
  const audioExt = loadTsModule('src/ai/audioExtractor.ts');
  assert.equal(audioExt.WHISPER_SAMPLE_RATE, 16000);

  // 1 second of 48 kHz stereo (left=0.8, right=0.2 -> mono=0.5)
  const left = new Float32Array(48000).fill(0.8);
  const right = new Float32Array(48000).fill(0.2);
  const resampled = audioExt.resampleTo16kMono([left, right], 48000);

  assert.equal(resampled.length, 16000);
  assert.ok(Math.abs(resampled[0] - 0.5) < 1e-4);
  assert.ok(Math.abs(resampled[15999] - 0.5) < 1e-4);

  // Empty input
  assert.equal(audioExt.resampleTo16kMono([], 48000).length, 0);
  console.log('Test 1 (audioExtractor 48kHz stereo -> 16kHz mono PCM): PASS');
}

// Test 2: MV3 CSP & dist/ ORT WASM bundle verification
{
  const manifest = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'manifest.json'), 'utf8'));
  const csp = manifest.content_security_policy?.extension_pages || '';
  assert.ok(csp.includes("'wasm-unsafe-eval'"), 'MV3 extension_pages CSP must include wasm-unsafe-eval');

  const distOrtDir = path.resolve(ROOT, 'dist/assets/ort');
  assert.ok(fs.existsSync(distOrtDir), 'dist/assets/ort must exist after build');

  for (const fname of [
    'ort-wasm-simd-threaded.asyncify.wasm',
    'ort-wasm-simd-threaded.asyncify.mjs',
    'ort-wasm-simd-threaded.jsep.wasm',
    'ort-wasm-simd-threaded.jsep.mjs',
  ]) {
    assert.ok(fs.existsSync(path.join(distOrtDir, fname)), `${fname} must be bundled locally`);
  }

  const wasmSize = fs.statSync(path.join(distOrtDir, 'ort-wasm-simd-threaded.asyncify.wasm')).size;
  const mjsSize = fs.statSync(path.join(distOrtDir, 'ort-wasm-simd-threaded.asyncify.mjs')).size;
  console.log(
    `Test 2 (MV3 CSP & local ORT runtime bundle: asyncify.wasm=${(wasmSize / (1024 * 1024)).toFixed(2)} MB, asyncify.mjs=${(mjsSize / 1024).toFixed(1)} KB): PASS`
  );
}

// Test 3: Protected files untouched check (offscreen.ts has no AI_SPIKE code)
{
  const offscreenSrc = fs.readFileSync(path.resolve(ROOT, 'src/offscreen/offscreen.ts'), 'utf8');
  assert.equal(offscreenSrc.includes('AI_SPIKE'), false);
  const offscreenHtml = fs.readFileSync(path.resolve(ROOT, 'src/offscreen/index.html'), 'utf8');
  assert.ok(offscreenHtml.includes('aiOffscreen.ts'), 'offscreen/index.html must load aiOffscreen.ts');
  console.log('Test 3 (offscreen.ts isolated & untouched): PASS');
}

// Test 4: aiOffscreen.ts message listener calls sendResponse exactly once on success, error & cancel
{
  const aiOffscreenPath = path.resolve(ROOT, 'src/offscreen/aiOffscreen.ts');
  let src = fs.readFileSync(aiOffscreenPath, 'utf8');
  src = src.replace(/import AiWhisperWorker from '\.\.\/ai\/aiWhisperWorker\?worker';/, 'const AiWhisperWorker = globalThis.__MockAiWhisperWorker;');

  const transpiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: aiOffscreenPath,
  }).outputText;

  let registeredListener = null;
  let workerBehavior = 'success';
  let lastPostedPayload = null;
  globalThis.__MockAiWhisperWorker = class MockWorker {
    postMessage(payload) {
      lastPostedPayload = payload;
      setTimeout(() => {
        if (workerBehavior === 'success') {
          this.onmessage?.({ data: { type: 'RESULT', ok: true, text: 'hello world', chunks: [] } });
        } else if (workerBehavior === 'error') {
          this.onerror?.({ message: 'Mock worker crash' });
        }
      }, 5);
    }
    terminate() {}
  };
  globalThis.chrome = {
    runtime: {
      id: 'test-ext-id',
      getURL: (p) => `chrome-extension://test-ext-id/${p}`,
      onMessage: { addListener: (fn) => { registeredListener = fn; } },
      sendMessage: async () => ({}),
    },
  };

  const mod = { exports: {} };
  new Function('exports', 'require', 'module', transpiled)(mod.exports, createTsRequire(path.dirname(aiOffscreenPath)), mod);
  assert.equal(typeof registeredListener, 'function');

  // 4.0 Content-script (sender.tab defined) messages MUST be ignored by aiOffscreen.ts
  let tabIgnoredCalled = false;
  const tabRet = registeredListener(
    { type: 'AI_SPIKE_TRANSCRIBE', payload: { pcm: [0.1, 0.2] } },
    { id: 'test-ext-id', tab: { id: 123 } },
    () => { tabIgnoredCalled = true; }
  );
  assert.equal(tabRet, false);
  assert.equal(tabIgnoredCalled, false);

  // 4a. Success path
  const okResp = await new Promise((resolve) => {
    let count = 0;
    const ret = registeredListener(
      { type: 'AI_SPIKE_TRANSCRIBE', payload: { pcm: [0.1, 0.2], preferredDevice: 'wasm' } },
      { id: 'test-ext-id' },
      (r) => { count++; assert.equal(count, 1); resolve(r); }
    );
    assert.equal(ret, true);
  });
  assert.equal(okResp.ok, true);
  assert.equal(okResp.text, 'hello world');
  assert.equal(lastPostedPayload.ortBaseUrl, 'chrome-extension://test-ext-id/assets/ort/');

  // 4b. Worker error path
  workerBehavior = 'error';
  const errResp = await new Promise((resolve) => {
    let count = 0;
    const ret = registeredListener(
      { type: 'AI_SPIKE_TRANSCRIBE', payload: { pcm: [0.1, 0.2] } },
      { id: 'test-ext-id' },
      (r) => { count++; assert.equal(count, 1); resolve(r); }
    );
    assert.equal(ret, true);
  });
  assert.equal(errResp.ok, false);
  assert.ok(errResp.error.includes('Mock worker crash'));

  // 4c. Duplicate request while active must NOT cancel the active worker
  workerBehavior = 'hang';
  const pendingTranscribe = new Promise((resolve) => {
    const ret = registeredListener(
      { type: 'AI_SPIKE_TRANSCRIBE', payload: { pcm: [0.1, 0.2] } },
      { id: 'test-ext-id' },
      resolve
    );
    assert.equal(ret, true);
  });
  const dupResp = await new Promise((resolve) => {
    registeredListener(
      { type: 'AI_SPIKE_TRANSCRIBE', payload: { pcm: [0.1, 0.2] } },
      { id: 'test-ext-id' },
      resolve
    );
  });
  assert.equal(dupResp.ok, false);
  assert.equal(dupResp.cancelled, false);
  assert.ok(dupResp.error.includes('already in progress'));

  // 4d. Explicit user cancellation path (resolves both pending transcribe and cancel requests)
  let cancelResp = null;
  const cancelRet = registeredListener(
    { type: 'AI_SPIKE_CANCEL' },
    { id: 'test-ext-id' },
    (r) => { cancelResp = r; }
  );
  assert.equal(cancelRet, false);
  assert.equal(cancelResp.cancelled, true);
  const cancelledTranscribe = await pendingTranscribe;
  assert.equal(cancelledTranscribe.cancelled, true);
  assert.equal(cancelledTranscribe.cancelReason, 'user');

  delete globalThis.__MockAiWhisperWorker;
  delete globalThis.chrome;
  console.log('Test 4 (aiOffscreen.ts sendResponse exactly-once on success, error & cancel): PASS');
}

// Test 5: aiWhisperWorker.ts uses timestamped Whisper export for word-level timestamps
{
  const workerSrc = fs.readFileSync(path.resolve('src/ai/aiWhisperWorker.ts'), 'utf8');
  assert.ok(
    workerSrc.includes("const MODEL_ID = 'onnx-community/whisper-tiny.en_timestamped';"),
    'aiWhisperWorker.ts must use onnx-community/whisper-tiny.en_timestamped for cross-attention word timestamps'
  );
  assert.ok(
    workerSrc.includes("return_timestamps: 'word'") || workerSrc.includes("return_timestamps: skipCtc ? true : 'word'"),
    'aiWhisperWorker.ts must request word-level timestamps'
  );
  console.log('Test 5 (aiWhisperWorker.ts timestamped model & word timestamps config): PASS');
}
