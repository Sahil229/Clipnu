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
  const calls = { fillText: [], strokeText: [], pillFills: 0 };
  let currentFont = '700 48px "Archivo"';
  let currentFillStyle = '#FFFFFF';
  let currentAlpha = 1;
  const parseFontPx = (f) => {
    const m = /(\d+(?:\.\d+)?)px/.exec(String(f));
    return m ? Number(m[1]) : 48;
  };
  const ctx = {
    get font() { return currentFont; },
    set font(v) { currentFont = v; },
    get fillStyle() { return currentFillStyle; },
    set fillStyle(v) { currentFillStyle = v; },
    get globalAlpha() { return currentAlpha; },
    set globalAlpha(v) { currentAlpha = v; },
    textAlign: 'center',
    textBaseline: 'middle',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineJoin: 'round',
    lineWidth: 1,
    strokeStyle: '#000000',
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() { calls.pillFills += 1; },
    stroke() {},
    translate() {},
    rotate() {},
    scale() {},
    measureText(text) {
      return { width: String(text).length * parseFontPx(currentFont) * 0.56 };
    },
    fillText(text, x, y) { calls.fillText.push({ text, x, y, font: currentFont, fillStyle: currentFillStyle }); },
    strokeText(text, x, y) { calls.strokeText.push({ text, x, y }); },
  };
  return { ctx, calls };
}

console.log('--- Clipki G1-D: Preview Modal Motion Engine Integration Tests ---');

const planner = loadTsModule('src/ai/motionCompositionPlanner.ts');
const motionRenderer = loadTsModule('src/overlay/motionCompositionRenderer.ts');
const legacyRenderer = loadTsModule('src/overlay/aiCaptionRenderer.ts');

// 1. CaptionStyleModal integration contracts
{
  const modalSrc = fs.readFileSync(path.resolve('src/overlay/CaptionStyleModal.tsx'), 'utf8');
  assert.ok(modalSrc.includes('planMotionComposition(aiCaptions, draftStyle'), 'Modal must generate MotionCompositionData via useMemo');
  assert.ok(modalSrc.includes("draftStyle !== 'editorial' && draftStyle !== 'kinetic'"), 'Planner must only run for Editorial and Kinetic');
  assert.ok(modalSrc.includes('renderCompositionSceneFrame('), 'Modal must render Editorial/Kinetic via renderCompositionSceneFrame');
  assert.ok(modalSrc.includes('renderStyledAiCaptionFrame('), 'Modal must preserve renderStyledAiCaptionFrame for Minimal/Dynamic Highlight');
  assert.ok(modalSrc.includes('clearMotionSceneLayoutCache()'), 'Modal must clear layout cache on composition/dimension changes');
  assert.ok(modalSrc.includes('settledFirstStart'), 'Modal must show settled frame-0 preview when paused');

  const composerV2Src = fs.readFileSync(path.resolve('src/overlay/composerV2.ts'), 'utf8');
  assert.ok(!composerV2Src.includes('planMotionComposition'), 'composerV2.ts must remain untouched in G1-D');
  console.log('  PASS: CaptionStyleModal integration & style separation contracts');
}

// 2. End-to-end simulation: style switching, seek, and missing transcription handling
{
  const sampleCaptions = {
    language: 'en',
    modelId: 'onnx-community/whisper-tiny.en_timestamped',
    backendUsed: 'webgpu',
    generatedAt: 1,
    segments: [
      {
        text: 'Stop using the old helvetica.',
        start: 0.1,
        end: 2.1,
        words: [
          { word: 'Stop', start: 0.1, end: 0.4 },
          { word: 'using', start: 0.4, end: 0.65 },
          { word: 'the', start: 0.65, end: 0.8 },
          { word: 'old', start: 0.8, end: 1.0 },
          { word: 'helvetica.', start: 1.2, end: 2.1 },
        ],
      },
      {
        text: 'Silence creates authority.',
        start: 2.95,
        end: 4.5,
        words: [
          { word: 'Silence', start: 2.95, end: 3.5 },
          { word: 'creates', start: 3.5, end: 3.9 },
          { word: 'authority.', start: 3.9, end: 4.5 },
        ],
      },
    ],
  };

  const edComp = planner.planMotionComposition(sampleCaptions, 'editorial', { aspectRatio: '9:16', generatedAt: 1 });
  const kinComp = planner.planMotionComposition(sampleCaptions, 'kinetic', { aspectRatio: '9:16', generatedAt: 1 });

  // Simulate switching styles at t = 1.5s and seeking to t = 3.6s
  const edAt15 = createMockCanvasContext();
  const rEd15 = motionRenderer.renderCompositionSceneFrame(edAt15.ctx, edComp, 1.5, { width: 1080, height: 1920, aspectRatio: '9:16' });
  assert.equal(rEd15.rendered, true);
  assert.equal(rEd15.sceneId, 'scene_0');

  const kinAt15 = createMockCanvasContext();
  const rKin15 = motionRenderer.renderCompositionSceneFrame(kinAt15.ctx, kinComp, 1.5, { width: 1080, height: 1920, aspectRatio: '9:16' });
  assert.equal(rKin15.rendered, true);
  assert.equal(rKin15.sceneId, 'scene_0');

  const minAt15 = createMockCanvasContext();
  assert.equal(legacyRenderer.renderStyledAiCaptionFrame(minAt15.ctx, sampleCaptions, 1.5, 1080, 1920, '9:16', 'minimal'), true);

  // Seek to scene 1 (t = 3.6s)
  const edSeek = createMockCanvasContext();
  const rEdSeek = motionRenderer.renderCompositionSceneFrame(edSeek.ctx, edComp, 3.6, { width: 1080, height: 1920, aspectRatio: '9:16' });
  assert.equal(rEdSeek.rendered, true);
  assert.equal(rEdSeek.sceneId, 'scene_1');

  // Empty transcription
  const emptyComp = planner.planMotionComposition(null, 'editorial', { generatedAt: 1 });
  const emptyDraw = createMockCanvasContext();
  assert.equal(motionRenderer.renderCompositionSceneFrame(emptyDraw.ctx, emptyComp, 0.5, { width: 1080, height: 1920 }).rendered, false);
  console.log('  PASS: Style switching, seek synchronisation & empty transcription safety');
}

console.log('ALL G1-D TESTS PASSED!');
