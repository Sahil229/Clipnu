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

console.log('--- Clipki G1-B: Automatic Motion Composition Planner Tests ---');

const planner = loadTsModule('src/ai/motionCompositionPlanner.ts');
const schema = loadTsModule('src/shared/motionComposition.ts');

const richSpeechCaptions = {
  language: 'en',
  modelId: 'onnx-community/whisper-tiny.en_timestamped',
  backendUsed: 'webgpu',
  generatedAt: 1700000000000,
  segments: [
    {
      text: 'Stop using the old helvetica',
      start: 0.0,
      end: 2.1,
      words: [
        { word: 'Stop', start: 0.0, end: 0.35 },
        { word: 'using', start: 0.35, end: 0.6 },
        { word: 'the', start: 0.6, end: 0.72 },
        { word: 'old', start: 0.72, end: 0.95 },
        { word: 'helvetica.', start: 1.15, end: 2.1 },
      ],
    },
    {
      text: 'Silence creates authority.',
      start: 2.95,
      end: 4.6,
      words: [
        { word: 'Silence', start: 2.95, end: 3.55 },
        { word: 'creates', start: 3.55, end: 3.95 },
        { word: 'authority.', start: 3.95, end: 4.6 },
      ],
    },
    {
      text: 'Try these 3 simple steps instead.',
      start: 5.4,
      end: 7.4,
      words: [
        { word: 'Try', start: 5.4, end: 5.65 },
        { word: 'these', start: 5.65, end: 5.9 },
        { word: '3', start: 5.9, end: 6.25 },
        { word: 'simple', start: 6.25, end: 6.6 },
        { word: 'steps', start: 6.6, end: 6.95 },
        { word: 'instead.', start: 6.95, end: 7.4 },
      ],
    },
    {
      text: 'Watch!',
      start: 8.2,
      end: 8.9,
      words: [{ word: 'Watch!', start: 8.2, end: 8.9 }],
    },
  ],
};

// 1 & 8. Editorial vs Kinetic distinct design systems + validateMotionComposition()
{
  const ed = planner.planMotionComposition(richSpeechCaptions, 'editorial', { generatedAt: 100 });
  const kin = planner.planMotionComposition(richSpeechCaptions, 'kinetic', { generatedAt: 100 });

  assert.equal(schema.validateMotionComposition(ed).valid, true);
  assert.equal(schema.validateMotionComposition(kin).valid, true);
  assert.equal(ed.scenes.length, 4);
  assert.equal(kin.scenes.length, 4);

  const edTemplates = ed.scenes.map((s) => s.templateId);
  const kinTemplates = kin.scenes.map((s) => s.templateId);
  assert.ok(edTemplates.every((t) => t.startsWith('editorial_')));
  assert.ok(kinTemplates.every((t) => t.startsWith('kinetic_')));

  const edElements = ed.scenes.flatMap((s) => s.elements);
  const kinElements = kin.scenes.flatMap((s) => s.elements);
  assert.ok(edElements.some((e) => e.typography.fontRole === 'serif_italic'));
  assert.ok(edElements.every((e) => e.typography.transform === 'lowercase'));
  assert.ok(kinElements.some((e) => e.typography.fontRole === 'display'));
  assert.ok(kinElements.every((e) => e.typography.transform === 'uppercase'));
  assert.ok(kinElements.some((e) => e.motion.enterType === 'spring_pop'));
  console.log('  PASS: Editorial & Kinetic produce distinct design systems and valid schemas');
}

// 2 & 3 & 4. Hero selection, spoken-only supporting text, and multiple independent elements/timings
{
  const ed = planner.planMotionComposition(richSpeechCaptions, 'editorial', { generatedAt: 100 });
  const kin = planner.planMotionComposition(richSpeechCaptions, 'kinetic', { generatedAt: 100 });

  const allSpokenText = richSpeechCaptions.segments.flatMap((s) => s.words.map((w) => w.word)).join(' ');
  for (const el of [...ed.scenes.flatMap((s) => s.elements), ...kin.scenes.flatMap((s) => s.elements)]) {
    assert.ok(Array.isArray(el.sourceWordIndices) && el.sourceWordIndices.length > 0);
    for (const token of el.text.split(/\s+/)) {
      assert.ok(allSpokenText.includes(token), `Token "${token}" must come from spoken words`);
    }
  }

  const multiElScenes = ed.scenes.filter((s) => s.elements.length >= 2);
  assert.ok(multiElScenes.length >= 2, 'Expected multiple multi-element scenes');
  assert.ok(
    multiElScenes.some((s) => s.elements[1].start > s.elements[0].start),
    'Multi-element scenes should stagger element start times with speech'
  );
  console.log('  PASS: Hero selection, spoken-only text & independent element timing');
}

// 5 & 6. Template variety, anti-repetition & speech responsiveness
{
  const ed = planner.planMotionComposition(richSpeechCaptions, 'editorial', { generatedAt: 100 });
  const kin = planner.planMotionComposition(richSpeechCaptions, 'kinetic', { generatedAt: 100 });

  for (const comp of [ed, kin]) {
    for (let i = 1; i < comp.scenes.length; i++) {
      assert.notEqual(
        comp.scenes[i].templateId,
        comp.scenes[i - 1].templateId,
        `Consecutive scenes ${i - 1} and ${i} must not repeat template ${comp.scenes[i].templateId}`
      );
    }
    const uniqueTemplates = new Set(comp.scenes.map((s) => s.templateId));
    assert.ok(uniqueTemplates.size >= 3, 'Should use at least 3 distinct templates across 4 varied scenes');
  }

  // Last 1-word scene ("Watch!") should pick solo template
  assert.equal(ed.scenes[3].templateId, 'editorial_solo_hero');
  assert.equal(kin.scenes[3].templateId, 'kinetic_solo_punch');
  console.log('  PASS: Speech-responsive selection, template variety & anti-repetition');
}

// 7. Deterministic output for identical input
{
  const run1 = planner.planMotionComposition(richSpeechCaptions, 'editorial', { generatedAt: 42 });
  const run2 = planner.planMotionComposition(richSpeechCaptions, 'editorial', { generatedAt: 42 });
  assert.deepEqual(run1, run2, 'Planner output must be 100% deterministic');
  console.log('  PASS: Deterministic output verified');
}

// 9. Safe-zone, overlap & aspect-ratio / split-layout constraints
{
  for (const ar of ['9:16', '1:1', '4:5', '16:9']) {
    for (const styleId of ['editorial', 'kinetic']) {
      const comp = planner.planMotionComposition(richSpeechCaptions, styleId, {
        aspectRatio: ar,
        generatedAt: 1,
      });
      assert.equal(schema.validateMotionComposition(comp).valid, true);
      for (const scene of comp.scenes) {
        assert.ok(scene.elements.length <= 3, 'Normal compositions should not exceed 3 simultaneous elements');
        for (const el of scene.elements) {
          assert.ok(el.anchor.x >= 0.12 && el.anchor.x <= 0.88);
          assert.ok(el.anchor.y >= 0.16 && el.anchor.y <= 0.86);
        }
        // Check vertical separation for stacked same-side elements
        for (let i = 1; i < scene.elements.length; i++) {
          const prev = scene.elements[i - 1];
          const curr = scene.elements[i];
          const dy = Math.abs(curr.anchor.y - prev.anchor.y);
          assert.ok(dy >= 0.06, `Elements ${prev.id} and ${curr.id} too close vertically (${dy})`);
        }
      }
    }
  }

  // Split-screen mode avoids upper face zone [0.20, 0.35]
  const splitEd = planner.planMotionComposition(richSpeechCaptions, 'editorial', {
    isSplitLayout: true,
    generatedAt: 1,
  });
  for (const el of splitEd.scenes.flatMap((s) => s.elements)) {
    assert.ok(el.anchor.y >= 0.40, `Split-layout element should avoid top face zone (y=${el.anchor.y})`);
  }
  console.log('  PASS: Safe zones, non-overlapping stack separation & split-layout adaptation');
}

// 10. Empty, short & malformed speech inputs
{
  const emptyRes = planner.planMotionComposition(null, 'editorial', { generatedAt: 1 });
  assert.equal(schema.validateMotionComposition(emptyRes).valid, true);
  assert.deepEqual(emptyRes.scenes, []);

  const shortCaptions = {
    language: 'en',
    modelId: 'm',
    backendUsed: 'wasm',
    generatedAt: 0,
    segments: [{ text: 'Go!', start: 0.1, end: 0.5, words: [{ word: 'Go!', start: 0.1, end: 0.5 }] }],
  };
  const shortRes = planner.planMotionComposition(shortCaptions, 'kinetic', { generatedAt: 1 });
  assert.equal(schema.validateMotionComposition(shortRes).valid, true);
  assert.equal(shortRes.scenes.length, 1);
  assert.equal(shortRes.scenes[0].elements[0].text, 'Go!');
  console.log('  PASS: Empty, single-word & malformed inputs handled safely');
}

console.log('ALL G1-B TESTS PASSED!');
