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

console.log('--- Clipki G1-A: Motion Composition Schema & Speech Intelligence Tests ---');

const schema = loadTsModule('src/shared/motionComposition.ts');
const speech = loadTsModule('src/ai/speechIntelligence.ts');

// 1. Composition schema validity & JSON serializability
{
  const validComposition = {
    schemaVersion: 1,
    styleId: 'editorial',
    generatedAt: 1700000000000,
    sourceLanguage: 'en',
    scenes: [
      {
        id: 'scene_0',
        templateId: 'eyebrow_plus_hero',
        start: 0.0,
        end: 2.2,
        elements: [
          {
            id: 'el_0',
            text: 'stop using',
            role: 'support',
            start: 0.0,
            end: 2.2,
            anchor: { x: 0.5, y: 0.44, align: 'center' },
            typography: {
              fontRole: 'sans',
              weight: 500,
              scaleMultiplier: 0.72,
              transform: 'lowercase',
              color: '#FAF7F2',
            },
            motion: {
              enterType: 'fade_drift',
              enterDurationMs: 150,
              exitType: 'fade',
              exitDurationMs: 100,
              scaleFrom: 0.98,
              scalePeak: 1.0,
              scaleTo: 1.0,
              translateXRatio: 0,
              translateYRatio: 0.1,
              rotationDeg: 0,
              opacityFrom: 0,
              opacityTo: 1,
            },
            layer: 'front',
            sourceWordIndices: [0, 1],
          },
          {
            id: 'el_1',
            text: 'helvetica',
            role: 'hero',
            start: 0.45,
            end: 2.2,
            anchor: { x: 0.5, y: 0.54, align: 'center' },
            typography: {
              fontRole: 'serif_italic',
              weight: 600,
              scaleMultiplier: 1.85,
              transform: 'lowercase',
              color: '#FFD600',
            },
            motion: {
              enterType: 'fade_drift',
              enterDurationMs: 150,
              exitType: 'fade',
              exitDurationMs: 100,
              scaleFrom: 0.95,
              scalePeak: 1.0,
              scaleTo: 1.0,
              translateXRatio: 0,
              translateYRatio: 0.12,
              rotationDeg: 0,
              opacityFrom: 0,
              opacityTo: 1,
            },
            layer: 'behind_subject',
            sourceWordIndices: [2],
          },
        ],
        cameraAction: {
          type: 'none',
          scaleTo: 1.0,
          triggerTime: 0,
          durationMs: 0,
        },
      },
    ],
  };

  const roundTripped = JSON.parse(JSON.stringify(validComposition));
  const res = schema.validateMotionComposition(roundTripped);
  assert.equal(res.valid, true, `Expected valid composition, got errors: ${res.errors.join(', ')}`);
  console.log('  PASS: Composition schema validity & JSON serializability');
}

// 2. Timestamp consistency & schema error detection
{
  const invalidComposition = {
    schemaVersion: 2,
    styleId: 'unknown',
    generatedAt: 1,
    scenes: [
      {
        id: 's0',
        templateId: 't0',
        start: 1.0,
        end: 2.0,
        elements: [
          {
            id: 'e_oob',
            text: 'oops',
            role: 'hero',
            start: 0.5, // before scene.start
            end: 2.5,   // after scene.end
            anchor: { x: 1.5, y: 0.5, align: 'center' },
            typography: { fontRole: 'sans', weight: 700, scaleMultiplier: 1, transform: 'none', color: '#fff' },
            motion: {
              enterType: 'fade_drift',
              enterDurationMs: 100,
              exitType: 'fade',
              exitDurationMs: 100,
              scaleFrom: 1,
              scalePeak: 1,
              scaleTo: 1,
              translateXRatio: 0,
              translateYRatio: 0,
              rotationDeg: 0,
              opacityFrom: 0,
              opacityTo: 1,
            },
            layer: 'invalid_layer',
          },
        ],
      },
    ],
  };

  const res = schema.validateMotionComposition(invalidComposition);
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 4, 'Should catch schemaVersion, styleId, timestamp bounds, anchor, and layer');
  console.log('  PASS: Timestamp consistency & invalid schema rejection');
}

// 3. Word emphasis scoring (prosody + lexical importance)
{
  const captions = {
    language: 'en',
    modelId: 'onnx-community/whisper-tiny.en_timestamped',
    backendUsed: 'webgpu',
    generatedAt: 1700000000000,
    segments: [
      {
        text: 'Stop using the old 10x',
        start: 0.0,
        end: 2.0,
        words: [
          { word: 'Stop', start: 0.0, end: 0.35 },
          { word: 'using', start: 0.35, end: 0.55 },
          { word: 'the', start: 0.55, end: 0.68 },
          { word: 'old', start: 0.68, end: 0.85 },
          { word: '10x', start: 1.15, end: 1.75 }, // stretched + paused before
        ],
      },
    ],
  };

  const analysis = speech.analyzeSpeechForMotion(captions);
  const stopW = analysis.words.find((w) => w.cleanWord === 'stop');
  const theW = analysis.words.find((w) => w.cleanWord === 'the');
  const metricW = analysis.words.find((w) => w.cleanWord === '10x');

  assert.ok(stopW.emphasisScore > theW.emphasisScore, 'Contrast word "Stop" should outscore stopword "the"');
  assert.ok(metricW.emphasisScore > theW.emphasisScore, 'Numeric/stretched word "10x" should outscore stopword "the"');
  assert.equal(theW.suggestedRole, 'support');
  assert.equal(metricW.suggestedRole, 'hero');
  console.log('  PASS: Word emphasis scoring');
}

// 4 & 5 & 6. Phrase boundaries, related phrase grouping, and short pause vs long pause transitions
{
  const multiThoughtCaptions = {
    language: 'en',
    modelId: 'onnx-community/whisper-tiny.en_timestamped',
    backendUsed: 'webgpu',
    generatedAt: 1700000000000,
    segments: [
      {
        // Two related clauses separated by a comma + short 0.15s pause -> should stay in 1 composition unit
        text: 'When you pause, people actually listen.',
        start: 0.0,
        end: 2.2,
        words: [
          { word: 'When', start: 0.0, end: 0.2 },
          { word: 'you', start: 0.2, end: 0.35 },
          { word: 'pause,', start: 0.35, end: 0.75 },
          { word: 'people', start: 0.90, end: 1.2 },
          { word: 'actually', start: 1.2, end: 1.6 },
          { word: 'listen.', start: 1.6, end: 2.2 },
        ],
      },
      {
        // Long breath pause (0.85s) -> MUST trigger a new composition unit
        text: 'Silence creates authority.',
        start: 3.05,
        end: 4.5,
        words: [
          { word: 'Silence', start: 3.05, end: 3.55 },
          { word: 'creates', start: 3.55, end: 3.9 },
          { word: 'authority.', start: 3.9, end: 4.5 },
        ],
      },
    ],
  };

  const frozen = structuredClone(multiThoughtCaptions);
  Object.freeze(frozen);
  Object.freeze(frozen.segments);
  for (const s of frozen.segments) {
    Object.freeze(s);
    Object.freeze(s.words);
    s.words.forEach((w) => Object.freeze(w));
  }
  const snapshot = JSON.stringify(frozen);

  const analysis = speech.analyzeSpeechForMotion(frozen);
  assert.equal(JSON.stringify(frozen), snapshot, 'analyzeSpeechForMotion must never mutate input');

  assert.equal(analysis.phrases.length, 3, 'Should detect 3 prosodic phrases (comma + 2 sentences)');
  assert.equal(analysis.compositionUnits.length, 2, 'Comma-separated related phrases should group into 1 unit; 0.85s pause starts unit 2');
  assert.equal(analysis.compositionUnits[0].transitionReason, 'initial');
  assert.equal(analysis.compositionUnits[1].transitionReason, 'long_pause');
  assert.ok(analysis.compositionUnits[0].heroWords.length >= 1);
  assert.ok(analysis.compositionUnits[1].heroWords.some((w) => w.cleanWord === 'silence' || w.cleanWord === 'authority'));
  console.log('  PASS: Phrase boundaries, related phrase grouping & long-pause transitions');
}

// 7. Empty and malformed transcription inputs
{
  const empty1 = speech.analyzeSpeechForMotion(null);
  assert.deepEqual(empty1.words, []);
  assert.deepEqual(empty1.phrases, []);
  assert.deepEqual(empty1.compositionUnits, []);

  const malformed = speech.analyzeSpeechForMotion({
    language: 'en',
    modelId: 'm',
    backendUsed: 'wasm',
    generatedAt: 0,
    segments: [
      {
        text: 'bad',
        start: 0,
        end: 1,
        words: [
          { word: '   ', start: 0, end: 0.2 },
          { word: 'badTs', start: Number.NaN, end: 0.5 },
        ],
      },
    ],
  });
  assert.deepEqual(malformed.words, []);
  assert.deepEqual(malformed.compositionUnits, []);
  console.log('  PASS: Empty and malformed transcription inputs handled safely');
}

// 8. Focused validation checks (uniqueness, ordering, roles/animations, ranges, sourceWordIndices, tight containment)
{
  const makeBaseElement = (id, overrides = {}) => ({
    id,
    text: 'hello',
    role: 'hero',
    start: 0.0,
    end: 1.0,
    anchor: { x: 0.5, y: 0.5, align: 'center' },
    typography: {
      fontRole: 'sans',
      weight: 700,
      scaleMultiplier: 1.2,
      transform: 'none',
      color: '#FFFFFF',
    },
    motion: {
      enterType: 'fade_drift',
      enterDurationMs: 120,
      exitType: 'fade',
      exitDurationMs: 100,
      scaleFrom: 0.9,
      scalePeak: 1.0,
      scaleTo: 1.0,
      translateXRatio: 0,
      translateYRatio: 0.1,
      rotationDeg: 0,
      opacityFrom: 0,
      opacityTo: 1,
    },
    layer: 'front',
    sourceWordIndices: [0],
    ...overrides,
  });

  // Duplicate IDs & out-of-order scenes
  const dupAndOrder = {
    schemaVersion: 1,
    styleId: 'kinetic',
    generatedAt: 100,
    scenes: [
      { id: 's1', templateId: 't1', start: 2.0, end: 3.0, elements: [makeBaseElement('e1', { start: 2.0, end: 3.0 })] },
      { id: 's1', templateId: 't1', start: 1.0, end: 2.0, elements: [makeBaseElement('e1', { start: 1.0, end: 2.0 })] },
    ],
  };
  const rDup = schema.validateMotionComposition(dupAndOrder);
  assert.equal(rDup.valid, false);
  assert.ok(rDup.errors.some((e) => e.includes('Duplicate scene id')));
  assert.ok(rDup.errors.some((e) => e.includes('Duplicate element id')));
  assert.ok(rDup.errors.some((e) => e.includes('precedes previous scene start')));

  // Unsupported role, animation type, out-of-range typography/motion, negative sourceWordIndices, tight containment
  const badProps = {
    schemaVersion: 1,
    styleId: 'editorial',
    generatedAt: 100,
    scenes: [
      {
        id: 's0',
        templateId: 't0',
        start: 0.0,
        end: 1.0,
        elements: [
          makeBaseElement('e_bad', {
            role: 'banner',
            start: -0.0005,
            end: 1.0005,
            typography: { fontRole: 'sans', weight: 50, scaleMultiplier: 0, transform: 'none', color: '   ' },
            motion: {
              enterType: 'spin_wildly',
              enterDurationMs: -10,
              exitType: 'fade',
              exitDurationMs: 100,
              scaleFrom: -1,
              scalePeak: 1,
              scaleTo: 1,
              translateXRatio: 0,
              translateYRatio: 0,
              rotationDeg: 250,
              opacityFrom: 0,
              opacityTo: 1.5,
            },
            sourceWordIndices: [-1, 1.5],
          }),
        ],
      },
    ],
  };
  const rBad = schema.validateMotionComposition(badProps);
  assert.equal(rBad.valid, false);
  assert.ok(rBad.errors.some((e) => e.includes('unsupported role')));
  assert.ok(rBad.errors.some((e) => e.includes('exceed scene bounds')));
  assert.ok(rBad.errors.some((e) => e.includes('invalid typography')));
  assert.ok(rBad.errors.some((e) => e.includes('invalid motion')));
  assert.ok(rBad.errors.some((e) => e.includes('invalid sourceWordIndices')));

  console.log('  PASS: Focused validation checks (uniqueness, ordering, roles, ranges, sourceWordIndices, containment)');
}

console.log('ALL G1-A TESTS PASSED!');
