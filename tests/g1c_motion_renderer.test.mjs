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

function createMockCanvasContext() {
  const calls = {
    saveCount: 0,
    restoreCount: 0,
    fillText: [],
    strokeText: [],
    pillFills: 0,
    rotations: [],
    scales: [],
  };
  let currentFont = '700 48px "Archivo"';
  let currentFillStyle = '#FFFFFF';
  let currentAlpha = 1;
  let currentAlign = 'center';

  const parseFontPx = (fontStr) => {
    const m = /(\d+(?:\.\d+)?)px/.exec(String(fontStr));
    return m ? Number(m[1]) : 48;
  };

  const ctx = {
    get font() { return currentFont; },
    set font(v) { currentFont = v; },
    get fillStyle() { return currentFillStyle; },
    set fillStyle(v) { currentFillStyle = v; },
    get globalAlpha() { return currentAlpha; },
    set globalAlpha(v) { currentAlpha = v; },
    get textAlign() { return currentAlign; },
    set textAlign(v) { currentAlign = v; },
    textBaseline: 'middle',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineJoin: 'round',
    lineWidth: 1,
    strokeStyle: '#000000',
    save() { calls.saveCount += 1; },
    restore() { calls.restoreCount += 1; },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() { calls.pillFills += 1; },
    translate() {},
    rotate(rad) { calls.rotations.push(rad); },
    scale(sx, sy) { calls.scales.push({ sx, sy }); },
    measureText(text) {
      const px = parseFontPx(currentFont);
      return { width: String(text).length * px * 0.56 };
    },
    fillText(text, x, y) {
      calls.fillText.push({
        text,
        x,
        y,
        font: currentFont,
        fillStyle: currentFillStyle,
        alpha: currentAlpha,
        align: currentAlign,
      });
    },
    strokeText(text, x, y) {
      calls.strokeText.push({ text, x, y, font: currentFont });
    },
  };

  return { ctx, calls };
}

console.log('--- Clipki G1-C: Multi-Element Motion Composition Renderer Tests ---');

const planner = loadTsModule('src/ai/motionCompositionPlanner.ts');
const renderer = loadTsModule('src/overlay/motionCompositionRenderer.ts');

const sampleCaptions = {
  language: 'en',
  modelId: 'onnx-community/whisper-tiny.en_timestamped',
  backendUsed: 'webgpu',
  generatedAt: 1700000000000,
  segments: [
    {
      text: 'Stop using the old helvetica.',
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
  ],
};

// 1 & 2. Multiple simultaneous elements + independent element timings + balanced save/restore
{
  renderer.clearMotionSceneLayoutCache();
  const edComp = planner.planMotionComposition(sampleCaptions, 'editorial', { generatedAt: 1 });
  // Scene 0 uses editorial_eyebrow_hero: eyebrow starts at 0.0, hero starts at 1.15
  const early = createMockCanvasContext();
  const resEarly = renderer.renderCompositionSceneFrame(early.ctx, edComp, 0.5, {
    width: 1080,
    height: 1920,
    aspectRatio: '9:16',
  });
  assert.equal(resEarly.rendered, true);
  assert.equal(resEarly.renderedElementIds.length, 1, 'Only eyebrow should be active at t=0.5s');
  assert.equal(early.calls.saveCount, early.calls.restoreCount, 'Canvas save/restore must balance');

  const both = createMockCanvasContext();
  const resBoth = renderer.renderCompositionSceneFrame(both.ctx, edComp, 1.5, {
    width: 1080,
    height: 1920,
    aspectRatio: '9:16',
  });
  assert.equal(resBoth.rendered, true);
  assert.equal(resBoth.renderedElementIds.length, 2, 'Both eyebrow and hero should be active at t=1.5s');
  assert.equal(both.calls.saveCount, both.calls.restoreCount);
  console.log('  PASS: Multiple simultaneous elements, independent timings & balanced Canvas state');
}

// 3. Entrance & exit animation progress (including short 0.22s element readability)
{
  const shortEl = {
    id: 'short_el',
    text: 'NOW',
    role: 'hero',
    start: 1.0,
    end: 1.22,
    anchor: { x: 0.5, y: 0.7, align: 'center' },
    typography: { fontRole: 'display', weight: 900, scaleMultiplier: 1.5, transform: 'uppercase', color: '#FFD600' },
    motion: {
      enterType: 'spring_pop',
      enterDurationMs: 120,
      exitType: 'fade',
      exitDurationMs: 110,
      scaleFrom: 0.72,
      scalePeak: 1.12,
      scaleTo: 1.0,
      translateXRatio: 0,
      translateYRatio: 0.14,
      rotationDeg: 2.0,
      opacityFrom: 0,
      opacityTo: 1,
    },
    layer: 'front',
  };

  const atStart = renderer.computeElementAnimationState(shortEl, 1.0, 60);
  const atPeak = renderer.computeElementAnimationState(shortEl, 1.078, 60);
  const atMidHold = renderer.computeElementAnimationState(shortEl, 1.14, 60);
  const atVeryEnd = renderer.computeElementAnimationState(shortEl, 1.219, 60);

  assert.ok(atStart.scale < 0.8 && atStart.opacity < 0.1);
  assert.ok(atPeak.scale >= 1.10, `Spring peak should reach ~1.12 (got ${atPeak.scale})`);
  assert.equal(atMidHold.opacity, 1, 'Short 0.22s element must remain fully opaque during hold');
  assert.ok(atVeryEnd.opacity < 0.5, 'Exit fade triggers only near end');
  console.log('  PASS: Entrance/exit progress & short 0.22s element readability');
}

// 4 & 8. Editorial vs Kinetic visual identity & font roles
{
  renderer.clearMotionSceneLayoutCache();
  const edComp = planner.planMotionComposition(sampleCaptions, 'editorial', { generatedAt: 1 });
  const kinComp = planner.planMotionComposition(sampleCaptions, 'kinetic', { generatedAt: 1 });

  const edDraw = createMockCanvasContext();
  renderer.renderCompositionSceneFrame(edDraw.ctx, edComp, 1.5, { width: 1080, height: 1920, aspectRatio: '9:16' });
  assert.equal(edDraw.calls.strokeText.length, 0, 'Editorial must not draw heavy strokes');
  assert.ok(edDraw.calls.fillText.some((c) => c.font.includes('italic') && c.font.includes('Georgia')));
  assert.ok(edDraw.calls.fillText.every((c) => c.text === c.text.toLowerCase()));

  const kinDraw = createMockCanvasContext();
  renderer.renderCompositionSceneFrame(kinDraw.ctx, kinComp, 1.5, { width: 1080, height: 1920, aspectRatio: '9:16' });
  assert.ok(kinDraw.calls.strokeText.length > 0 || kinDraw.calls.pillFills > 0, 'Kinetic uses stroke or pill accents');
  assert.ok(kinDraw.calls.fillText.every((c) => c.text === c.text.toUpperCase()));
  console.log('  PASS: Distinct Editorial vs Kinetic Canvas rendering');
}

// 5 & 6. Text wrapping, safe-zone clamping & collision resolution
{
  renderer.clearMotionSceneLayoutCache();
  const collidingComp = {
    schemaVersion: 1,
    styleId: 'editorial',
    generatedAt: 1,
    scenes: [
      {
        id: 'collide_scene',
        templateId: 'test_collide',
        start: 0,
        end: 3.0,
        elements: [
          {
            id: 'el_top',
            text: 'this is a long multi word supporting phrase that wraps cleanly',
            role: 'support',
            start: 0,
            end: 3.0,
            anchor: { x: 0.5, y: 0.72, align: 'center' },
            typography: { fontRole: 'sans', weight: 600, scaleMultiplier: 1.0, transform: 'lowercase', color: '#FAF7F2' },
            motion: {
              enterType: 'fade_drift', enterDurationMs: 100, exitType: 'fade', exitDurationMs: 80,
              scaleFrom: 1, scalePeak: 1, scaleTo: 1, translateXRatio: 0, translateYRatio: 0,
              rotationDeg: 0, opacityFrom: 1, opacityTo: 1,
            },
            layer: 'front',
          },
          {
            id: 'el_overlap',
            text: 'overlapping hero',
            role: 'hero',
            start: 0,
            end: 3.0,
            anchor: { x: 0.5, y: 0.72, align: 'center' }, // Exact same Y to force collision!
            typography: { fontRole: 'serif_italic', weight: 600, scaleMultiplier: 1.6, transform: 'lowercase', color: '#FFD600' },
            motion: {
              enterType: 'fade_drift', enterDurationMs: 100, exitType: 'fade', exitDurationMs: 80,
              scaleFrom: 1, scalePeak: 1, scaleTo: 1, translateXRatio: 0, translateYRatio: 0,
              rotationDeg: 0, opacityFrom: 1, opacityTo: 1,
            },
            layer: 'front',
          },
        ],
      },
    ],
  };

  const { ctx, calls } = createMockCanvasContext();
  const res = renderer.renderCompositionSceneFrame(ctx, collidingComp, 1.0, {
    width: 1080,
    height: 1920,
    aspectRatio: '9:16',
  });
  assert.equal(res.rendered, true);
  assert.equal(res.renderedElementIds.length, 2, 'Both elements must remain rendered (none dropped)');
  assert.ok(res.collisionAdjustments >= 1, 'Collision detector must adjust overlapping elements');
  assert.ok(calls.fillText.length >= 3, 'Long phrase should wrap into multiple lines');

  const topYs = calls.fillText.filter((c) => c.fillStyle === '#FAF7F2').map((c) => c.y);
  const heroYs = calls.fillText.filter((c) => c.fillStyle === '#FFD600').map((c) => c.y);
  assert.ok(Math.max(...topYs) < Math.min(...heroYs), 'Resolved elements must no longer overlap vertically');
  console.log('  PASS: Line wrapping, safe-zone clamping & deterministic collision resolution');
}

// 7 & 10. All 4 aspect ratios + determinism
{
  const edComp = planner.planMotionComposition(sampleCaptions, 'editorial', { generatedAt: 1 });
  const dims = [
    ['9:16', 1080, 1920],
    ['1:1', 1080, 1080],
    ['4:5', 1080, 1350],
    ['16:9', 1920, 1080],
  ];
  for (const [ar, w, h] of dims) {
    const r1 = createMockCanvasContext();
    const r2 = createMockCanvasContext();
    renderer.renderCompositionSceneFrame(r1.ctx, edComp, 1.5, { width: w, height: h, aspectRatio: ar });
    renderer.renderCompositionSceneFrame(r2.ctx, edComp, 1.5, { width: w, height: h, aspectRatio: ar });
    assert.deepEqual(r1.calls, r2.calls, `Rendering at ${ar} must be 100% deterministic`);
    assert.ok(r1.calls.fillText.every((c) => c.x >= 0 && c.x <= w && c.y >= 0 && c.y <= h));
  }
  console.log('  PASS: All 4 aspect ratios & deterministic rendering verified');
}

// 9. Malformed composition & gap timestamp handling
{
  const { ctx } = createMockCanvasContext();
  assert.equal(renderer.renderCompositionSceneFrame(ctx, null, 1.0, { width: 1080, height: 1920 }).rendered, false);
  assert.equal(
    renderer.renderCompositionSceneFrame(ctx, { schemaVersion: 99 }, 1.0, { width: 1080, height: 1920 }).rendered,
    false
  );
  const edComp = planner.planMotionComposition(sampleCaptions, 'editorial', { generatedAt: 1 });
  assert.equal(
    renderer.renderCompositionSceneFrame(ctx, edComp, 2.5, { width: 1080, height: 1920 }).rendered,
    false,
    'Gap between scenes must render nothing'
  );
  console.log('  PASS: Malformed compositions & gap timestamps handled safely');
}

console.log('ALL G1-C TESTS PASSED!');
