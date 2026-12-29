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

console.log('--- Clipki Milestone 1: Caption Style Registry & Config Tests ---');

const captionStyles = loadTsModule('src/overlay/captionStyles.ts');
const capabilities = loadTsModule('src/shared/capabilities.ts');

const ASPECT_RATIOS = ['9:16', '4:5', '1:1', '16:9'];
const EXPECTED_IDS = ['minimal', 'dynamic_highlight', 'editorial', 'kinetic'];

// 1. Style identifiers & guards
{
  assert.deepEqual([...captionStyles.CAPTION_STYLE_IDS], EXPECTED_IDS);
  for (const id of EXPECTED_IDS) {
    assert.equal(captionStyles.isCaptionStyleId(id), true);
    const preset = captionStyles.getCaptionStylePreset(id);
    assert.ok(preset, `Preset should exist for ${id}`);
    assert.equal(preset.id, id);
    assert.equal(preset.proOnly, true);
  }
  assert.equal(captionStyles.isCaptionStyleId('unknown_style'), false);
  assert.equal(captionStyles.isCaptionStyleId(null), false);
  assert.equal(captionStyles.isCaptionStyleId(123), false);
  assert.equal(captionStyles.getCaptionStylePreset('unknown_style'), null);
  assert.equal(captionStyles.getCaptionStylePreset(null), null);
  console.log('  PASS: Style identifiers and type guards');
}

// 2. Complete preset configurations & aspect-ratio-aware layout settings
{
  for (const id of EXPECTED_IDS) {
    const p = captionStyles.CAPTION_STYLE_PRESETS[id];
    assert.ok(p.name.length > 0);
    assert.ok(p.description.length > 0);
    assert.ok(p.typography.fontFamily.length > 0);
    assert.ok(p.typography.fontWeight >= 400);
    assert.ok(p.typography.lineHeightRatio > 1.0);
    assert.ok(p.colors.baseColor && p.colors.activeColor && p.colors.accentColor);
    assert.ok(['none', 'pill', 'active_word_pill'].includes(p.background.type));
    assert.equal(p.positioning.alignment, 'center');
    assert.ok(p.segmentation.maxWords >= 1);
    assert.ok(p.segmentation.maxChars >= 10);
    assert.ok(p.segmentation.pauseSeconds > 0);
    assert.ok(p.animation.durationMs > 0);

    for (const ar of ASPECT_RATIOS) {
      assert.ok(p.typography.fontScaleByAspect[ar] > 0, `${id} missing fontScale for ${ar}`);
      assert.ok(
        p.positioning.bottomRatioByAspect[ar] > 0.5 && p.positioning.bottomRatioByAspect[ar] < 0.95,
        `${id} invalid bottomRatio for ${ar}`
      );
      assert.ok(
        p.positioning.maxBoxWidthRatioByAspect[ar] > 0.5 && p.positioning.maxBoxWidthRatioByAspect[ar] <= 1.0,
        `${id} invalid maxBoxWidthRatio for ${ar}`
      );
    }
  }
  assert.equal(captionStyles.CAPTION_STYLE_PRESETS.editorial.typography.accentFontStyle, 'italic');
  assert.equal(captionStyles.CAPTION_STYLE_PRESETS.editorial.typography.textTransform, 'lowercase');
  assert.equal(captionStyles.CAPTION_STYLE_PRESETS.kinetic.typography.textTransform, 'uppercase');
  assert.ok(captionStyles.CAPTION_STYLE_PRESETS.kinetic.animation.maxRotationDeg > 0);
  console.log('  PASS: All 4 preset configurations and aspect-ratio layouts');
}

// Sample Whisper AiCaptionsData fixture
const sampleCaptions = {
  language: 'en',
  modelId: 'onnx-community/whisper-tiny.en_timestamped',
  backendUsed: 'webgpu',
  generatedAt: 1700000000000,
  segments: [
    {
      text: 'This is the secret',
      start: 0.0,
      end: 1.2,
      words: [
        { word: 'This', start: 0.0, end: 0.25 },
        { word: 'is', start: 0.25, end: 0.45 },
        { word: 'the', start: 0.45, end: 0.7 },
        { word: 'secret', start: 0.7, end: 1.2 },
      ],
    },
    {
      text: 'to clean viral captions',
      start: 1.3,
      end: 2.8,
      words: [
        { word: 'to', start: 1.3, end: 1.5 },
        { word: 'clean', start: 1.5, end: 1.85 },
        { word: 'viral', start: 1.85, end: 2.3 },
        { word: 'captions', start: 2.3, end: 2.8 },
      ],
    },
  ],
};

// 3. Segmentation differences between styles
{
  const kineticSegs = captionStyles.getSegmentsForStyle(sampleCaptions, 'kinetic');
  const minimalSegs = captionStyles.getSegmentsForStyle(sampleCaptions, 'minimal');
  const dynamicSegs = captionStyles.getSegmentsForStyle(sampleCaptions, 'dynamic_highlight');
  const editorialSegs = captionStyles.getSegmentsForStyle(sampleCaptions, 'editorial');

  assert.ok(kineticSegs.length > dynamicSegs.length, 'Kinetic (max 2 words) should create more segments than Dynamic Highlight (max 4 words)');
  assert.ok(kineticSegs.every((s) => s.words.length <= 2), 'Kinetic segments must have <= 2 words');
  assert.ok(minimalSegs.every((s) => s.words.length <= 3), 'Minimal segments must have <= 3 words');
  assert.ok(dynamicSegs.every((s) => s.words.length <= 4), 'Dynamic Highlight segments must have <= 4 words');
  assert.ok(editorialSegs.every((s) => s.words.length <= 4), 'Editorial segments must have <= 4 words');
  console.log('  PASS: Segmentation differences across styles');
}

// 4. Empty and invalid word inputs
{
  assert.deepEqual(captionStyles.getSegmentsForStyle(null, 'minimal'), []);
  assert.deepEqual(captionStyles.getSegmentsForStyle(undefined, 'kinetic'), []);
  assert.deepEqual(captionStyles.getSegmentsForStyle({ ...sampleCaptions, segments: [] }, 'editorial'), []);

  const invalidWordsCaptions = {
    ...sampleCaptions,
    segments: [
      {
        text: 'bad',
        start: 0,
        end: 1,
        words: [
          { word: '   ', start: 0, end: 0.2 },
          { word: 'valid', start: Number.NaN, end: 0.5 },
        ],
      },
    ],
  };
  assert.deepEqual(captionStyles.getSegmentsForStyle(invalidWordsCaptions, 'minimal'), []);
  assert.deepEqual(captionStyles.getSegmentsForStyle(sampleCaptions, 'not_a_style'), []);
  console.log('  PASS: Empty and invalid word inputs handled safely');
}

// 5. Input immutability
{
  const frozen = structuredClone(sampleCaptions);
  Object.freeze(frozen);
  Object.freeze(frozen.segments);
  for (const seg of frozen.segments) {
    Object.freeze(seg);
    Object.freeze(seg.words);
    for (const w of seg.words) {
      Object.freeze(w);
    }
  }
  const before = JSON.stringify(frozen);
  const resKinetic = captionStyles.getSegmentsForStyle(frozen, 'kinetic');
  const resLegacy = captionStyles.getSegmentsForStyle(frozen, undefined);
  assert.equal(JSON.stringify(frozen), before, 'Input AiCaptionsData must never be mutated');
  assert.notEqual(resLegacy, frozen.segments, 'Legacy segments should be cloned, not shared by reference');
  assert.ok(resKinetic.length > 0);
  console.log('  PASS: Input immutability verified');
}

// 6. Pro / Free capability gating
{
  const freeCaps = capabilities.resolveCapabilities({ isDev: false });
  const proCaps = capabilities.resolveCapabilities({
    isDev: false,
    entitlement: { plan: 'pro', licenceType: 'lifetime', status: 'active', expiresAt: null },
  });

  assert.equal(freeCaps.canUseCaptionStyles, false);
  assert.equal(proCaps.canUseCaptionStyles, true);

  for (const id of EXPECTED_IDS) {
    assert.equal(captionStyles.canUseCaptionStyle(freeCaps, id), false, `Free plan must block ${id}`);
    assert.equal(captionStyles.canUseCaptionStyle(proCaps, id), true, `Pro plan must allow ${id}`);
  }
  // No style selected (legacy) remains allowed when no styleId is passed
  assert.equal(captionStyles.canUseCaptionStyle(freeCaps, undefined), true);
  assert.equal(captionStyles.canUseCaptionStyle(freeCaps, null), true);
  console.log('  PASS: Pro/Free capability gating');
}

// 7. Backward compatibility when no caption style is selected
{
  const legacyNull = captionStyles.getSegmentsForStyle(sampleCaptions, null);
  const legacyUndef = captionStyles.getSegmentsForStyle(sampleCaptions, undefined);
  assert.deepEqual(legacyNull, sampleCaptions.segments);
  assert.deepEqual(legacyUndef, sampleCaptions.segments);
  console.log('  PASS: Backward compatibility when no caption style is selected');
}

// ---------------------------------------------------------------------------
// Milestone 2: Minimal & Dynamic Highlight Renderer Tests
// ---------------------------------------------------------------------------
console.log('--- Clipki Milestone 2: Minimal & Dynamic Highlight Renderer Tests ---');

const renderer = loadTsModule('src/overlay/aiCaptionRenderer.ts');

function createMockCanvasContext() {
  const calls = {
    fillText: [],
    strokeText: [],
    fill: 0,
    scale: [],
    rotate: [],
    translate: [],
    alphas: [],
  };
  let currentFont = '700 48px "Archivo"';
  let currentFillStyle = '#FFFFFF';
  let currentStrokeStyle = '#000000';
  let currentAlpha = 1;

  const parseFontPx = (fontStr) => {
    const m = /(\d+(?:\.\d+)?)px/.exec(String(fontStr));
    return m ? Number(m[1]) : 48;
  };

  const ctx = {
    get font() {
      return currentFont;
    },
    set font(v) {
      currentFont = v;
    },
    get fillStyle() {
      return currentFillStyle;
    },
    set fillStyle(v) {
      currentFillStyle = v;
    },
    get strokeStyle() {
      return currentStrokeStyle;
    },
    set strokeStyle(v) {
      currentStrokeStyle = v;
    },
    get globalAlpha() {
      return currentAlpha;
    },
    set globalAlpha(v) {
      currentAlpha = v;
      calls.alphas.push(v);
    },
    textAlign: 'center',
    textBaseline: 'middle',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineJoin: 'round',
    lineWidth: 1,
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {
      calls.fill += 1;
    },
    stroke() {},
    translate(x, y) {
      calls.translate.push({ x, y });
    },
    scale(sx, sy) {
      calls.scale.push({ sx, sy });
    },
    rotate(rad) {
      calls.rotate.push(rad);
    },
    measureText(text) {
      const px = parseFontPx(currentFont);
      return { width: String(text).length * px * 0.56 };
    },
    fillText(text, x, y, maxWidth) {
      calls.fillText.push({
        text,
        x,
        y,
        maxWidth,
        fillStyle: currentFillStyle,
        font: currentFont,
        alpha: currentAlpha,
      });
    },
    strokeText(text, x, y, maxWidth) {
      calls.strokeText.push({
        text,
        x,
        y,
        maxWidth,
        strokeStyle: currentStrokeStyle,
      });
    },
  };
  return { ctx, calls };
}

// M2-1: Animation progress determinism at fixed timestamps
{
  const p0 = renderer.computeStyleAnimationProgress(0, 100, 'ease-out');
  const pMid = renderer.computeStyleAnimationProgress(0.05, 100, 'ease-out');
  const pEnd = renderer.computeStyleAnimationProgress(0.1, 100, 'ease-out');
  const pPast = renderer.computeStyleAnimationProgress(0.5, 100, 'ease-out');

  assert.equal(p0.raw, 0);
  assert.equal(p0.eased, 0);
  assert.ok(pMid.raw === 0.5 && pMid.eased > 0.5 && pMid.eased < 1);
  assert.equal(pEnd.raw, 1);
  assert.equal(pEnd.eased, 1);
  assert.equal(pPast.raw, 1);
  assert.equal(pPast.eased, 1);
  console.log('  PASS: Deterministic animation progress at fixed timestamps');
}

// M2-2: Minimal rendering configuration (no pill, fade-in, active vs upcoming colour)
{
  renderer.clearStyledCaptionLayoutCache();
  const { ctx, calls } = createMockCanvasContext();
  const rendered = renderer.renderStyledAiCaptionFrame(
    ctx,
    sampleCaptions,
    0.05, // 50ms into first segment ('This' is active, 'is' & 'the' are upcoming)
    1080,
    1920,
    '9:16',
    'minimal'
  );
  assert.equal(rendered, true);
  assert.equal(calls.fill, 0, 'Minimal style must not draw background pill');
  assert.equal(calls.strokeText.length, 0, 'Minimal style must not draw heavy stroke');
  assert.ok(calls.alphas.some((a) => a > 0 && a < 1), 'Minimal style should fade in over 100ms');
  assert.equal(calls.fillText.length, 3, 'Minimal segment maxWords=3 should render 3 words');
  assert.equal(calls.fillText[0].fillStyle, '#FFFFFF');
  assert.equal(calls.fillText[1].fillStyle, 'rgba(255, 255, 255, 0.68)');
  console.log('  PASS: Minimal rendering configuration & fade-in');
}

// M2-3: Dynamic Highlight rendering & word-level active timing
{
  renderer.clearStyledCaptionLayoutCache();
  const t0 = createMockCanvasContext();
  const ok0 = renderer.renderStyledAiCaptionFrame(
    t0.ctx,
    sampleCaptions,
    0.05, // word 0 ('This') active
    1080,
    1920,
    '9:16',
    'dynamic_highlight'
  );
  assert.equal(ok0, true);
  assert.equal(t0.calls.fill, 1, 'Dynamic Highlight must draw 1 active-word pill');
  assert.equal(t0.calls.strokeText.length, 3, '3 inactive words should receive dark stroke');
  assert.ok(t0.calls.scale.some((s) => s.sx > 1.0), 'Active word should scale pop > 1.0');
  assert.equal(t0.calls.fillText[0].fillStyle, '#0B0F14', 'Active word uses high-contrast pill text color');

  const t2 = createMockCanvasContext();
  const ok2 = renderer.renderStyledAiCaptionFrame(
    t2.ctx,
    sampleCaptions,
    0.50, // word 2 ('the') active
    1080,
    1920,
    '9:16',
    'dynamic_highlight'
  );
  assert.equal(ok2, true);
  assert.equal(t2.calls.fill, 1);
  assert.equal(t2.calls.fillText[2].fillStyle, '#0B0F14', 'Active highlight moves to word 2 at t=0.50s');
  assert.equal(t2.calls.fillText[0].fillStyle, 'rgba(255, 255, 255, 0.88)', 'Word 0 reverts to inactive');
  console.log('  PASS: Dynamic Highlight active-word pill, scale & timing');
}

// M2-4: Long-word & bounding-box handling
{
  renderer.clearStyledCaptionLayoutCache();
  const longWordCaptions = {
    ...sampleCaptions,
    segments: [
      {
        text: 'https://superlongunbreakabledomainnameexample.com/path',
        start: 0,
        end: 2.0,
        words: [{ word: 'https://superlongunbreakabledomainnameexample.com/path', start: 0, end: 2.0 }],
      },
    ],
  };
  const { ctx, calls } = createMockCanvasContext();
  const ok = renderer.renderStyledAiCaptionFrame(ctx, longWordCaptions, 0.5, 1080, 1920, '9:16', 'dynamic_highlight');
  assert.equal(ok, true);
  const renderedFontPx = Number(/(\d+(?:\.\d+)?)px/.exec(calls.fillText[0].font)[1]);
  assert.ok(renderedFontPx < 52, `Long unbreakable word should shrink font size (got ${renderedFontPx}px)`);
  console.log('  PASS: Long-word font shrinking & bounding-box fitting');
}

// M2-5: All 4 aspect ratios + 1080p & 2K logical dimensions
{
  const dims = [
    ['9:16', 1080, 1920],
    ['9:16', 1440, 2560],
    ['1:1', 1080, 1080],
    ['1:1', 1440, 1440],
    ['4:5', 1080, 1350],
    ['4:5', 1440, 1800],
    ['16:9', 1920, 1080],
    ['16:9', 2560, 1440],
  ];
  for (const [ar, w, h] of dims) {
    for (const styleId of ['minimal', 'dynamic_highlight']) {
      const { ctx, calls } = createMockCanvasContext();
      const ok = renderer.renderStyledAiCaptionFrame(ctx, sampleCaptions, 0.3, w, h, ar, styleId);
      assert.equal(ok, true, `Should render ${styleId} at ${ar} ${w}x${h}`);
      assert.ok(calls.fillText.every((c) => c.x > 0 && c.x < w && c.y > h * 0.5 && c.y < h));
    }
  }
  console.log('  PASS: All 4 aspect ratios at 1080p and 2K logical dimensions');
}

// M2-6: Gap timestamps return false safely + legacy compatibility
{
  const { ctx } = createMockCanvasContext();
  assert.equal(renderer.renderStyledAiCaptionFrame(ctx, sampleCaptions, 5.0, 1080, 1920, '9:16', 'minimal'), false);

  const legacyLayout = renderer.computeAiCaptionLayout(1080, 1920, '9:16');
  assert.ok(legacyLayout.fontSize > 24 && legacyLayout.bottomCenterY > 1000);
  console.log('  PASS: Safe gap handling & legacy computeAiCaptionLayout');
}

// ---------------------------------------------------------------------------
// Milestone 3: Preview Modal, Style Tiles, Apply/Cancel & Lifecycle Safety
// ---------------------------------------------------------------------------
console.log('--- Clipki Milestone 3: Preview Modal & Style Selection Tests ---');

{
  const modalSrc = fs.readFileSync(path.resolve('src/overlay/CaptionStyleModal.tsx'), 'utf8');
  const overlaySrc = fs.readFileSync(path.resolve('src/overlay/OverlayApp.tsx'), 'utf8');

  // M3-1: Availability guard includes all 4 implemented styles
  assert.ok(modalSrc.includes("export const AVAILABLE_PREVIEW_STYLE_IDS"));
  assert.ok(
    modalSrc.includes("'minimal'") &&
      modalSrc.includes("'dynamic_highlight'") &&
      modalSrc.includes("'editorial'") &&
      modalSrc.includes("'kinetic'")
  );
  assert.ok(modalSrc.includes('isCaptionStylePreviewAvailable'));

  // M3-2: Modal reuses single <video> element, uses renderStyledAiCaptionFrame, has Play/Pause, Scrubber, Apply, Cancel, Escape
  assert.ok(modalSrc.includes('<video'), 'Modal must mount a <video> element');
  assert.ok(modalSrc.includes('renderStyledAiCaptionFrame'), 'Modal must use shared renderStyledAiCaptionFrame');
  assert.ok(modalSrc.includes('togglePlayPause'), 'Modal must support Play/Pause');
  assert.ok(modalSrc.includes('type="range"'), 'Modal must include a timeline scrubber');
  assert.ok(modalSrc.includes('Apply Style') && modalSrc.includes('Cancel'), 'Modal must provide Apply Style and Cancel');
  assert.ok(modalSrc.includes("e.key === 'Escape'"), 'Modal must close on Escape');
  assert.ok(modalSrc.includes('video.pause()'), 'Modal cleanup must pause video on unmount/close');
  assert.ok(modalSrc.includes('initialDuration') && modalSrc.includes('durationchange'), 'Modal must resolve WebM/Infinity duration via initialDuration + durationchange');
  assert.ok(modalSrc.includes('<svg') && modalSrc.includes('aria-label={isPlaying'), 'Play/Pause must use accessible SVG icon button');
  assert.ok(modalSrc.includes("'error'") && modalSrc.includes('captionLookupTime'), 'Modal must handle video error state and paused frame-0 caption preview');

  const cssSrc = fs.readFileSync(path.resolve('src/overlay/Overlay.css'), 'utf8');
  assert.ok(cssSrc.includes('.clipnu-style-modal-backdrop') && cssSrc.includes('pointer-events: auto !important;'), 'Modal backdrop must override shadow-host pointer-events: none');
  assert.ok(overlaySrc.includes('initialDuration={styleModalTarget'), 'OverlayApp must pass initialDuration to CaptionStyleModal');

  // M3-3: OverlayApp Pro gating, 4 tiles, separate committed vs modal state, and no auto-apply
  assert.ok(overlaySrc.includes('!capabilities.canUseAiCaptions || !capabilities.canUseCaptionStyles'));
  assert.ok(overlaySrc.includes('useState<CaptionStyleId | null>(null)'), 'No style is auto-applied initially');
  assert.ok(overlaySrc.includes('reviewCaptionStyle') && overlaySrc.includes('editCaptionStyle'));
  assert.ok(overlaySrc.includes('styleModalTarget') && overlaySrc.includes('handleApplyCaptionStyle'));
  assert.ok(overlaySrc.includes('setHasUnsavedChanges(true)'), 'Applying style marks clip as having unsaved changes');
  assert.ok(overlaySrc.includes('onCancel={() => setStyleModalTarget(null)}'), 'Cancel discards draft without mutating committed style');

  console.log('  PASS: Milestone 3 modal, Pro gating, Apply/Cancel & lifecycle contracts');
}

// ---------------------------------------------------------------------------
// Milestone 4 + 5: Editorial & Kinetic Styles
// ---------------------------------------------------------------------------
console.log('--- Clipki Editorial & Kinetic Renderer Tests ---');

// Editorial: serif + sans pairing, lowercase, #FAF7F2 + #FFD600, fade + drift, no pill
{
  renderer.clearStyledCaptionLayoutCache();
  const { ctx, calls } = createMockCanvasContext();
  const ok = renderer.renderStyledAiCaptionFrame(
    ctx,
    sampleCaptions,
    0.75, // 'secret' (len 6 -> emphasis) active at 750ms
    1080,
    1920,
    '9:16',
    'editorial'
  );
  assert.equal(ok, true);
  assert.equal(calls.fill, 0, 'Editorial must not draw background pills');
  assert.equal(calls.strokeText.length, 0, 'Editorial must not draw heavy stroke');
  assert.ok(calls.fillText.every((c) => c.text === c.text.toLowerCase()), 'Editorial uses lowercase transform');
  assert.ok(calls.fillText.some((c) => c.font.includes('italic') && c.font.includes('Georgia')), 'Editorial uses italic serif emphasis');
  assert.ok(calls.fillText.some((c) => c.fillStyle === '#FFD600'), 'Editorial highlights emphasis word in gold #FFD600');
  assert.ok(calls.fillText.some((c) => c.fillStyle === '#FAF7F2'), 'Editorial uses warm white #FAF7F2');

  // Verify 150ms fade-in + drift at t = 0.05s
  const early = createMockCanvasContext();
  renderer.renderStyledAiCaptionFrame(early.ctx, sampleCaptions, 0.05, 1080, 1920, '9:16', 'editorial');
  assert.ok(early.calls.alphas.some((a) => a > 0 && a < 1), 'Editorial fades in over ~150ms');
  console.log('  PASS: Editorial serif/sans pairing, colors, lowercase & 150ms fade/drift');
}

// Kinetic: uppercase, stroke + shadow, spring overshoot (0.72 -> 1.12 -> 1.0), ±2.5 deg rotation
{
  renderer.clearStyledCaptionLayoutCache();
  const tStart = createMockCanvasContext();
  renderer.renderStyledAiCaptionFrame(tStart.ctx, sampleCaptions, 0.0, 1080, 1920, '9:16', 'kinetic');
  assert.ok(tStart.calls.scale[0].sx <= 0.75, `Kinetic starts near 0.72x scale (got ${tStart.calls.scale[0].sx})`);

  const tPeak = createMockCanvasContext();
  renderer.renderStyledAiCaptionFrame(tPeak.ctx, sampleCaptions, 0.078, 1080, 1920, '9:16', 'kinetic');
  assert.ok(tPeak.calls.scale[0].sx >= 1.10, `Kinetic peaks near 1.12x scale (got ${tPeak.calls.scale[0].sx})`);

  const tSettled = createMockCanvasContext();
  renderer.renderStyledAiCaptionFrame(tSettled.ctx, sampleCaptions, 0.15, 1080, 1920, '9:16', 'kinetic');
  assert.ok(Math.abs(tSettled.calls.scale[0].sx - 1.0) < 0.01, 'Kinetic settles to 1.0x after 120ms');
  assert.ok(tSettled.calls.fillText.every((c) => c.text === c.text.toUpperCase()), 'Kinetic uses uppercase transform');
  assert.ok(tSettled.calls.strokeText.length > 0, 'Kinetic applies dark stroke');
  assert.ok(tSettled.calls.rotate.length === 1 && Math.abs((tSettled.calls.rotate[0] * 180) / Math.PI) <= 2.51, 'Kinetic rotation stays within ±2.5 deg');
  console.log('  PASS: Kinetic uppercase, stroke, spring overshoot (0.72->1.12->1.0) & rotation');
}

// All 4 styles across all 4 aspect ratios at 1080p & 2K
{
  const dims = [
    ['9:16', 1080, 1920],
    ['9:16', 1440, 2560],
    ['1:1', 1080, 1080],
    ['4:5', 1080, 1350],
    ['16:9', 1920, 1080],
    ['16:9', 2560, 1440],
  ];
  for (const [ar, w, h] of dims) {
    for (const styleId of ['minimal', 'dynamic_highlight', 'editorial', 'kinetic']) {
      const { ctx, calls } = createMockCanvasContext();
      const ok = renderer.renderStyledAiCaptionFrame(ctx, sampleCaptions, 0.3, w, h, ar, styleId);
      assert.equal(ok, true, `Should render ${styleId} at ${ar} ${w}x${h}`);
      assert.ok(calls.fillText.every((c) => c.x > 0 && c.x < w && c.y > h * 0.5 && c.y < h));
    }
  }
  console.log('  PASS: All 4 styles across 9:16, 1:1, 4:5, 16:9 at 1080p & 2K');
}

console.log('ALL CAPTION STYLE ENGINE TESTS PASSED!');
