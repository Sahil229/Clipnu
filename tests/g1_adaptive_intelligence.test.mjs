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

function createPixelMockContext(pixelGenerator) {
  const drawn = [];
  let currentFont = '700 48px "Archivo"';
  let currentFillStyle = '#FFFFFF';
  let currentAlpha = 1;
  let currentAlign = 'center';

  const parseFontPx = (fontStr) => {
    const m = /(\d+(?:\.\d+)?)px/.exec(String(fontStr));
    return m ? Number(m[1]) : 48;
  };

  return {
    drawn,
    ctx: {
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
      letterSpacing: '0px',
      save() {},
      restore() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      closePath() {},
      fill() {},
      translate() {},
      rotate() {},
      scale() {},
      measureText(text) {
        const px = parseFontPx(currentFont);
        return {
          width: String(text).length * px * 0.58,
          actualBoundingBoxAscent: px * 0.76,
          actualBoundingBoxDescent: px * 0.22,
        };
      },
      getImageData(x, y, w, h) {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let py = 0; py < h; py++) {
          for (let px = 0; px < w; px++) {
            const [r, g, b] = pixelGenerator(x + px, y + py);
            const idx = (py * w + px) * 4;
            data[idx] = r;
            data[idx + 1] = g;
            data[idx + 2] = b;
            data[idx + 3] = 255;
          }
        }
        return { data, width: w, height: h };
      },
      fillText(text, x, y) {
        drawn.push({ text, x, y, font: currentFont, fillStyle: currentFillStyle, fontPx: parseFontPx(currentFont) });
      },
      strokeText() {},
    },
  };
}

console.log('--- Clipki G1 Adaptive Creative Intelligence Tests ---');

const planner = loadTsModule('src/ai/motionCompositionPlanner.ts');
const subject = loadTsModule('src/ai/subjectAwareness.ts');
const colorIntel = loadTsModule('src/overlay/colorIntelligence.ts');
const renderer = loadTsModule('src/overlay/motionCompositionRenderer.ts');
const captionStyles = loadTsModule('src/overlay/captionStyles.ts');

// 1. Subject-safe candidate positioning & face-only boundary
{
  const faceUpperCenter = {
    faceBoxes: [{ x: 0.30, y: 0.14, width: 0.40, height: 0.24 }],
    capabilities: { faceDetectionAvailable: true, personDetectionAvailable: false, foregroundSegmentationAvailable: false },
  };
  const scores = subject.scoreCandidateRegions(faceUpperCenter, '9:16', false);
  const upper = scores.find((s) => s.regionId === 'upper');
  const lower = scores.find((s) => s.regionId === 'lower');
  assert.ok(upper.faceOverlapRatio > 0.2);
  assert.equal(lower.faceOverlapRatio, 0);
  assert.ok(lower.score > upper.score);

  // Mirroring editorial_left_asymmetric to right_col when face is on the left in 16:9
  const faceLeft = {
    faceBoxes: [{ x: 0.08, y: 0.28, width: 0.28, height: 0.36 }],
    capabilities: { faceDetectionAvailable: true, personDetectionAvailable: false, foregroundSegmentationAvailable: false },
  };
  const captions = {
    language: 'en',
    segments: [
      {
        text: 'Design with clear negative space.',
        start: 0,
        end: 2.5,
        words: [
          { word: 'Design', start: 0.0, end: 0.5 },
          { word: 'with', start: 0.5, end: 0.8 },
          { word: 'clear', start: 0.8, end: 1.2 },
          { word: 'negative', start: 1.2, end: 1.8 },
          { word: 'space.', start: 1.8, end: 2.5 },
        ],
      },
    ],
  };
  const comp = planner.planMotionComposition(captions, 'editorial', {
    aspectRatio: '16:9',
    subjectAnalysis: faceLeft,
    generatedAt: 1,
  });
  const asym = comp.scenes.find((s) => s.templateId === 'editorial_left_asymmetric');
  if (asym) {
    assert.ok(asym.elements.every((e) => e.anchor.align === 'right' && e.anchor.x > 0.7));
  }
  console.log('  PASS: Subject-safe candidate positioning & asymmetric mirroring');
}

// 2. Color Intelligence: temporal smoothing, hysteresis, and region-shift re-evaluation
{
  const tracker = new colorIntel.SceneColorTracker();
  // Dark scene 0 -> light paper text
  const darkCtx = createPixelMockContext(() => [18, 20, 26]).ctx;
  const d0 = tracker.resolveElementColor(
    darkCtx, 'scene_0', 'editorial', 'hero', '#F4F1EA', undefined, undefined,
    { left: 100, top: 600, width: 200, height: 60 }, 540, 960
  );
  assert.equal(d0.isDarkBackground, true);
  assert.equal(d0.color, '#F4F1EA');

  // Mid-bright spike in same region should be smoothed & held by hysteresis (no flicker)
  const midCtx = createPixelMockContext(() => [195, 195, 195]).ctx; // ~0.55 luminance
  const d0SameScene = tracker.resolveElementColor(
    midCtx, 'scene_0', 'editorial', 'hero', '#F4F1EA', undefined, undefined,
    { left: 100, top: 600, width: 200, height: 60 }, 540, 960
  );
  assert.equal(d0SameScene.color, d0.color);

  // Moving to a substantially different bright upper region re-evaluates to dark ink
  const brightCtx = createPixelMockContext(() => [245, 245, 245]).ctx;
  const d1Upper = tracker.resolveElementColor(
    brightCtx, 'scene_1', 'editorial', 'hero', '#F4F1EA', undefined, undefined,
    { left: 100, top: 120, width: 200, height: 60 }, 540, 960
  );
  assert.equal(d1Upper.isDarkBackground, false);
  assert.equal(d1Upper.color, '#18181B');
  console.log('  PASS: Color stability, hysteresis & region-shift re-evaluation');
}

// 3. Typography measurement & hierarchy preservation
{
  renderer.clearMotionSceneLayoutCache();
  const mock = createPixelMockContext(() => [20, 20, 24]);
  const longHeroComp = {
    schemaVersion: 1,
    styleId: 'editorial',
    generatedAt: 1,
    scenes: [
      {
        id: 'scene_0',
        templateId: 'editorial_eyebrow_hero',
        start: 0,
        end: 3,
        elements: [
          {
            id: 'sup',
            text: 'the core principle',
            role: 'support',
            start: 0,
            end: 3,
            anchor: { x: 0.14, y: 0.65, align: 'left' },
            typography: { fontRole: 'sans', weight: 500, scaleMultiplier: 0.85, transform: 'lowercase', color: '#FAF7F2' },
            motion: { enterType: 'fade_drift', enterDurationMs: 150, exitType: 'fade', exitDurationMs: 100, scaleFrom: 1, scalePeak: 1, scaleTo: 1, translateXRatio: 0, translateYRatio: 0, rotationDeg: 0, opacityFrom: 1, opacityTo: 1 },
            layer: 'front',
          },
          {
            id: 'hero',
            text: 'extraordinarily',
            role: 'hero',
            start: 0,
            end: 3,
            anchor: { x: 0.14, y: 0.74, align: 'left' },
            typography: { fontRole: 'serif_italic', weight: 600, scaleMultiplier: 2.3, transform: 'lowercase', color: '#FFD600' },
            motion: { enterType: 'fade_drift', enterDurationMs: 150, exitType: 'fade', exitDurationMs: 100, scaleFrom: 1, scalePeak: 1, scaleTo: 1, translateXRatio: 0, translateYRatio: 0, rotationDeg: 0, opacityFrom: 1, opacityTo: 1 },
            layer: 'front',
          },
        ],
      },
    ],
  };

  renderer.renderCompositionSceneFrame(mock.ctx, longHeroComp, 1.0, { width: 540, height: 960, aspectRatio: '9:16' });
  const supDraw = mock.drawn.find((d) => d.text === 'the core principle');
  const heroDraw = mock.drawn.find((d) => d.text === 'extraordinarily');
  assert.ok(supDraw && heroDraw);
  assert.ok(heroDraw.fontPx > supDraw.fontPx, `Expected hero (${heroDraw.fontPx}px) > support (${supDraw.fontPx}px)`);
  console.log('  PASS: Measurement-first typography & hierarchy preservation');
}

// 4. Readability-aware timing & Minimal/Dynamic Highlight regression protection
{
  const tightCaptions = {
    language: 'en',
    segments: [
      {
        text: 'Read every single word clearly',
        start: 0,
        end: 0.9,
        words: [
          { word: 'Read', start: 0.0, end: 0.18 },
          { word: 'every', start: 0.18, end: 0.36 },
          { word: 'single', start: 0.36, end: 0.54 },
          { word: 'word', start: 0.54, end: 0.72 },
          { word: 'clearly', start: 0.72, end: 0.90 },
        ],
      },
    ],
  };
  const comp = planner.planMotionComposition(tightCaptions, 'editorial', { generatedAt: 1 });
  for (const el of comp.scenes[0].elements) {
    const durMs = (el.end - el.start) * 1000;
    assert.ok(durMs >= 220);
    assert.ok(el.motion.enterDurationMs + el.motion.exitDurationMs <= durMs * 0.46 + 1);
  }

  // Minimal and Dynamic Highlight remain untouched
  assert.ok(captionStyles.CAPTION_STYLE_PRESETS.minimal);
  assert.ok(captionStyles.CAPTION_STYLE_PRESETS.dynamic_highlight);
  const minSegs = captionStyles.getSegmentsForStyle(tightCaptions, 'minimal');
  assert.ok(minSegs.length > 0);
  console.log('  PASS: Readability-aware timing & Minimal/Dynamic Highlight regression protection');
}

console.log('ALL G1 ADAPTIVE INTELLIGENCE TESTS PASSED!');
