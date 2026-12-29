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

const { ClipAnalyzer } = loadTsModule('src/ai/clipAnalyzer.ts');
const { HybridCreativeDirector } = loadTsModule('src/ai/creativeDirector.ts');
const { validateCreativeBrief } = loadTsModule('src/shared/creativeBrief.ts');
const { validateMotionComposition } = loadTsModule('src/shared/motionComposition.ts');
const { executeDesignDecisions, validateAndCorrectComposition } = loadTsModule('src/ai/designDecisionEngine.ts');

function makeSolidFrame(timestamp, r, g, b, faceBoxes = [], faceAvail = false) {
  const width = 64;
  const height = 36;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    rgba[p] = r;
    rgba[p + 1] = g;
    rgba[p + 2] = b;
    rgba[p + 3] = 255;
  }
  return { timestamp, width, height, rgba, faceBoxes, faceDetectionAvailable: faceAvail };
}

function makeSinePcm(durationSec, segments) {
  const sr = 16000;
  const pcm = new Float32Array(Math.round(durationSec * sr));
  for (const seg of segments) {
    const s0 = Math.max(0, Math.floor(seg.start * sr));
    const s1 = Math.min(pcm.length, Math.floor(seg.end * sr));
    for (let i = s0; i < s1; i++) {
      pcm[i] = seg.amp * Math.sin((2 * Math.PI * 220 * i) / sr);
    }
  }
  return pcm;
}

const contrastCaptions = {
  language: 'en',
  modelId: 'whisper-tiny',
  backendUsed: 'wasm',
  generatedAt: 1700000000000,
  segments: [
    {
      text: 'Everyone talks about making money online.',
      start: 0.2,
      end: 2.3,
      words: [
        { word: 'Everyone', start: 0.2, end: 0.55 },
        { word: 'talks', start: 0.6, end: 0.85 },
        { word: 'about', start: 0.9, end: 1.15 },
        { word: 'making', start: 1.2, end: 1.5 },
        { word: 'money', start: 1.55, end: 1.9 },
        { word: 'online.', start: 1.95, end: 2.3 },
      ],
    },
    {
      text: 'But nobody tells you how difficult it is.',
      start: 3.1,
      end: 5.4,
      words: [
        { word: 'But', start: 3.1, end: 3.3 },
        { word: 'nobody', start: 3.35, end: 3.7 },
        { word: 'tells', start: 3.75, end: 4.0 },
        { word: 'you', start: 4.05, end: 4.25 },
        { word: 'how', start: 4.3, end: 4.5 },
        { word: 'difficult', start: 4.55, end: 5.05 },
        { word: 'it', start: 5.1, end: 5.2 },
        { word: 'is.', start: 5.25, end: 5.4 },
      ],
    },
    {
      text: 'To get your first customer.',
      start: 6.2,
      end: 8.2,
      words: [
        { word: 'To', start: 6.2, end: 6.35 },
        { word: 'get', start: 6.4, end: 6.65 },
        { word: 'your', start: 6.7, end: 6.95 },
        { word: 'first', start: 7.0, end: 7.5 },
        { word: 'customer.', start: 7.55, end: 8.2 },
      ],
    },
  ],
};

const proofCaptions = {
  language: 'en',
  modelId: 'whisper-tiny',
  backendUsed: 'wasm',
  generatedAt: 1700000000000,
  segments: [
    {
      text: 'Most creators quit early.',
      start: 0.2,
      end: 1.8,
      words: [
        { word: 'Most', start: 0.2, end: 0.5 },
        { word: 'creators', start: 0.55, end: 1.0 },
        { word: 'quit', start: 1.05, end: 1.4 },
        { word: 'early.', start: 1.45, end: 1.8 },
      ],
    },
    {
      text: 'Over 85% stop before month three.',
      start: 2.6,
      end: 4.8,
      words: [
        { word: 'Over', start: 2.6, end: 2.85 },
        { word: '85%', start: 2.9, end: 3.55 },
        { word: 'stop', start: 3.6, end: 3.95 },
        { word: 'before', start: 4.0, end: 4.25 },
        { word: 'month', start: 4.3, end: 4.5 },
        { word: 'three.', start: 4.55, end: 4.8 },
      ],
    },
  ],
};

async function runTests() {
  console.log('--- Clipki A3: AI Creative Director Tests ---');

  const analyzer = new ClipAnalyzer();
  const director = new HybridCreativeDirector({ clipAnalyzer: analyzer });

  // 1-5: Content interpretation, narrative structure, contrast/hero selection, CreativeBrief schema
  {
    const pcm = makeSinePcm(8.5, [
      { start: 0.2, end: 2.3, amp: 0.35 },
      { start: 3.1, end: 5.4, amp: 0.65 },
      { start: 6.2, end: 8.2, amp: 0.9 },
    ]);
    const analysisRes = await analyzer.analyzeClip({
      clipId: 'clip_contrast_1',
      trimStart: 0,
      trimEnd: 8.5,
      aiCaptions: contrastCaptions,
      pcm16k: pcm,
      frameSampler: async (ts) => ts.map((t) => makeSolidFrame(t, 20, 22, 28)),
    });
    assert.equal(analysisRes.status, 'completed');

    const edOutcome = await director.directFromAnalysis(analysisRes.value, {
      styleId: 'editorial',
      aspectRatio: '9:16',
      generatedAt: 1700000000000,
    });
    assert.equal(edOutcome.status, 'completed');
    const { brief, composition, validation } = edOutcome.value;

    assert.equal(validateCreativeBrief(brief).valid, true);
    assert.equal(validateMotionComposition(composition).valid, true);
    assert.equal(validation.valid, true);

    assert.equal(brief.narrativeStructure.arcPattern, 'setup_contrast_payoff');
    assert.equal(brief.interpretedUnits[0].narrativeRole, 'context');
    assert.equal(brief.interpretedUnits[1].narrativeRole, 'contrast');
    assert.ok(
      brief.interpretedUnits[2].heroCandidate.text.toLowerCase().includes('customer'),
      'Payoff unit should select customer hero concept'
    );
    assert.ok(brief.coreMessage.heroConcept.length > 0);
    assert.equal(brief.coreMessage.provenance, 'heuristic');

    // Proof metric arc test
    const proofAnalysis = await analyzer.analyzeClip({
      clipId: 'clip_proof',
      trimStart: 0,
      trimEnd: 5.0,
      aiCaptions: proofCaptions,
      frameSampler: async (ts) => ts.map((t) => makeSolidFrame(t, 235, 232, 225)),
    });
    const proofDir = await director.directFromAnalysis(proofAnalysis.value, {
      styleId: 'kinetic',
      aspectRatio: '9:16',
      generatedAt: 1700000000000,
    });
    assert.equal(proofDir.status, 'completed');
    assert.equal(proofDir.value.brief.narrativeStructure.arcPattern, 'hook_proof_close');
    assert.ok(proofDir.value.brief.interpretedUnits.some((u) => u.narrativeRole === 'proof_metric'));
  }

  // 6-9: Editorial vs Kinetic differentiation, typography hierarchy, composition & motion variety
  {
    const analysisRes = await analyzer.analyzeClip({
      clipId: 'clip_diff_styles',
      trimStart: 0,
      trimEnd: 8.5,
      aiCaptions: contrastCaptions,
      pcm16k: makeSinePcm(8.5, [{ start: 0.2, end: 8.2, amp: 0.7 }]),
      frameSampler: async (ts) => ts.map((t) => makeSolidFrame(t, 22, 24, 30)),
    });

    const ed = (
      await director.directFromAnalysis(analysisRes.value, {
        styleId: 'editorial',
        aspectRatio: '9:16',
        generatedAt: 1700000000000,
      })
    ).value;
    const kin = (
      await director.directFromAnalysis(analysisRes.value, {
        styleId: 'kinetic',
        aspectRatio: '9:16',
        generatedAt: 1700000000000,
      })
    ).value;

    // Editorial must NEVER have rotation or spring_pop
    for (const sc of ed.composition.scenes) {
      for (const el of sc.elements) {
        assert.equal(el.motion.rotationDeg, 0, 'Editorial must not rotate');
        assert.notEqual(el.motion.enterType, 'spring_pop', 'Editorial must not spring_pop');
      }
    }

    // Kinetic uses display fonts, spring_pop / word_reveal, and accent pills or rotation
    const kinUsesDisplay = kin.composition.scenes.some((sc) =>
      sc.elements.some((el) => el.typography.fontRole === 'display')
    );
    const kinUsesSpringOrReveal = kin.composition.scenes.some((sc) =>
      sc.elements.some(
        (el) => el.motion.enterType === 'spring_pop' || el.motion.enterType === 'word_reveal'
      )
    );
    assert.equal(kinUsesDisplay, true);
    assert.equal(kinUsesSpringOrReveal, true);

    // Anti-repetition: consecutive scenes must not repeat identical templateId
    for (let i = 1; i < ed.composition.scenes.length; i++) {
      assert.notEqual(
        ed.composition.scenes[i].templateId,
        ed.composition.scenes[i - 1].templateId,
        'Consecutive Editorial scenes should vary composition family'
      );
    }
    for (let i = 1; i < kin.composition.scenes.length; i++) {
      assert.notEqual(
        kin.composition.scenes[i].templateId,
        kin.composition.scenes[i - 1].templateId,
        'Consecutive Kinetic scenes should vary composition family'
      );
    }
  }

  // 10 & 11: Subject awareness (face obstruction avoidance) & Aspect ratios
  {
    const faceBoxLower = [{ x: 0.25, y: 0.62, width: 0.5, height: 0.25, confidence: 0.95 }];
    const analysisWithFace = await analyzer.analyzeClip({
      clipId: 'clip_face_lower',
      trimStart: 0,
      trimEnd: 8.5,
      aiCaptions: contrastCaptions,
      frameSampler: async (ts) => ts.map((t) => makeSolidFrame(t, 25, 25, 30, faceBoxLower, true)),
    });

    for (const aspectRatio of ['9:16', '16:9', '1:1', '4:5']) {
      const out = await director.directFromAnalysis(analysisWithFace.value, {
        styleId: 'editorial',
        aspectRatio,
        generatedAt: 1700000000000,
      });
      assert.equal(out.status, 'completed');
      assert.equal(validateMotionComposition(out.value.composition).valid, true);
      // Lower band is blocked by face -> elements should avoid y in [0.62, 0.87] center
      const firstHero = out.value.composition.scenes[0].elements.find((e) => e.role === 'hero');
      assert.ok(firstHero);
      const inLowerCenter =
        firstHero.anchor.align === 'center' && firstHero.anchor.y >= 0.60 && firstHero.anchor.y <= 0.86;
      assert.equal(inLowerCenter, false, `Must avoid face box in ${aspectRatio}`);
    }
  }

  // 12 & 13: Determinism & Validation correction (overflow + style clamp + contrast)
  {
    const analysisRes = await analyzer.analyzeClip({
      clipId: 'clip_det',
      trimStart: 0,
      trimEnd: 8.5,
      aiCaptions: contrastCaptions,
      frameSampler: async (ts) => ts.map((t) => makeSolidFrame(t, 240, 240, 240)),
    });

    const r1 = await director.directFromAnalysis(analysisRes.value, {
      styleId: 'editorial',
      aspectRatio: '16:9',
      generatedAt: 1700000000000,
    });
    const r2 = await director.directFromAnalysis(analysisRes.value, {
      styleId: 'editorial',
      aspectRatio: '16:9',
      generatedAt: 1700000000000,
    });
    assert.deepEqual(r1.value.brief, r2.value.brief);
    assert.deepEqual(r1.value.composition, r2.value.composition);

    // Force an invalid Editorial rotation + overflowing width into validator -> must correct deterministically
    const brokenComp = structuredClone(r1.value.composition);
    brokenComp.scenes[0].elements[0].motion.rotationDeg = 12;
    brokenComp.scenes[0].elements[0].motion.enterType = 'spring_pop';
    const { composition: fixed, report } = validateAndCorrectComposition(
      brokenComp,
      r1.value.brief,
      () => 5000 // Simulate massive text overflow
    );
    assert.equal(fixed.scenes[0].elements[0].motion.rotationDeg, 0);
    assert.notEqual(fixed.scenes[0].elements[0].motion.enterType, 'spring_pop');
    assert.ok(report.correctionsApplied >= 2);
    assert.ok(report.diagnostics.some((d) => d.code === 'TEXT_OVERFLOW_SCALED'));
    assert.ok(report.diagnostics.some((d) => d.code === 'STYLE_CONSISTENCY_CLAMPED'));
  }

  // 14 & 15: Graceful fallback on empty/missing transcript + missing visual observations
  {
    const emptyAnalysis = await analyzer.analyzeClip({
      clipId: 'clip_empty',
      trimStart: 0,
      trimEnd: 4,
    });
    const out = await director.directFromAnalysis(emptyAnalysis.value, {
      styleId: 'kinetic',
      aspectRatio: '9:16',
      generatedAt: 1700000000000,
    });
    assert.equal(out.status, 'completed');
    assert.equal(validateCreativeBrief(out.value.brief).valid, true);
    assert.equal(validateMotionComposition(out.value.composition).valid, true);
    assert.equal(out.value.composition.scenes.length, 0);
  }

  // 16: Cancellation & stale-result protection
  {
    const slowClipPromise = director.directClip(
      {
        clipId: 'clip_old',
        trimStart: 0,
        trimEnd: 5,
        aiCaptions: contrastCaptions,
        frameSampler: async (ts, signal) => {
          await new Promise((r) => setTimeout(r, 40));
          if (signal.aborted) return [];
          return ts.map((t) => makeSolidFrame(t, 20, 20, 20));
        },
      },
      { styleId: 'editorial', contextKey: 'dir_ctx' }
    );

    const newClipPromise = director.directClip(
      {
        clipId: 'clip_new',
        trimStart: 0,
        trimEnd: 5,
        aiCaptions: proofCaptions,
      },
      { styleId: 'kinetic', contextKey: 'dir_ctx' }
    );

    const [oldOut, newOut] = await Promise.all([slowClipPromise, newClipPromise]);
    assert.equal(oldOut.status, 'cancelled', 'Stale direction job must be cancelled');
    assert.equal(newOut.status, 'completed');
    assert.equal(newOut.value.brief.clipId, 'clip_new');
  }

  // 17. Round 1: Canvas measurement precedence, single-context reuse, & headless fallback
  {
    const analysisRes = await analyzer.analyzeClip({
      clipId: 'clip_meas',
      trimStart: 0,
      trimEnd: 8.5,
      aiCaptions: contrastCaptions,
      frameSampler: async (ts) => ts.map((t) => makeSolidFrame(t, 20, 20, 25)),
    });

    // Headless fallback
    const headlessOut = await director.directFromAnalysis(analysisRes.value, {
      styleId: 'editorial',
      aspectRatio: '9:16',
      generatedAt: 1700000000000,
    });
    assert.equal(headlessOut.value.validation.measurementSource, 'fallback_headless');

    // Explicit callback takes precedence even when OffscreenCanvas exists
    let explicitCalls = 0;
    let offscreenCreated = 0;
    const origOffscreen = globalThis.OffscreenCanvas;
    globalThis.OffscreenCanvas = class FakeOffscreenCanvas {
      constructor(w, h) {
        this.width = w;
        this.height = h;
        offscreenCreated += 1;
      }
      getContext() {
        return {
          font: '',
          measureText: (txt) => ({ width: txt.length * 10 }),
        };
      }
    };
    try {
      const explicitOut = await director.directFromAnalysis(analysisRes.value, {
        styleId: 'editorial',
        aspectRatio: '9:16',
        generatedAt: 1700000000000,
        measureTextWidth: (txt) => {
          explicitCalls += 1;
          return txt.length * 12;
        },
      });
      assert.equal(explicitOut.value.validation.measurementSource, 'explicit');
      assert.ok(explicitCalls > 0);
      assert.equal(offscreenCreated, 0, 'Explicit callback must take precedence over OffscreenCanvas');

      // Browser-capable OffscreenCanvas creates at most ONE context per execution
      offscreenCreated = 0;
      const canvasOut = await director.directFromAnalysis(analysisRes.value, {
        styleId: 'editorial',
        aspectRatio: '9:16',
        generatedAt: 1700000000000,
      });
      assert.equal(canvasOut.value.validation.measurementSource, 'canvas');
      assert.equal(offscreenCreated, 1, 'Must reuse one measurement context per execution');
    } finally {
      globalThis.OffscreenCanvas = origOffscreen;
    }
  }

  // 18. Round 1: All 12 composition families produce genuinely distinct MotionCompositionData
  {
    const analysisRes = await analyzer.analyzeClip({
      clipId: 'clip_12_fam',
      trimStart: 0,
      trimEnd: 8.5,
      aiCaptions: contrastCaptions,
      frameSampler: async (ts) => ts.map((t) => makeSolidFrame(t, 20, 20, 25)),
    });
    const baseEd = (
      await director.directFromAnalysis(analysisRes.value, {
        styleId: 'editorial',
        aspectRatio: '9:16',
        generatedAt: 1700000000000,
      })
    ).value.brief;
    const baseKin = (
      await director.directFromAnalysis(analysisRes.value, {
        styleId: 'kinetic',
        aspectRatio: '9:16',
        generatedAt: 1700000000000,
      })
    ).value.brief;

    const edFamilies = [
      'editorial_eyebrow_hero',
      'editorial_hero_subline',
      'editorial_asymmetric_column',
      'editorial_upper_headline',
      'editorial_solo_statement',
      'editorial_split_callout',
    ];
    const edSignatures = new Set();
    for (const fam of edFamilies) {
      const b = structuredClone(baseEd);
      b.scenes = [ { ...b.scenes[1], targetFamily: fam } ];
      b.interpretedUnits = [ b.interpretedUnits[1] ];
      const { composition } = executeDesignDecisions(b);
      const els = composition.scenes[0].elements;
      assert.equal(validateMotionComposition(composition).valid, true);
      const sig = JSON.stringify(
        els.map((e) => [e.role, e.anchor.align, Math.round(e.anchor.y * 10), e.motion.enterType])
      );
      edSignatures.add(sig);
    }
    assert.equal(edSignatures.size, 6, 'All 6 Editorial families must produce distinct visual structures');

    const kinFamilies = [
      'kinetic_solo_punch',
      'kinetic_word_escalation',
      'kinetic_hero_with_pill',
      'kinetic_diagonal_cascade',
      'kinetic_upper_hook',
      'kinetic_contrast_flip',
    ];
    const kinSignatures = new Set();
    for (const fam of kinFamilies) {
      const b = structuredClone(baseKin);
      b.scenes = [ { ...b.scenes[1], targetFamily: fam } ];
      b.interpretedUnits = [ b.interpretedUnits[1] ];
      const { composition } = executeDesignDecisions(b);
      const els = composition.scenes[0].elements;
      assert.equal(validateMotionComposition(composition).valid, true);
      const sig = JSON.stringify(
        els.map((e) => [e.role, e.anchor.align, Math.round(e.anchor.x * 10), Math.round(e.anchor.y * 10)])
      );
      kinSignatures.add(sig);
    }
    assert.equal(kinSignatures.size, 6, 'All 6 Kinetic families must produce distinct visual structures');
  }

  // 19. Round 1: Face-obstruction full-scene check, no-safe-region warning, & missing face data
  {
    const baseAnalysis = (
      await analyzer.analyzeClip({
        clipId: 'clip_face_cases',
        trimStart: 0,
        trimEnd: 8.5,
        aiCaptions: contrastCaptions,
        frameSampler: async (ts) => ts.map((t) => makeSolidFrame(t, 20, 20, 25, [], false)),
      })
    ).value;
    const noFaceDir = (
      await director.directFromAnalysis(baseAnalysis, { styleId: 'editorial', generatedAt: 1700000000000 })
    ).value;
    assert.ok(
      noFaceDir.validation.diagnostics.some((d) => d.code === 'FACE_DATA_UNAVAILABLE'),
      'Must emit FACE_DATA_UNAVAILABLE when face detection was unavailable'
    );

    // Case where face boxes cover ALL 4 candidate regions -> must emit FACE_OBSTRUCTION_UNRESOLVED, NOT reanchored
    const allBlockedBrief = structuredClone(noFaceDir.brief);
    allBlockedBrief.subjectConstraints.faceDetectionAvailable = true;
    allBlockedBrief.interpretedUnits[0].visualSnapshot.activeFaceBoxes = [
      { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
    ];
    const { report: blockedReport } = validateAndCorrectComposition(
      noFaceDir.composition,
      allBlockedBrief,
      (t, _r, _w, fs) => t.length * fs * 0.55
    );
    assert.ok(
      blockedReport.diagnostics.some((d) => d.code === 'FACE_OBSTRUCTION_UNRESOLVED'),
      'Must warn when no safe region exists'
    );
    assert.equal(
      blockedReport.diagnostics.some((d) => d.code === 'FACE_OBSTRUCTION_REANCHORED'),
      false,
      'Must never claim FACE_OBSTRUCTION_REANCHORED when obstruction remains'
    );
  }

  // 20. Round 1: Strengthened CreativeBrief validation
  {
    const analysisRes = (
      await analyzer.analyzeClip({
        clipId: 'clip_brief_val',
        trimStart: 0,
        trimEnd: 5.0,
        aiCaptions: proofCaptions,
      })
    ).value;
    const validBrief = (
      await director.directFromAnalysis(analysisRes, {
        styleId: 'editorial',
        generatedAt: 1700000000000,
      })
    ).value.brief;
    assert.equal(validateCreativeBrief(validBrief).valid, true);

    // Invalid style-family combination
    const badFam = structuredClone(validBrief);
    badFam.scenes[0].targetFamily = 'kinetic_solo_punch';
    assert.equal(validateCreativeBrief(badFam).valid, false);

    // Invalid confidence > 1
    const badConf = structuredClone(validBrief);
    badConf.coreMessage.confidence = 1.5;
    assert.equal(validateCreativeBrief(badConf).valid, false);

    // Invalid word reference not in unit
    const badWordRef = structuredClone(validBrief);
    badWordRef.interpretedUnits[0].heroCandidate.sourceWordIndices = [999];
    assert.equal(validateCreativeBrief(badWordRef).valid, false);

    // Scene referencing unknown unitId
    const badUnitRef = structuredClone(validBrief);
    badUnitRef.scenes[0].unitId = 'nonexistent_unit';
    assert.equal(validateCreativeBrief(badUnitRef).valid, false);
  }

  // 21. Round 1: Determinism of creative decisions independent of wall-clock generatedAt
  {
    const analysisRes = (
      await analyzer.analyzeClip({
        clipId: 'clip_det_wallclock',
        trimStart: 0,
        trimEnd: 8.5,
        aiCaptions: contrastCaptions,
      })
    ).value;
    const run1 = (await director.directFromAnalysis(analysisRes, { styleId: 'kinetic' })).value;
    await new Promise((r) => setTimeout(r, 15));
    const run2 = (await director.directFromAnalysis(analysisRes, { styleId: 'kinetic' })).value;
    assert.deepEqual(run1.brief.scenes, run2.brief.scenes);
    assert.deepEqual(run1.brief.coreMessage, run2.brief.coreMessage);
    assert.deepEqual(run1.composition.scenes, run2.composition.scenes);
  }

  // 22. Round 2: Final face-obstruction verification after overlap resolution + multi-face/multi-element
  {
    const baseAnalysis = (
      await analyzer.analyzeClip({
        clipId: 'clip_face_r2',
        trimStart: 0,
        trimEnd: 8.5,
        aiCaptions: contrastCaptions,
        frameSampler: async (ts) =>
          ts.map((t) =>
            makeSolidFrame(
              t,
              20,
              20,
              25,
              [
                { x: 0.2, y: 0.62, width: 0.6, height: 0.25, confidence: 0.95 }, // blocks lower
                { x: 0.05, y: 0.4, width: 0.3, height: 0.2, confidence: 0.9 },  // blocks left_col
              ],
              true
            )
          ),
      })
    ).value;

    // A: Multi-face, multi-element -> successfully re-anchors to upper and clears final check
    const goodDir = (
      await director.directFromAnalysis(baseAnalysis, {
        styleId: 'editorial',
        aspectRatio: '9:16',
        generatedAt: 1700000000000,
      })
    ).value;
    assert.equal(
      goodDir.validation.diagnostics.some((d) => d.code === 'FACE_OBSTRUCTION_UNRESOLVED'),
      false,
      'Cleanly re-anchored multi-element scene should have zero unresolved face obstruction'
    );

    // B: Element initially repositioned to upper, then pushed into a second face at y=0.28..0.38 by overlap resolution
    const overlapBrief = structuredClone(goodDir.brief);
    overlapBrief.interpretedUnits[1].visualSnapshot.activeFaceBoxes = [
      { x: 0.2, y: 0.65, width: 0.6, height: 0.25 }, // blocks lower (triggers reposition to upper ~0.21)
      { x: 0.2, y: 0.26, width: 0.6, height: 0.14 }, // sits right below upper where overlap push lands element 2!
      { x: 0.05, y: 0.35, width: 0.4, height: 0.25 },
      { x: 0.55, y: 0.35, width: 0.4, height: 0.25 },
    ];
    const compWithOverlap = structuredClone(goodDir.composition);
    // Force scene 1 elements into lower so step 4 repositions to upper, then overlap pushes el[1] into y=0.26..0.40 face
    compWithOverlap.scenes[1].elements.forEach((el) => {
      el.anchor = { x: 0.5, y: 0.74, align: 'center' };
    });
    const { report: overlapReport } = validateAndCorrectComposition(
      compWithOverlap,
      overlapBrief,
      (t, _r, _w, fs) => t.length * fs * 0.55
    );
    assert.ok(
      overlapReport.diagnostics.some((d) => d.code === 'FACE_OBSTRUCTION_UNRESOLVED'),
      'Final verification must catch overlap pushing element into face box'
    );
    assert.equal(
      overlapReport.diagnostics.some(
        (d) => d.sceneId === compWithOverlap.scenes[1].id && d.code === 'FACE_OBSTRUCTION_REANCHORED'
      ),
      false,
      'Must NOT emit FACE_OBSTRUCTION_REANCHORED when final layout still overlaps face'
    );
  }

  // 23. Round 2: Complete CreativeBrief nested runtime validation (never throws)
  {
    const baseAnalysis = (
      await analyzer.analyzeClip({
        clipId: 'clip_nested_val',
        trimStart: 0,
        trimEnd: 5.0,
        aiCaptions: proofCaptions,
      })
    ).value;
    const validBrief = (
      await director.directFromAnalysis(baseAnalysis, {
        styleId: 'kinetic',
        generatedAt: 1700000000000,
      })
    ).value.brief;

    const badPacing = structuredClone(validBrief);
    badPacing.narrativeStructure.dominantPacing = 'frantic';
    assert.equal(validateCreativeBrief(badPacing).valid, false);

    const badCaseStrategy = structuredClone(validBrief);
    badCaseStrategy.typographyDirection.caseStrategy = '   ';
    assert.equal(validateCreativeBrief(badCaseStrategy).valid, false);

    const badPill = structuredClone(validBrief);
    badPill.colourDirection.pillBgColor = '';
    assert.equal(validateCreativeBrief(badPill).valid, false);

    const badFaceBox = structuredClone(validBrief);
    badFaceBox.interpretedUnits[0].visualSnapshot.activeFaceBoxes = [{ x: 0.2, y: 0.2, width: 0, height: 0.2 }];
    assert.equal(validateCreativeBrief(badFaceBox).valid, false);

    const badLum = structuredClone(validBrief);
    badLum.interpretedUnits[0].visualSnapshot.meanLuminance = 1.5;
    assert.equal(validateCreativeBrief(badLum).valid, false);

    const badEnergy = structuredClone(validBrief);
    badEnergy.interpretedUnits[0].audioIntensity.meanEnergy = -0.2;
    assert.equal(validateCreativeBrief(badEnergy).valid, false);

    const badMotionIntent = structuredClone(validBrief);
    delete badMotionIntent.scenes[0].motionIntent.allowAccentPill;
    assert.equal(validateCreativeBrief(badMotionIntent).valid, false);

    // Null/malformed nested objects must return { valid: false, errors } without throwing
    const malformedNested = structuredClone(validBrief);
    malformedNested.interpretedUnits[0].heroCandidate = null;
    malformedNested.interpretedUnits[0].visualSnapshot = null;
    const resNull = validateCreativeBrief(malformedNested);
    assert.equal(resNull.valid, false);
    assert.ok(resNull.errors.length >= 2);
  }

  // 24. Final Hardening: Reordered scenes resolve unit by unitId & composition validation resolves by sceneId
  {
    const baseAnalysis = (
      await analyzer.analyzeClip({
        clipId: 'clip_reorder',
        trimStart: 0,
        trimEnd: 8.5,
        aiCaptions: contrastCaptions,
        frameSampler: async (ts) =>
          ts.map((t) =>
            t < 3.0
              ? makeSolidFrame(t, 240, 240, 240) // unit 0 is bright
              : makeSolidFrame(t, 15, 15, 20)    // units 1 & 2 are dark
          ),
      })
    ).value;
    const baseBrief = (
      await director.directFromAnalysis(baseAnalysis, {
        styleId: 'editorial',
        generatedAt: 1700000000000,
      })
    ).value.brief;

    // Reverse interpretedUnits order relative to brief.scenes (scenes stay chronological for MotionCompositionData)
    const reorderedBrief = structuredClone(baseBrief);
    reorderedBrief.interpretedUnits = [...reorderedBrief.interpretedUnits].reverse();
    const { composition: reorderedComp } = executeDesignDecisions(reorderedBrief);

    // Assert generated output for EVERY composition scene against its sceneBrief.unitId's hero text
    assert.equal(reorderedComp.scenes.length, reorderedBrief.scenes.length);
    for (const compScene of reorderedComp.scenes) {
      const matchingBriefScene = reorderedBrief.scenes.find((s) => s.sceneId === compScene.id);
      assert.ok(matchingBriefScene, `Missing CreativeSceneBrief for ${compScene.id}`);
      const referencedUnit = reorderedBrief.interpretedUnits.find(
        (u) => u.unitId === matchingBriefScene.unitId
      );
      assert.ok(referencedUnit, `Missing InterpretedSceneUnit for ${matchingBriefScene.unitId}`);
      assert.ok(
        compScene.elements.some((el) =>
          el.text.toLowerCase().includes(referencedUnit.heroCandidate.text.toLowerCase())
        ),
        `Scene ${compScene.id} must render hero text from referenced unitId ${referencedUnit.unitId}`
      );
    }

    // Also verify validateAndCorrectComposition when BOTH interpretedUnits and scenes are reversed simultaneously.
    // Locate units by unitId (never positional index): targetScene0's unit becomes bright (p10=0.92),
    // while targetSceneLast's unit becomes dark (p90=0.08).
    const { composition: origComp } = executeDesignDecisions(baseBrief);
    const reversedBriefScenes = structuredClone(baseBrief);
    const targetScene0Id = origComp.scenes[0].id;
    const targetBriefScene0 = reversedBriefScenes.scenes.find((s) => s.sceneId === targetScene0Id);
    const targetBriefSceneLast = reversedBriefScenes.scenes[reversedBriefScenes.scenes.length - 1];
    const unitForScene0 = reversedBriefScenes.interpretedUnits.find(
      (u) => u.unitId === targetBriefScene0.unitId
    );
    const unitForSceneLast = reversedBriefScenes.interpretedUnits.find(
      (u) => u.unitId === targetBriefSceneLast.unitId
    );
    assert.ok(unitForScene0 && unitForSceneLast);

    unitForScene0.visualSnapshot.polarity = 'light';
    unitForScene0.visualSnapshot.p10Luminance = 0.92;
    unitForSceneLast.visualSnapshot.polarity = 'dark';
    unitForSceneLast.visualSnapshot.p90Luminance = 0.08;

    reversedBriefScenes.interpretedUnits = [...reversedBriefScenes.interpretedUnits].reverse();
    reversedBriefScenes.scenes = [...reversedBriefScenes.scenes].reverse();

    const testComp = structuredClone(origComp);
    testComp.scenes[0].elements.forEach((el) => {
      el.typography.color = '#F4F1EA';
      delete el.typography.pillColor;
    });

    const { composition: idFixedComp, report: idReport } = validateAndCorrectComposition(
      testComp,
      reversedBriefScenes,
      (t, _r, _w, fs) => t.length * fs * 0.55
    );
    assert.equal(idReport.valid, true);
    assert.equal(idFixedComp.scenes.length, origComp.scenes.length);
    assert.ok(
      idReport.diagnostics.some(
        (d) => d.sceneId === targetScene0Id && d.code === 'CONTRAST_ESCALATED'
      ),
      'ID-based validation must resolve a3_scene_0 -> unitForScene0 (bright) even when both arrays are reversed'
    );
    const fixedScene0 = idFixedComp.scenes.find((s) => s.id === targetScene0Id);
    assert.equal(
      fixedScene0.elements[0].typography.color,
      '#18181B',
      'a3_scene_0 light text on bright unit must switch to dark ink #18181B'
    );
  }

  // 25. Final Hardening: CSS colour validation & out-of-frame face-box validation
  {
    const baseAnalysis = (
      await analyzer.analyzeClip({
        clipId: 'clip_color_fb',
        trimStart: 0,
        trimEnd: 5.0,
        aiCaptions: proofCaptions,
      })
    ).value;
    const validBrief = (
      await director.directFromAnalysis(baseAnalysis, {
        styleId: 'kinetic',
        generatedAt: 1700000000000,
      })
    ).value.brief;

    // Invalid CSS colours must be rejected (including mismatched rgb/rgba argument counts)
    for (const badColor of [
      'not-a-color',
      '#12345',
      'rgb(999, 0, 0)',
      'rgba(10, 20, 30)',
      'rgb(10, 20, 30, 0.5)',
      'rgba(0,0,0,2.5)',
      'red;drop',
    ]) {
      const b = structuredClone(validBrief);
      b.colourDirection.baseTextColor = badColor;
      assert.equal(validateCreativeBrief(b).valid, false, `Must reject invalid colour: ${badColor}`);
    }
    // Valid rgb and rgba colours must pass
    const goodRgb = structuredClone(validBrief);
    goodRgb.colourDirection.baseTextColor = 'rgb(10, 20, 30)';
    goodRgb.colourDirection.pillBgColor = 'rgba(15, 17, 23, 0.85)';
    assert.equal(validateCreativeBrief(goodRgb).valid, true);

    // Face box extending outside normalized [0, 1] frame must be rejected
    const outOfFrame = structuredClone(validBrief);
    outOfFrame.interpretedUnits[0].visualSnapshot.activeFaceBoxes = [
      { x: 0.7, y: 0.2, width: 0.4, height: 0.3 }, // x + width = 1.1 > 1
    ];
    assert.equal(validateCreativeBrief(outOfFrame).valid, false);
  }

  // 26. Final Hardening: Editorial requires BOTH Archivo & Playfair Display; Kinetic system-font fallback
  {
    const baseAnalysis = (
      await analyzer.analyzeClip({
        clipId: 'clip_fonts',
        trimStart: 0,
        trimEnd: 5.0,
        aiCaptions: proofCaptions,
      })
    ).value;
    const edBrief = (
      await director.directFromAnalysis(baseAnalysis, {
        styleId: 'editorial',
        generatedAt: 1700000000000,
      })
    ).value.brief;
    const kinBrief = (
      await director.directFromAnalysis(baseAnalysis, {
        styleId: 'kinetic',
        generatedAt: 1700000000000,
      })
    ).value.brief;

    const origOffscreen = globalThis.OffscreenCanvas;
    const origDoc = globalThis.document;
    globalThis.OffscreenCanvas = class FakeOffscreenCanvas {
      constructor(w, h) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return { font: '', measureText: (t) => ({ width: t.length * 10 }) };
      }
    };

    try {
      // A: Editorial with Archivo ONLY -> FONT_LOAD_UNVERIFIED
      globalThis.document = {
        fonts: { check: (q) => q.includes('Archivo') },
      };
      const edArchivoOnly = executeDesignDecisions(edBrief);
      assert.ok(
        edArchivoOnly.validation.diagnostics.some((d) => d.code === 'FONT_LOAD_UNVERIFIED'),
        'Editorial must fail font verification when Playfair Display is unavailable'
      );

      // B: Editorial with Playfair Display ONLY -> FONT_LOAD_UNVERIFIED
      globalThis.document = {
        fonts: { check: (q) => q.includes('Playfair Display') },
      };
      const edPlayfairOnly = executeDesignDecisions(edBrief);
      assert.ok(
        edPlayfairOnly.validation.diagnostics.some((d) => d.code === 'FONT_LOAD_UNVERIFIED'),
        'Editorial must fail font verification when Archivo is unavailable'
      );

      // C: Editorial with BOTH Archivo and Playfair Display -> verified (no FONT_LOAD_UNVERIFIED)
      globalThis.document = {
        fonts: { check: (q) => q.includes('Archivo') || q.includes('Playfair Display') },
      };
      const edBoth = executeDesignDecisions(edBrief);
      assert.equal(
        edBoth.validation.diagnostics.some((d) => d.code === 'FONT_LOAD_UNVERIFIED'),
        false,
        'Editorial must pass font verification when both Archivo and Playfair Display are available'
      );

      // D: Kinetic with Archivo unavailable -> emits FONT_LOAD_UNVERIFIED (uses system fallback cleanly)
      globalThis.document = {
        fonts: { check: () => false },
      };
      const kinNoArchivo = executeDesignDecisions(kinBrief);
      assert.equal(kinNoArchivo.validation.valid, true);
      assert.ok(kinNoArchivo.validation.diagnostics.some((d) => d.code === 'FONT_LOAD_UNVERIFIED'));

      // E: Kinetic with Archivo available -> passes without needing Playfair Display
      globalThis.document = {
        fonts: { check: (q) => q.includes('Archivo') },
      };
      const kinArchivo = executeDesignDecisions(kinBrief);
      assert.equal(
        kinArchivo.validation.diagnostics.some((d) => d.code === 'FONT_LOAD_UNVERIFIED'),
        false
      );
    } finally {
      globalThis.OffscreenCanvas = origOffscreen;
      globalThis.document = origDoc;
    }
  }

  console.log('ALL A3 CREATIVE DIRECTOR TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
