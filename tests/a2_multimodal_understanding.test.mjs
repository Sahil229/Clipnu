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
const { createVideoFrameSampler } = loadTsModule('src/ai/visualAnalyzer.ts');

function makeSolidFrame(timestamp, r, g, b, opts = {}) {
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
  return {
    timestamp,
    width,
    height,
    rgba,
    faceBoxes: opts.faceBoxes || [],
    faceDetectionAvailable: opts.faceDetectionAvailable ?? false,
  };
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

const sampleCaptions = {
  language: 'en',
  modelId: 'onnx-community/whisper-tiny.en_timestamped',
  backendUsed: 'wasm',
  generatedAt: 1700000000000,
  segments: [
    {
      text: 'Never ignore this metric.',
      start: 0.4,
      end: 2.2,
      words: [
        { word: 'Never', start: 0.4, end: 0.8 },
        { word: 'ignore', start: 0.85, end: 1.25 },
        { word: 'this', start: 1.3, end: 1.55 },
        { word: 'metric.', start: 1.6, end: 2.2 },
      ],
    },
    {
      text: 'But 90% of creators do.',
      start: 3.1,
      end: 5.2,
      words: [
        { word: 'But', start: 3.1, end: 3.35 },
        { word: '90%', start: 3.4, end: 3.9 },
        { word: 'of', start: 3.95, end: 4.1 },
        { word: 'creators', start: 4.15, end: 4.7 },
        { word: 'do.', start: 4.75, end: 5.2 },
      ],
    },
    {
      text: 'Later segment outside trim.',
      start: 10.0,
      end: 12.0,
      words: [
        { word: 'Later', start: 10.0, end: 10.5 },
        { word: 'segment', start: 10.55, end: 11.2 },
        { word: 'outside', start: 11.25, end: 11.7 },
        { word: 'trim.', start: 11.75, end: 12.0 },
      ],
    },
  ],
};

async function runTests() {
  console.log('--- Clipki A2: Multimodal Clip Understanding Tests ---');

  // 1. Short clip with scene cut, dark->bright shift, faces, pauses, and energy peaks
  {
    const analyzer = new ClipAnalyzer({
      capabilityEnv: {
        navigator: { gpu: undefined, hardwareConcurrency: 8 },
        webAssembly: { validate: () => true },
        caches: { open: async () => ({}) },
        faceDetectorCtor: function FakeFD() {},
      },
    });

    const pcm = makeSinePcm(8.0, [
      { start: 0.4, end: 2.2, amp: 0.25 },
      { start: 3.1, end: 5.2, amp: 0.85 },
    ]);

    const outcome = await analyzer.analyzeClip({
      clipId: 'clip_short_1',
      trimStart: 0,
      trimEnd: 7.5,
      aiCaptions: sampleCaptions,
      pcm16k: pcm,
      frameSampler: async (timestamps) =>
        timestamps.map((t) =>
          t < 3.0
            ? makeSolidFrame(t, 18, 20, 26, {
                faceDetectionAvailable: true,
                faceBoxes: [{ x: 0.35, y: 0.2, width: 0.22, height: 0.28, confidence: 0.9 }],
              })
            : makeSolidFrame(t, 235, 232, 224, {
                faceDetectionAvailable: true,
                faceBoxes: [{ x: 0.36, y: 0.21, width: 0.22, height: 0.28, confidence: 0.9 }],
              })
        ),
    });

    assert.equal(outcome.status, 'completed');
    const res = outcome.value;
    assert.equal(res.schemaVersion, 1);
    assert.equal(res.trimRange.start, 0);
    assert.equal(res.trimRange.end, 7.5);
    assert.equal(res.capabilities.recommendedBackend, 'wasm');

    // Scene cut & background shift detected
    assert.ok(res.visual.sceneCuts.length >= 1, 'Should detect dark-to-bright scene cut');
    assert.ok(res.visual.scenes.length >= 2, 'Should split into >= 2 visual scenes');
    assert.ok(
      res.timeline.some((e) => e.type === 'background_shift'),
      'Timeline should include background_shift'
    );

    // Subject awareness & honest unavailable flags
    assert.equal(res.visual.subjects.capabilities.faceDetection, 'available');
    assert.equal(res.visual.subjects.capabilities.personDetection, 'unavailable');
    assert.equal(res.visual.subjects.capabilities.foregroundSegmentation, 'unavailable');
    assert.ok(res.visual.subjects.faceTracks.length >= 1, 'Should associate face detections');
    assert.equal(res.visual.subjects.faceTracks[0].trackingMethod, 'spatial_iou_conservative');

    // Trim scoping: "Later segment outside trim" (10s-12s) must NOT be included
    assert.equal(res.audioSpeech.hasSpeech, true);
    assert.ok(!res.audioSpeech.transcriptText.includes('Later'), 'Must only analyze selected trim range');
    assert.ok(res.audioSpeech.pauses.some((p) => p.isLongPause), 'Should detect 0.9s pause');
    assert.ok(res.audioSpeech.energyCurve.length > 0, 'Should compute measured audio energy curve');
    assert.ok(
      res.audioSpeech.phrases.some((p) => p.heuristicSignals.hasContrastCue),
      'Should flag contrast cue on "But 90% of creators do."'
    );
    assert.ok(
      res.timeline.some((e) => e.type === 'energy_peak'),
      'Timeline should include energy_peak'
    );
    console.log(`  BENCHMARK (7.5s clip, ${res.visual.sampledFrameCount} frames): ${res.diagnostics.totalMs} ms`);
  }

  // 2. Different trim ranges from the same source video + repeated analysis cache hit
  {
    const analyzer = new ClipAnalyzer();
    let sampleCalls = 0;
    const sampler = async (timestamps) => {
      sampleCalls += 1;
      return timestamps.map((t) => makeSolidFrame(t, 40, 40, 45));
    };

    const r1 = await analyzer.analyzeClip({
      clipId: 'clip_same',
      trimStart: 0,
      trimEnd: 5.5,
      aiCaptions: sampleCaptions,
      frameSampler: sampler,
    });
    assert.equal(r1.status, 'completed');
    assert.equal(r1.value.diagnostics.cacheHit, false);

    // Without sourceRevision, caching MUST be bypassed
    const r1NoRev = await analyzer.analyzeClip({
      clipId: 'clip_same',
      trimStart: 0,
      trimEnd: 5.5,
      aiCaptions: sampleCaptions,
      frameSampler: sampler,
    });
    assert.equal(r1NoRev.status, 'completed');
    assert.equal(r1NoRev.value.diagnostics.cacheHit, false);
    assert.equal(sampleCalls, 2);

    // With explicit sourceRevision, repeat identical trim range -> cache hit
    const r1Rev = await analyzer.analyzeClip({
      clipId: 'clip_same',
      sourceRevision: 'rev_1',
      trimStart: 0,
      trimEnd: 5.5,
      aiCaptions: sampleCaptions,
      frameSampler: sampler,
    });
    assert.equal(r1Rev.value.diagnostics.cacheHit, false);
    assert.equal(sampleCalls, 3);

    const r1Cached = await analyzer.analyzeClip({
      clipId: 'clip_same',
      sourceRevision: 'rev_1',
      trimStart: 0,
      trimEnd: 5.5,
      aiCaptions: sampleCaptions,
      frameSampler: sampler,
    });
    assert.equal(r1Cached.status, 'completed');
    assert.equal(r1Cached.value.diagnostics.cacheHit, true);
    assert.equal(sampleCalls, 3);

    // Changed sourceRevision with identical clipId, trim, and captions -> MUST NOT hit cache
    const r1NewRev = await analyzer.analyzeClip({
      clipId: 'clip_same',
      sourceRevision: 'rev_2',
      trimStart: 0,
      trimEnd: 5.5,
      aiCaptions: sampleCaptions,
      frameSampler: sampler,
    });
    assert.equal(r1NewRev.status, 'completed');
    assert.equal(r1NewRev.value.diagnostics.cacheHit, false);
    assert.equal(sampleCalls, 4);

    // Different trim range (9.5s - 12.5s) -> fresh analysis
    const r2 = await analyzer.analyzeClip({
      clipId: 'clip_same',
      sourceRevision: 'rev_1',
      trimStart: 9.5,
      trimEnd: 12.5,
      aiCaptions: sampleCaptions,
      frameSampler: sampler,
    });
    assert.equal(r2.status, 'completed');
    assert.equal(r2.value.diagnostics.cacheHit, false);
    assert.ok(r2.value.audioSpeech.transcriptText.includes('Later'));
    assert.ok(!r2.value.audioSpeech.transcriptText.includes('Never'));
  }

  // 3. Long clip (90s) adaptive sampling budget + no scene changes + no faces
  {
    const analyzer = new ClipAnalyzer({
      capabilityEnv: { navigator: { hardwareConcurrency: 2 } },
    });
    const pcm90 = makeSinePcm(90, [{ start: 1, end: 88, amp: 0.3 }]);
    const outcome = await analyzer.analyzeClip({
      clipId: 'clip_long_90s',
      trimStart: 0,
      trimEnd: 90,
      pcm16k: pcm90,
      frameSampler: async (timestamps) =>
        timestamps.map((t) => makeSolidFrame(t, 30, 32, 38, { faceDetectionAvailable: false })),
    });
    assert.equal(outcome.status, 'completed');
    const res = outcome.value;
    assert.ok(res.visual.sampledFrameCount <= 18, 'Constrained CPU must respect <= 18 frame budget');
    assert.equal(res.visual.sceneCuts.length, 0, 'Uniform clip should have 0 scene cuts');
    assert.equal(res.visual.subjects.faceTracks.length, 0);
    assert.equal(res.audioSpeech.hasSpeech, false);
    console.log(`  BENCHMARK (90s clip, ${res.visual.sampledFrameCount} frames): ${res.diagnostics.totalMs} ms`);
  }

  // 4. Missing vision APIs & unavailable transcription graceful degradation
  {
    const analyzer = new ClipAnalyzer({
      capabilityEnv: { navigator: {}, faceDetectorCtor: undefined },
    });
    const outcome = await analyzer.analyzeClip({
      clipId: 'clip_minimal_caps',
      trimStart: 0,
      trimEnd: 4,
      transcribeFn: async () => {
        throw new Error('Whisper unavailable');
      },
      pcm16k: makeSinePcm(4, [{ start: 0.5, end: 2.0, amp: 0.2 }]),
    });
    assert.equal(outcome.status, 'completed');
    assert.equal(outcome.value.visual.provenance, 'unavailable');
    assert.equal(outcome.value.audioSpeech.hasSpeech, false);
    assert.ok(outcome.value.warnings.length >= 1);
    assert.ok(outcome.value.limitations.length >= 1);
  }

  // 5. Cancellation during visual analysis + cancellation during audio analysis + stale results
  {
    const analyzer = new ClipAnalyzer();

    // Cancel during visual sampling
    const slowVisualPromise = analyzer.analyzeClip({
      clipId: 'clip_slow_vis',
      trimStart: 0,
      trimEnd: 5,
      contextKey: 'ctx_vis',
      frameSampler: async (timestamps, signal) => {
        await new Promise((r) => setTimeout(r, 40));
        if (signal.aborted) return [];
        return timestamps.map((t) => makeSolidFrame(t, 20, 20, 20));
      },
    });
    analyzer.cancel('ctx_vis', 'User switched clip');
    const visOutcome = await slowVisualPromise;
    assert.equal(visOutcome.status, 'cancelled');

    // Stale audio transcription superseded by newer clip
    const slowAudioPromise = analyzer.analyzeClip({
      clipId: 'clip_old_audio',
      trimStart: 0,
      trimEnd: 5,
      contextKey: 'ctx_audio',
      pcm16k: makeSinePcm(5, [{ start: 0.2, end: 2.0, amp: 0.4 }]),
      transcribeFn: async () => {
        await new Promise((r) => setTimeout(r, 40));
        return sampleCaptions;
      },
    });

    const newerPromise = analyzer.analyzeClip({
      clipId: 'clip_new_audio',
      trimStart: 0,
      trimEnd: 3,
      contextKey: 'ctx_audio',
      aiCaptions: sampleCaptions,
    });

    const [oldOutcome, newOutcome] = await Promise.all([slowAudioPromise, newerPromise]);
    assert.equal(oldOutcome.status, 'cancelled', 'Stale audio job must be discarded');
    assert.equal(newOutcome.status, 'completed', 'Newer job must succeed');
    assert.equal(newOutcome.value.clipId, 'clip_new_audio');
  }

  // 6. LRU recency eviction verification
  {
    const analyzer = new ClipAnalyzer();
    for (let i = 0; i < 12; i++) {
      await analyzer.analyzeClip({
        clipId: `lru_${i}`,
        sourceRevision: 'v1',
        trimStart: 0,
        trimEnd: 2,
      });
    }
    // Access lru_0 so it becomes most-recently-used
    const hit0 = await analyzer.analyzeClip({
      clipId: 'lru_0',
      sourceRevision: 'v1',
      trimStart: 0,
      trimEnd: 2,
    });
    assert.equal(hit0.value.diagnostics.cacheHit, true);

    // Insert 13th entry -> should evict lru_1 (oldest), NOT lru_0
    await analyzer.analyzeClip({
      clipId: 'lru_12',
      sourceRevision: 'v1',
      trimStart: 0,
      trimEnd: 2,
    });

    const stillHit0 = await analyzer.analyzeClip({
      clipId: 'lru_0',
      sourceRevision: 'v1',
      trimStart: 0,
      trimEnd: 2,
    });
    const evicted1 = await analyzer.analyzeClip({
      clipId: 'lru_1',
      sourceRevision: 'v1',
      trimStart: 0,
      trimEnd: 2,
    });
    assert.equal(stillHit0.value.diagnostics.cacheHit, true, 'LRU hit must refresh recency');
    assert.equal(evicted1.value.diagnostics.cacheHit, false, 'Least-recently-used entry must be evicted');
  }

  // 7. Non-zero trim (30-40s) with trim-relative Whisper timestamps (starting at 0) + no double-offset
  {
    const analyzer = new ClipAnalyzer();
    const fullPcm45s = makeSinePcm(45, [{ start: 30.2, end: 36.0, amp: 0.6 }]);

    const outcome = await analyzer.analyzeClip({
      clipId: 'clip_trim_30_40',
      trimStart: 30,
      trimEnd: 40,
      pcm16k: fullPcm45s,
      pcmCoordinateSpace: 'source',
      transcribeFn: async (slicedPcm) => {
        assert.equal(slicedPcm.length, 10 * 16000);
        return {
          language: 'en',
          modelId: 'whisper-tiny',
          backendUsed: 'wasm',
          generatedAt: 1700000000000,
          segments: [
            {
              text: 'First phrase.',
              start: 0.4,
              end: 1.8,
              words: [
                { word: 'First', start: 0.4, end: 1.0 },
                { word: 'phrase.', start: 1.05, end: 1.8 },
              ],
            },
            {
              text: 'Second phrase.',
              start: 2.7,
              end: 4.1,
              words: [
                { word: 'Second', start: 2.7, end: 3.3 },
                { word: 'phrase.', start: 3.35, end: 4.1 },
              ],
            },
          ],
        };
      },
    });

    assert.equal(outcome.status, 'completed');
    const audio = outcome.value.audioSpeech;
    assert.equal(audio.hasSpeech, true);
    assert.equal(audio.words[0].start, 30.4);
    assert.equal(audio.words[0].end, 31.0);
    assert.equal(audio.phrases[1].phrase.start, 32.7);
    assert.equal(audio.pauses[0].start, 31.8);
    assert.equal(audio.pauses[0].end, 32.7);
    assert.equal(audio.energyCurve[0].start, 30);
    assert.equal(audio.provenance, 'model_inferred');

    // Pre-supplied aiCaptions in source coordinates (30.5..32.0) must NOT be double-offset
    const preSupplied = await analyzer.analyzeClip({
      clipId: 'clip_trim_30_40_pre',
      trimStart: 30,
      trimEnd: 40,
      pcm16k: makeSinePcm(10, [{ start: 0.5, end: 3.0, amp: 0.5 }]),
      pcmCoordinateSpace: 'trim_relative',
      aiCaptions: {
        language: 'en',
        modelId: 'whisper-tiny',
        backendUsed: 'wasm',
        generatedAt: 1700000000000,
        segments: [
          {
            text: 'Already source.',
            start: 30.5,
            end: 32.0,
            words: [
              { word: 'Already', start: 30.5, end: 31.2 },
              { word: 'source.', start: 31.25, end: 32.0 },
            ],
          },
        ],
      },
    });
    assert.equal(preSupplied.status, 'completed');
    assert.equal(preSupplied.value.audioSpeech.words[0].start, 30.5);
    assert.equal(preSupplied.value.audioSpeech.energyCurve[0].start, 30);
  }

  // 8. Concurrent branch failure cancels sibling branch & waits for both to settle
  {
    const analyzer = new ClipAnalyzer();
    let audioAborted = false;
    let audioSettled = false;

    const outcome = await analyzer.analyzeClip({
      clipId: 'clip_branch_fail',
      trimStart: 0,
      trimEnd: 5,
      pcm16k: makeSinePcm(5, [{ start: 0.2, end: 2.0, amp: 0.5 }]),
      frameSampler: async () => {
        await new Promise((r) => setTimeout(r, 15));
        throw new Error('Visual decoder crashed');
      },
      transcribeFn: async (_pcm, signal) => {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 60);
          signal.addEventListener(
            'abort',
            () => {
              audioAborted = true;
              clearTimeout(timer);
              resolve();
            },
            { once: true }
          );
        });
        audioSettled = true;
        return null;
      },
    });

    assert.equal(outcome.status, 'failed');
    assert.ok(outcome.error.message.includes('Visual decoder crashed'));
    assert.equal(audioAborted, true, 'Sibling audio branch must be aborted on visual failure');
    assert.equal(audioSettled, true, 'Both branches must settle before analyzeClip exits');
  }

  // 9. Video playback state restoration, actual seek timestamp labeling, & canvas cleanup
  {
    const origDocument = globalThis.document;
    const createdCanvases = [];
    let throwOnGetImageData = false;

    globalThis.document = {
      createElement: (tag) => {
        if (tag !== 'canvas') return {};
        const c = {
          width: 0,
          height: 0,
          getContext: () => ({
            drawImage: () => {},
            getImageData: (_x, _y, w, h) => {
              if (throwOnGetImageData) throw new Error('Tainted canvas');
              return { data: new Uint8ClampedArray(w * h * 4) };
            },
          }),
        };
        createdCanvases.push(c);
        return c;
      },
    };

    try {
      const makeMockVideo = (initiallyPaused, initialTime, seekOffset = 0, stallSeek = false) => {
        const listeners = new Map();
        let playCalls = 0;
        let pauseCalls = 0;
        let curTime = initialTime;
        return {
          get currentTime() {
            return curTime;
          },
          set currentTime(val) {
            curTime = val + seekOffset;
            if (!stallSeek) {
              setTimeout(() => {
                const cbs = listeners.get('seeked') || [];
                listeners.delete('seeked');
                cbs.forEach((cb) => cb());
              }, 2);
            }
          },
          duration: 10,
          readyState: 4,
          paused: initiallyPaused,
          videoWidth: 640,
          videoHeight: 360,
          pause: () => {
            pauseCalls += 1;
          },
          play: () => {
            playCalls += 1;
            return Promise.resolve();
          },
          addEventListener: (ev, cb) => {
            if (!listeners.has(ev)) listeners.set(ev, []);
            listeners.get(ev).push(cb);
          },
          removeEventListener: (ev, cb) => {
            const arr = listeners.get(ev) || [];
            listeners.set(
              ev,
              arr.filter((fn) => fn !== cb)
            );
          },
          getStats: () => ({ playCalls, pauseCalls }),
        };
      };

      const playingVid = makeMockVideo(false, 1.5, 0.04);
      const samplerPlaying = createVideoFrameSampler(playingVid);
      const framesA = await samplerPlaying([0.5, 1.0], new AbortController().signal);
      assert.equal(framesA.length, 2);
      assert.equal(framesA[0].timestamp, 0.54, 'Must label frame with actual seeked timestamp');
      assert.equal(playingVid.getStats().pauseCalls, 1);
      assert.equal(playingVid.getStats().playCalls, 1, 'Must resume previously playing video');
      assert.equal(createdCanvases[0].width, 0, 'Canvas width must be released');
      assert.equal(createdCanvases[0].height, 0, 'Canvas height must be released');

      const pausedVid = makeMockVideo(true, 2.0, 0);
      const samplerPaused = createVideoFrameSampler(pausedVid);
      await samplerPaused([0.5], new AbortController().signal);
      assert.equal(pausedVid.getStats().pauseCalls, 0);
      assert.equal(pausedVid.getStats().playCalls, 0, 'Must NOT resume an originally paused video');

      throwOnGetImageData = true;
      const failVid = makeMockVideo(false, 3.0, 0);
      const samplerFail = createVideoFrameSampler(failVid);
      await assert.rejects(() => samplerFail([0.5], new AbortController().signal), /Tainted canvas/);
      assert.equal(failVid.getStats().playCalls, 1);
      assert.equal(createdCanvases[2].width, 0);
      assert.equal(createdCanvases[2].height, 0);
    } finally {
      globalThis.document = origDocument;
    }
  }

  // 10. Per-scene motionScore, boundary reasons, trimEnd clamping, and provenance
  {
    const analyzer = new ClipAnalyzer();
    const outcome = await analyzer.analyzeClip({
      clipId: 'clip_scene_motion',
      trimStart: 0,
      trimEnd: 20,
      durationSeconds: 6,
      aiCaptions: sampleCaptions,
      pcm16k: makeSinePcm(6, [{ start: 0.4, end: 5.0, amp: 0.7 }]),
      frameSampler: async (timestamps) =>
        timestamps.map((t) => {
          if (t < 3.0) {
            return makeSolidFrame(t, 20, 20, 25, {
              faceDetectionAvailable: true,
              faceBoxes: [{ x: 0.3, y: 0.2, width: 0.2, height: 0.25 }],
            });
          }
          // Scene 1: bright frames with a moving dark block (same histogram, high pixel motionScore)
          const f = makeSolidFrame(t, 235, 235, 235, { faceDetectionAvailable: true });
          const shiftX = Math.floor((t * 17) % 40);
          for (let y = 4; y < 24; y++) {
            for (let x = shiftX; x < shiftX + 16; x++) {
              const p = (y * 64 + x) * 4;
              f.rgba[p] = 30;
              f.rgba[p + 1] = 30;
              f.rgba[p + 2] = 35;
            }
          }
          return f;
        }),
    });

    assert.equal(outcome.status, 'completed');
    const res = outcome.value;
    assert.equal(res.trimRange.end, 6);
    assert.ok(res.warnings.some((w) => w.includes('clamped')));
    assert.ok(res.visual.scenes.length >= 2);
    assert.equal(res.visual.scenes[0].startBoundaryReason, 'clip_start');
    assert.equal(res.visual.scenes[0].endBoundaryReason, 'visual_cut');
    assert.equal(res.visual.scenes[res.visual.scenes.length - 1].startBoundaryReason, 'visual_cut');
    assert.equal(res.visual.scenes[res.visual.scenes.length - 1].endBoundaryReason, 'clip_end');
    assert.equal(res.visual.scenes[0].motionScore, 0, 'Static scene 0 must have 0 motionScore');
    assert.ok(res.visual.scenes[1].motionScore > 0.1, 'Dynamic scene 1 must have its own higher motionScore');

    assert.equal(res.visual.backgroundFrames[0].provenance, 'measured');
    assert.equal(res.visual.backgroundFrames[0].negativeSpaceProvenance, 'heuristic');
    assert.equal(res.visual.subjects.faceDetections[0].provenance, 'model_inferred');
    assert.equal(res.visual.subjects.faceTracks[0].provenance, 'heuristic');
    assert.equal(res.visual.sceneCuts[0].provenance, 'heuristic');
    assert.equal(res.audioSpeech.energyCurve[0].provenance, 'measured');
    assert.equal(res.audioSpeech.provenance, 'model_inferred');
    assert.equal(res.timeline.find((e) => e.type === 'speech_phrase')?.provenance, 'model_inferred');
    assert.equal(res.timeline.find((e) => e.type === 'background_shift')?.provenance, 'heuristic');
    assert.equal(res.timeline.find((e) => e.type === 'energy_peak')?.provenance, 'heuristic');
  }

  // 11. Cache eligibility & key correctness: transcribeFn, changed captions with same generatedAt/count, and pcmCoordinateSpace
  {
    const analyzer = new ClipAnalyzer();

    // A: First request without transcription (cached), second request with transcribeFn -> must NOT reuse first result
    const noTrans = await analyzer.analyzeClip({
      clipId: 'clip_cache_tr',
      sourceRevision: 'rev_tr',
      trimStart: 0,
      trimEnd: 4,
      pcm16k: makeSinePcm(4, [{ start: 0.2, end: 2.0, amp: 0.5 }]),
    });
    assert.equal(noTrans.status, 'completed');
    assert.equal(noTrans.value.audioSpeech.hasSpeech, false);

    let transcribeCalled = 0;
    const withTrans = await analyzer.analyzeClip({
      clipId: 'clip_cache_tr',
      sourceRevision: 'rev_tr',
      trimStart: 0,
      trimEnd: 4,
      pcm16k: makeSinePcm(4, [{ start: 0.2, end: 2.0, amp: 0.5 }]),
      transcribeFn: async () => {
        transcribeCalled += 1;
        return {
          language: 'en',
          modelId: 'whisper-tiny',
          backendUsed: 'wasm',
          generatedAt: 1700000000000,
          segments: [
            {
              text: 'Fresh transcript',
              start: 0.2,
              end: 1.5,
              words: [
                { word: 'Fresh', start: 0.2, end: 0.8 },
                { word: 'transcript', start: 0.85, end: 1.5 },
              ],
            },
          ],
        };
      },
    });
    assert.equal(withTrans.status, 'completed');
    assert.equal(transcribeCalled, 1, 'Request with transcribeFn must not reuse no-transcribe cached result');
    assert.equal(withTrans.value.diagnostics.cacheHit, false);
    assert.equal(withTrans.value.audioSpeech.hasSpeech, true);

    // B: Changed pre-supplied captions with identical generatedAt and segment count -> must NOT hit cache
    const capV1 = {
      language: 'en',
      modelId: 'whisper-tiny',
      backendUsed: 'wasm',
      generatedAt: 1700000000000,
      segments: [
        {
          text: 'Hello world',
          start: 0.2,
          end: 1.4,
          words: [
            { word: 'Hello', start: 0.2, end: 0.7 },
            { word: 'world', start: 0.75, end: 1.4 },
          ],
        },
      ],
    };
    const capV2 = {
      ...capV1,
      segments: [
        {
          text: 'Goodbye moon',
          start: 0.2,
          end: 1.4,
          words: [
            { word: 'Goodbye', start: 0.2, end: 0.7 },
            { word: 'moon', start: 0.75, end: 1.4 },
          ],
        },
      ],
    };
    const c1 = await analyzer.analyzeClip({
      clipId: 'clip_cap_diff',
      sourceRevision: 'rev_cap',
      trimStart: 0,
      trimEnd: 3,
      aiCaptions: capV1,
    });
    const c2 = await analyzer.analyzeClip({
      clipId: 'clip_cap_diff',
      sourceRevision: 'rev_cap',
      trimStart: 0,
      trimEnd: 3,
      aiCaptions: capV2,
    });
    assert.equal(c1.value.diagnostics.cacheHit, false);
    assert.equal(c2.value.diagnostics.cacheHit, false, 'Changed caption text must invalidate cache');
    assert.equal(c2.value.audioSpeech.transcriptText, 'Goodbye moon');

    // C: Different pcmCoordinateSpace settings -> must NOT share cache entry
    const pcmBuf = makeSinePcm(4, [{ start: 0.2, end: 1.5, amp: 0.5 }]);
    const p1 = await analyzer.analyzeClip({
      clipId: 'clip_pcm_space',
      sourceRevision: 'rev_pcm',
      trimStart: 1,
      trimEnd: 4,
      pcm16k: pcmBuf,
      pcmCoordinateSpace: 'source',
    });
    const p2 = await analyzer.analyzeClip({
      clipId: 'clip_pcm_space',
      sourceRevision: 'rev_pcm',
      trimStart: 1,
      trimEnd: 4,
      pcm16k: pcmBuf,
      pcmCoordinateSpace: 'trim_relative',
    });
    assert.equal(p1.value.diagnostics.cacheHit, false);
    assert.equal(p2.value.diagnostics.cacheHit, false, 'Different pcmCoordinateSpace must not hit cache');
  }

  console.log('ALL A2 MULTIMODAL UNDERSTANDING REGRESSION TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
