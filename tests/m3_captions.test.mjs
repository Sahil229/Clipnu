import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function loadTsModule(relPath) {
  const fullPath = path.resolve(relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  let transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  transpiled = transpiled.replace(/import\.meta\.env/g, '({ DEV: false })');

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const base = path.dirname(fullPath);
      const resolved = path.resolve(base, specifier);
      if (fs.existsSync(resolved + '.ts')) {
        return loadTsModule(path.relative(process.cwd(), resolved + '.ts'));
      }
      if (fs.existsSync(resolved)) {
        return loadTsModule(path.relative(process.cwd(), resolved));
      }
    }
    return {};
  };

  new Function('exports', 'require', 'module', transpiled)(mod.exports, localRequire, mod);
  return mod.exports;
}

console.log('--- Clipki M3 Full AI Captions Unit & Integration Tests ---');

const segmenter = loadTsModule('src/ai/captionSegmenter.ts');
const renderer = loadTsModule('src/overlay/aiCaptionRenderer.ts');
const capabilities = loadTsModule('src/shared/capabilities.ts');

// Test 1: Word timestamp validation, sub-word merging & monotonic bounds
{
  const words = segmenter.validateAndNormalizeWords(
    [
      { text: ' Switzer', timestamp: [0.2, 0.5] },
      { text: 'land', timestamp: [0.5, 0.85] },
      { text: ' is', timestamp: [0.8, 1.0] },
      { text: '   ', timestamp: [1.0, 1.1] },
      { text: ' scenic!', timestamp: [1.05, 5.2] },
    ],
    3.0
  );

  assert.equal(words.length, 3);
  assert.equal(words[0].word, 'Switzerland');
  assert.equal(words[0].start, 0.2);
  assert.equal(words[0].end, 0.85);
  assert.equal(words[1].word, 'is');
  assert.equal(words[1].start, 0.85); // clamped to monotonic >= prev.end
  assert.equal(words[2].word, 'scenic!');
  assert.equal(words[2].end, 3.0); // clamped to maxDurationSeconds
  console.log('Test 1 (Word validation, sub-word merging & duration clamping): PASS');
}

// Test 2: Automatic segmentation (2-4 words, ~24 chars, punctuation & pause breaks)
{
  const words = [
    { word: 'Welcome', start: 0.0, end: 0.4 },
    { word: 'on', start: 0.42, end: 0.6 },
    { word: 'this', start: 0.62, end: 0.9 },
    { word: 'train.', start: 0.92, end: 1.4 },
    { word: 'Look', start: 2.1, end: 2.4 }, // >= 0.35s pause before Look
    { word: 'at', start: 2.42, end: 2.55 },
    { word: 'those', start: 2.56, end: 2.85 },
    { word: 'snowy', start: 2.86, end: 3.2 },
    { word: 'peaks', start: 3.22, end: 3.6 },
  ];
  const segments = segmenter.segmentWordsIntoCaptions(words);
  assert.ok(segments.length >= 3);
  assert.equal(segments[0].text, 'Welcome on this train.');
  assert.equal(segments[0].start, 0.0);
  assert.equal(segments[0].end, 1.4);
  for (let i = 1; i < segments.length; i++) {
    assert.ok(segments[i].start >= segments[i - 1].end, 'Segments must stay chronological');
  }
  console.log('Test 2 (Punctuation, pause & length-aware segmentation): PASS');
}

// Test 3: Active caption lookup & trim offset alignment
{
  const segments = [
    {
      text: 'Hello world',
      start: 4.0,
      end: 5.5,
      words: [
        { word: 'Hello', start: 4.0, end: 4.7 },
        { word: 'world', start: 4.8, end: 5.5 },
      ],
    },
  ];
  assert.equal(segmenter.findActiveAiCaption(segments, 3.5), null);
  assert.equal(segmenter.findActiveAiCaption(segments, 6.0), null);
  const m1 = segmenter.findActiveAiCaption(segments, 4.2);
  assert.equal(m1.activeWordIndex, 0);
  const m2 = segmenter.findActiveAiCaption(segments, 5.0);
  assert.equal(m2.activeWordIndex, 1);
  console.log('Test 3 (Timestamp interval & active-word lookup): PASS');
}

// Test 4: Responsive aspect-ratio & resolution layout calculations
{
  const l916 = renderer.computeAiCaptionLayout(1080, 1920, '9:16');
  const l2k = renderer.computeAiCaptionLayout(1440, 2560, '9:16');
  const l169 = renderer.computeAiCaptionLayout(1920, 1080, '16:9');
  const l11 = renderer.computeAiCaptionLayout(1080, 1080, '1:1');
  const l45 = renderer.computeAiCaptionLayout(1080, 1350, '4:5');

  assert.ok(l2k.fontSize > l916.fontSize);
  assert.ok(l916.bottomCenterY > 1920 * 0.78 && l916.bottomCenterY < 1920 * 0.9);
  assert.ok(l169.maxBoxWidth < 1920);
  assert.ok(l11.maxBoxWidth < 1080);
  assert.ok(l45.fontSize >= 24);
  console.log('Test 4 (Aspect-ratio & 1080p/2K layout adaptation): PASS');
}

// Test 5: Free vs Pro AI Captions capability gating
{
  assert.equal(capabilities.FREE_CAPABILITIES.canUseAiCaptions, false);
  assert.equal(capabilities.PRO_CAPABILITIES.canUseAiCaptions, true);
  const prodDefault = capabilities.resolveCapabilities({ isDev: false, devOverridePlan: 'pro' });
  assert.equal(prodDefault.canUseAiCaptions, false);
  const devPro = capabilities.resolveCapabilities({ isDev: true, devOverridePlan: 'pro' });
  assert.equal(devPro.canUseAiCaptions, true);
  console.log('Test 5 (Free/Pro AI capability gating & prod safety): PASS');
}

// Test 6: Source integration checks (composerV2, clipStorage, OverlayApp, batchExporter)
{
  const composerV2Src = fs.readFileSync(path.resolve('src/overlay/composerV2.ts'), 'utf8');
  assert.ok(composerV2Src.includes('findActiveAiCaption'));
  assert.ok(composerV2Src.includes('renderAiCaptionCanvas'));

  const storageSrc = fs.readFileSync(path.resolve('src/shared/clipStorage.ts'), 'utf8');
  assert.ok(storageSrc.includes('aiCaptions?: AiCaptionsData'));
  assert.ok(storageSrc.includes('aiCaptions: rec.aiCaptions'));

  const overlaySrc = fs.readFileSync(path.resolve('src/overlay/OverlayApp.tsx'), 'utf8');
  assert.ok(overlaySrc.includes('Generate Captions with AI'));
  assert.ok(overlaySrc.includes('handleCancelAiCaptions'));
  assert.ok(overlaySrc.includes('handleRemoveAiCaptions'));
  assert.ok(overlaySrc.includes('extractAudioPcm16k'));

  const batchSrc = fs.readFileSync(path.resolve('src/overlay/batchExporter.ts'), 'utf8');
  assert.ok(batchSrc.includes('record?.videoBlob'));
  console.log('Test 6 (composerV2 burn-in, storage, UI cancel/remove & batch compatibility): PASS');
}

// Test 7: Frame-synced preview caption timing regression check
{
  const previewSrc = fs.readFileSync(path.resolve('src/overlay/PhonePreview.tsx'), 'utf8');
  const loopStart = previewSrc.indexOf('const onFrame =');
  assert.ok(loopStart !== -1, 'PhonePreview must define onFrame playback callback');
  const loopEnd = previewSrc.indexOf('if (vid && typeof (vid as any).requestVideoFrameCallback', loopStart);
  assert.ok(loopEnd !== -1, 'PhonePreview onFrame must schedule requestVideoFrameCallback');
  const loopSlice = previewSrc.slice(loopStart, loopEnd);
  assert.ok(
    loopSlice.includes('metadata?.mediaTime') && loopSlice.includes('setCurrentTime('),
    'PhonePreview onFrame must sync currentTime from requestVideoFrameCallback mediaTime so captions do not lag on 4Hz timeupdate'
  );
  console.log('Test 7 (PhonePreview frame-synced caption timing): PASS');
}

// Test 8: Acoustic-envelope word alignment (recovers lag without arbitrary fixed offset)
{
  const sr = 16000;
  const pcm = new Float32Array(sr * 5); // 5 seconds
  // Speech burst 1: 1.00s - 1.80s, Speech burst 2: 2.40s - 3.20s
  for (let i = Math.floor(1.0 * sr); i < Math.floor(1.8 * sr); i++) {
    pcm[i] = 0.25 * Math.sin(2 * Math.PI * 220 * (i / sr));
  }
  for (let i = Math.floor(2.4 * sr); i < Math.floor(3.2 * sr); i++) {
    pcm[i] = 0.25 * Math.sin(2 * Math.PI * 260 * (i / sr));
  }

  // Case A: Already aligned words -> ~0s shift
  const alignedInput = [
    { word: 'Hello', start: 1.0, end: 1.4 },
    { word: 'world', start: 1.4, end: 1.8 },
    { word: 'test', start: 2.4, end: 3.2 },
  ];
  const resZero = segmenter.alignWordsToAcousticEnvelope(alignedInput, pcm, sr, 5);
  assert.ok(Math.abs(resZero.measuredShiftSec) <= 0.04, `Expected ~0s shift, got ${resZero.measuredShiftSec}`);

  // Case B: +0.60s lagged Whisper words -> recovers ~-0.60s shift
  const laggedInput = [
    { word: 'Hello', start: 1.6, end: 2.0 },
    { word: 'world', start: 2.0, end: 2.4 },
    { word: 'test', start: 3.0, end: 3.8 },
  ];
  const resLagged = segmenter.alignWordsToAcousticEnvelope(laggedInput, pcm, sr, 5);
  assert.ok(
    Math.abs(resLagged.measuredShiftSec + 0.6) <= 0.06,
    `Expected ~-0.60s shift, got ${resLagged.measuredShiftSec}`
  );
  assert.ok(
    Math.abs(resLagged.words[0].start - 1.0) <= 0.06,
    `Expected aligned start ~1.0s, got ${resLagged.words[0].start}`
  );

  // Case C: Non-uniform per-word residual (+0.40s on burst 1, +0.76s on burst 2)
  const nonUniform = [
    { word: 'Hello', start: 1.4, end: 1.8 },
    { word: 'world', start: 1.8, end: 2.2 },
    { word: 'test', start: 3.16, end: 3.96 },
  ];
  const resNonUniform = segmenter.alignWordsToAcousticEnvelope(nonUniform, pcm, sr, 5);
  assert.ok(
    Math.abs(resNonUniform.words[0].start - 1.0) <= 0.12 &&
      Math.abs(resNonUniform.words[2].start - 2.4) <= 0.14,
    `Expected non-uniform residuals reduced near 1.0s/2.4s, got ${resNonUniform.words[0].start}/${resNonUniform.words[2].start}`
  );

  // Case D: composerV2 passes mediaTime to drawFrame for exact frame-PTS caption burn-in
  const composerV2Src = fs.readFileSync(path.resolve('src/overlay/composerV2.ts'), 'utf8');
  assert.ok(composerV2Src.includes('drawFrame(sourceVideo, mediaTime)'));
  const overlaySrc = fs.readFileSync(path.resolve('src/overlay/OverlayApp.tsx'), 'utf8');
  assert.ok(overlaySrc.includes('alignWordsToAcousticEnvelope('));

  console.log('Test 8 (Acoustic-envelope alignment & composerV2 mediaTime burn-in): PASS');
}

// Test 9: CTC Viterbi forced alignment (+0.40s & +0.76s nonuniform lag) & fallback contracts
{
  const ctc = loadTsModule('src/ai/ctcForcedAligner.ts');
  const vocab = { '<pad>': 0, '|': 4, H: 5, I: 6, G: 7, O: 8 };
  const T = 150; // 3.00s at 20ms/frame
  const V = 10;
  const frameDur = 0.02;
  const logits = new Float32Array(T * V).fill(-5);

  // Default blank (0) high everywhere
  for (let t = 0; t < T; t++) logits[t * V + 0] = 5;

  // Word 1 ("HI") truly occurs at frames 30..45 (0.60s..0.90s)
  for (let t = 30; t < 37; t++) { logits[t * V + 0] = -2; logits[t * V + 5] = 8; } // H
  for (let t = 38; t < 45; t++) { logits[t * V + 0] = -2; logits[t * V + 6] = 8; } // I
  // Word separator at frame 55 (1.10s)
  logits[55 * V + 0] = -2; logits[55 * V + 4] = 8;
  // Word 2 ("GO") truly occurs at frames 70..90 (1.40s..1.80s)
  for (let t = 70; t < 80; t++) { logits[t * V + 0] = -2; logits[t * V + 7] = 8; } // G
  for (let t = 81; t < 90; t++) { logits[t * V + 0] = -2; logits[t * V + 8] = 8; } // O

  // Input Whisper words with +0.40s and +0.76s nonuniform lag
  const lagged = [
    { word: 'HI', start: 1.00, end: 1.30 }, // +0.40s lag vs 0.60s
    { word: 'GO', start: 2.16, end: 2.56 }, // +0.76s lag vs 1.40s
  ];
  const aligned = ctc.ctcViterbiAlignWords(lagged, logits, T, V, frameDur, vocab);
  assert.ok(Math.abs(aligned[0].start - 0.60) <= 0.04, `Expected HI ~0.60s, got ${aligned[0].start}`);
  assert.ok(Math.abs(aligned[1].start - 1.40) <= 0.04, `Expected GO ~1.40s, got ${aligned[1].start}`);
  assert.equal(aligned[0].word, 'HI');
  assert.equal(aligned[1].word, 'GO');

  // Fallback: invalid/empty logits or insufficient frames returns original words unchanged
  const fallbackEmpty = ctc.ctcViterbiAlignWords(lagged, new Float32Array(0), 0, V, frameDur, vocab);
  assert.deepEqual(fallbackEmpty, lagged);
  const fallbackShort = ctc.ctcViterbiAlignWords(lagged, logits, 3, V, frameDur, vocab);
  assert.deepEqual(fallbackShort, lagged);

  // Worker & OverlayApp fallback contract check
  const workerSrc = fs.readFileSync(path.resolve('src/ai/aiWhisperWorker.ts'), 'utf8');
  assert.ok(workerSrc.includes('onnx-community/wav2vec2-base-960h-ONNX'));
  assert.ok(workerSrc.includes('ctcViterbiAlignWords('));
  assert.ok(workerSrc.includes('ctcAligned = false'));

  const overlaySrc = fs.readFileSync(path.resolve('src/overlay/OverlayApp.tsx'), 'utf8');
  assert.ok(overlaySrc.includes('resp.ctcAligned && Array.isArray(resp.alignedWords)'));

  console.log('Test 9 (CTC Viterbi forced alignment +0.40s/+0.76s & fallback): PASS');
}
