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

const validator = loadTsModule('src/ai/creativeValidator.ts');
const renderer = loadTsModule('src/overlay/motionCompositionRenderer.ts');
const { ClipAnalyzer } = loadTsModule('src/ai/clipAnalyzer.ts');
const { HybridCreativeDirector } = loadTsModule('src/ai/creativeDirector.ts');
const { buildRawCompositionFromBrief } = loadTsModule('src/ai/designDecisionEngine.ts');

const sampleCaptions = {
  language: 'en',
  modelId: 'whisper-tiny',
  backendUsed: 'wasm',
  generatedAt: 1700000000000,
  segments: [
    {
      text: 'Build real momentum.',
      start: 0.2,
      end: 1.8,
      words: [
        { word: 'Build', start: 0.2, end: 0.7 },
        { word: 'real', start: 0.75, end: 1.1 },
        { word: 'momentum.', start: 1.15, end: 1.8 },
      ],
    },
    {
      text: 'Keep shipping daily.',
      start: 2.5,
      end: 4.2,
      words: [
        { word: 'Keep', start: 2.5, end: 2.9 },
        { word: 'shipping', start: 2.95, end: 3.55 },
        { word: 'daily.', start: 3.6, end: 4.2 },
      ],
    },
  ],
};

function makeA4MockCanvas() {
  const calls = {
    saveCount: 0,
    restoreCount: 0,
    rectCalls: [],
    clipCount: 0,
    letterSpacingsPerDraw: [],
    shadowsPerDraw: [],
  };
  let curFont = '700 48px "Archivo"';
  let curLetterSpacing = '0px';
  let curShadowColor = 'transparent';
  let curShadowBlur = 0;

  const ctx = {
    get font() { return curFont; },
    set font(v) { curFont = v; },
    get letterSpacing() { return curLetterSpacing; },
    set letterSpacing(v) { curLetterSpacing = v; },
    get shadowColor() { return curShadowColor; },
    set shadowColor(v) { curShadowColor = v; },
    get shadowBlur() { return curShadowBlur; },
    set shadowBlur(v) { curShadowBlur = v; },
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    fillStyle: '#FFFFFF',
    strokeStyle: '#000000',
    globalAlpha: 1,
    textAlign: 'center',
    textBaseline: 'middle',
    lineJoin: 'round',
    lineWidth: 1,
    save() { calls.saveCount += 1; },
    restore() { calls.restoreCount += 1; },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    rect(x, y, w, h) { calls.rectCalls.push({ x, y, w, h }); },
    clip() { calls.clipCount += 1; },
    translate() {},
    rotate() {},
    scale() {},
    measureText(t) { return { width: String(t).length * 26 }; },
    fillText() {
      calls.letterSpacingsPerDraw.push(curLetterSpacing);
      calls.shadowsPerDraw.push(curShadowColor);
    },
    strokeText() {},
  };
  return { ctx, calls };
}

async function runTests() {
  console.log('--- Clipki A4: Motion & Visual Quality Engine Tests ---');

  const analyzer = new ClipAnalyzer();
  const director = new HybridCreativeDirector({ clipAnalyzer: analyzer });
  const analysis = (
    await analyzer.analyzeClip({
      clipId: 'clip_a4',
      trimStart: 0,
      trimEnd: 4.5,
      aiCaptions: sampleCaptions,
    })
  ).value;

  const baseDir = (
    await director.directFromAnalysis(analysis, {
      styleId: 'editorial',
      aspectRatio: '9:16',
      generatedAt: 1700000000000,
    })
  ).value;

  // 1. Contrast failure / scrim escalation + Hierarchy collapse / support downscale + Overlap + Timing + Density + Style lock
  {
    const brief = structuredClone(baseDir.brief);
    brief.interpretedUnits[0].visualSnapshot.polarity = 'light';
    brief.interpretedUnits[0].visualSnapshot.p10Luminance = 0.92;
    brief.validationRequirements.maxSimultaneousElements = 2;

    const raw = buildRawCompositionFromBrief(brief, 1700000000000);
    // Inject violations into scene 0:
    // - 3 elements (exceeds maxSimultaneous=2)
    // - Editorial rotationDeg=8 & enterType='spring_pop'
    // - support scaleMultiplier=1.6 (violates >=1.45 hierarchy against hero=1.8)
    // - overlapping y anchors
    // - tight 0.24s timing with 200ms+200ms animations
    // - low-contrast light text on bright p10=0.92
    const s0 = raw.scenes[0];
    s0.elements = [
      {
        ...s0.elements[0],
        id: 'el_hero',
        role: 'hero',
        start: 0.2,
        end: 0.45,
        anchor: { x: 0.5, y: 0.5, align: 'center' },
        typography: { ...s0.elements[0].typography, scaleMultiplier: 1.8, color: '#F4F1EA' },
        motion: { ...s0.elements[0].motion, enterType: 'spring_pop', rotationDeg: 8, enterDurationMs: 220, exitDurationMs: 180 },
      },
      {
        ...s0.elements[0],
        id: 'el_sup',
        role: 'support',
        start: 0.2,
        end: 0.45,
        anchor: { x: 0.5, y: 0.51, align: 'center' },
        typography: { ...s0.elements[0].typography, scaleMultiplier: 1.6, color: '#F4F1EA' },
        motion: { ...s0.elements[0].motion, enterType: 'fade_drift', rotationDeg: 0 },
      },
      {
        ...s0.elements[0],
        id: 'el_extra',
        role: 'support',
        anchor: { x: 0.5, y: 0.7, align: 'center' },
      },
    ];

    const { composition, report } = validator.validateAndCorrectComposition(
      raw,
      brief,
      (t, _r, _w, fs) => t.length * fs * 0.55
    );

    const codes = new Set(report.diagnostics.map((d) => d.code));
    assert.ok(codes.has('DENSITY_REDUCED'), 'Must reduce simultaneous density');
    assert.ok(codes.has('STYLE_CONSISTENCY_CLAMPED'), 'Must clamp Editorial rotation/spring_pop');
    const validatedEdHero = composition.scenes[0].elements.find((e) => e.id === 'el_hero');
    assert.ok(validatedEdHero, 'Validated Editorial hero element must exist');
    assert.equal(validatedEdHero.motion.enterType, 'fade_drift', 'Editorial spring_pop must clamp to fade_drift');
    assert.equal(validatedEdHero.motion.rotationDeg, 0, 'Editorial rotationDeg must clamp to 0');
    assert.ok(
      report.diagnostics.some(
        (d) =>
          d.code === 'STYLE_CONSISTENCY_CLAMPED' &&
          d.sceneId === s0.id &&
          d.elementId === 'el_hero'
      ),
      'Editorial STYLE_CONSISTENCY_CLAMPED diagnostic must carry sceneId and elementId'
    );
    assert.ok(codes.has('HERO_SUPPORT_HIERARCHY_ADJUSTED'), 'Must adjust support scale to preserve hierarchy');
    assert.ok(codes.has('ELEMENT_OVERLAP_RESOLVED'), 'Must resolve element overlap');
    assert.ok(codes.has('TIMING_BUDGET_COMPRESSED'), 'Must compress animation durations for short element');
    assert.ok(codes.has('CONTRAST_ESCALATED'), 'Must escalate contrast on bright background');
    assert.equal(composition.scenes[0].elements.length, 2);
  }

  // 2. Bounded replanning loop capped at 2 correction passes (3 total evaluations) + safe fallback
  {
    const repBrief = structuredClone(baseDir.brief);
    // Force both scenes to identical family + region + align to trigger REPETITIVE_LAYOUT_DETECTED
    repBrief.scenes[0].targetFamily = 'editorial_eyebrow_hero';
    repBrief.scenes[1].targetFamily = 'editorial_eyebrow_hero';
    repBrief.scenes[0].targetRegion = 'lower';
    repBrief.scenes[1].targetRegion = 'lower';
    repBrief.scenes[0].targetAlign = 'center';
    repBrief.scenes[1].targetAlign = 'center';

    const capped = validator.validateAndReplanWithCap(
      repBrief,
      (b) => buildRawCompositionFromBrief(b, 1700000000000)
    );
    assert.ok(capped.validation.passesUsed <= 2, 'Must cap correction passes at 2');
    assert.ok(capped.validation.totalEvaluations <= 3, 'Total evaluations must be <= 3');
    assert.equal(capped.validation.maxCorrectionPasses, 2);
    assert.equal(capped.validation.valid, true);
    assert.notEqual(
      capped.brief.scenes[1].targetFamily,
      'editorial_eyebrow_hero',
      'Bounded replanning should diversify repetitive scene'
    );

    // Schema fallback when composition cannot be valid
    const badResult = validator.validateAndReplanWithCap(
      repBrief,
      () => ({
        schemaVersion: 1,
        styleId: 'editorial',
        generatedAt: 1700000000000,
        scenes: [
          {
            id: 'broken',
            templateId: 'editorial_eyebrow_hero',
            start: 5,
            end: 2, // Invalid end < start
            elements: [],
          },
        ],
      })
    );
    assert.equal(badResult.validation.fallbackApplied, true);
    assert.equal(badResult.validation.valid, true);
    assert.equal(badResult.composition.scenes.length, 0);
    assert.ok(badResult.validation.diagnostics.some((d) => d.code === 'SCHEMA_FALLBACK_APPLIED'));
  }

  // 3. Renderer: slide_up clip-rect reveal mask, style-locked easing, and scene transition isolation
  {
    renderer.clearMotionSceneLayoutCache();
    const slideEl = {
      id: 'el_slide',
      text: 'Reveal',
      role: 'hero',
      start: 0.0,
      end: 2.0,
      anchor: { x: 0.5, y: 0.5, align: 'center' },
      typography: { fontRole: 'serif_italic', weight: 600, scaleMultiplier: 1.8, transform: 'none', color: '#F4F1EA', letterSpacingRatio: 0.1 },
      motion: { enterType: 'slide_up', enterDurationMs: 300, exitType: 'fade', exitDurationMs: 150, scaleFrom: 0.98, scalePeak: 1.0, scaleTo: 1.0, translateXRatio: 0, translateYRatio: 0.12, rotationDeg: 0, opacityFrom: 0, opacityTo: 1 },
      layer: 'front',
    };

    const animMidEnter = renderer.computeElementAnimationState(slideEl, 0.15, 60);
    assert.ok(animMidEnter.clipRevealRatio > 0 && animMidEnter.clipRevealRatio < 1, 'slide_up must compute partial clipRevealRatio during entrance');

    const comp = {
      schemaVersion: 1,
      styleId: 'editorial',
      generatedAt: 1,
      scenes: [
        { id: 'sc_0', templateId: 'editorial_eyebrow_hero', start: 0, end: 2, elements: [slideEl] },
        {
          id: 'sc_1',
          templateId: 'editorial_solo_statement',
          start: 2,
          end: 4,
          elements: [
            {
              ...slideEl,
              id: 'el_drift',
              start: 2,
              end: 4,
              typography: { ...slideEl.typography, letterSpacingRatio: 0 },
              motion: { ...slideEl.motion, enterType: 'fade_drift', enterDurationMs: 200 },
            },
          ],
        },
      ],
    };

    // Render mid-entrance of sc_0 -> must apply rect() + clip() and balance save/restore
    const mockA = makeA4MockCanvas();
    renderer.renderCompositionSceneFrame(mockA.ctx, comp, 0.15, { width: 1080, height: 1920, aspectRatio: '9:16' });
    assert.equal(mockA.calls.rectCalls.length, 1, 'slide_up entrance must apply clip rect');
    assert.equal(mockA.calls.clipCount, 1);
    assert.equal(mockA.calls.saveCount, mockA.calls.restoreCount);

    // Style-locked easing: fade_drift Editorial hold drift > 1.0 after entrance settles
    const driftHold = renderer.computeElementAnimationState(comp.scenes[1].elements[0], 3.5, 60);
    assert.ok(driftHold.scale > 1.0 && driftHold.scale <= 1.02, 'Editorial fade_drift should gently drift during hold');

    // Scene transition isolation: sc_1 (letterSpacingRatio=0) must NOT inherit sc_0's 0.1 letterSpacing
    renderer.renderCompositionSceneFrame(mockA.ctx, comp, 2.5, { width: 1080, height: 1920, aspectRatio: '9:16' });
    assert.equal(mockA.calls.letterSpacingsPerDraw[1], '0px', 'letterSpacing must reset cleanly across scenes');

    // Bidirectional style lock: Kinetic must clamp fade_drift -> spring_pop, while preserving word_reveal
    const kinDir = (
      await director.directFromAnalysis(analysis, {
        styleId: 'kinetic',
        aspectRatio: '9:16',
        generatedAt: 1700000000000,
      })
    ).value;
    const kinRaw = buildRawCompositionFromBrief(kinDir.brief, 1700000000000);
    kinRaw.scenes[0].elements[0].motion.enterType = 'fade_drift';
    kinRaw.scenes[0].elements[0].motion.scalePeak = 1.0;
    const kinValidated = validator.validateAndCorrectComposition(
      kinRaw,
      kinDir.brief,
      (t, _r, _w, fs) => t.length * fs * 0.55
    );
    assert.equal(kinValidated.composition.styleId, 'kinetic');
    assert.equal(kinValidated.composition.scenes[0].elements[0].motion.enterType, 'spring_pop');
    assert.ok(kinValidated.composition.scenes[0].elements[0].motion.scalePeak >= 1.08);
    assert.ok(
      kinValidated.report.diagnostics.some(
        (d) =>
          d.code === 'STYLE_CONSISTENCY_CLAMPED' &&
          d.sceneId === kinRaw.scenes[0].id &&
          d.elementId === kinRaw.scenes[0].elements[0].id
      ),
      'Kinetic fade_drift must emit STYLE_CONSISTENCY_CLAMPED diagnostic'
    );

    // Measurable renderer difference: Kinetic spring_pop overshoots scale > 1.05 mid-entrance,
    // whereas Editorial fade_drift stays <= 1.0 during entrance and drifts gently (1.0..1.02) in hold.
    const kinSpringEl = {
      ...slideEl,
      id: 'el_kin_spring',
      start: 0,
      end: 2,
      motion: {
        ...slideEl.motion,
        enterType: 'spring_pop',
        enterDurationMs: 180,
        scaleFrom: 0.78,
        scalePeak: 1.14,
        scaleTo: 1.0,
      },
    };
    const edDriftEl = {
      ...slideEl,
      id: 'el_ed_drift',
      start: 0,
      end: 2,
      motion: {
        ...slideEl.motion,
        enterType: 'fade_drift',
        enterDurationMs: 220,
        scaleFrom: 0.96,
        scalePeak: 1.0,
        scaleTo: 1.0,
        rotationDeg: 0,
      },
    };
    const kinAtPeak = renderer.computeElementAnimationState(kinSpringEl, 0.117, 60);
    const edAtSameEnter = renderer.computeElementAnimationState(edDriftEl, 0.117, 60);
    assert.ok(kinAtPeak.scale > 1.08, 'Kinetic spring_pop must overshoot above 1.08 at peak');
    assert.ok(edAtSameEnter.scale <= 1.0, 'Editorial fade_drift must not overshoot during entrance');
    const kinSettled = renderer.computeElementAnimationState(kinSpringEl, 1.5, 60);
    const edHoldDrift = renderer.computeElementAnimationState(edDriftEl, 1.5, 60);
    assert.equal(Number(kinSettled.scale.toFixed(3)), 1.0, 'Kinetic settles to 1.0 after spring');
    assert.ok(edHoldDrift.scale > 1.005 && edHoldDrift.scale <= 1.02, 'Editorial fade_drift drifts gently in hold');
  }

  console.log('ALL A4 QUALITY & RENDERER TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
