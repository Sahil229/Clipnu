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

const cap = loadTsModule('src/ai/capabilityDetector.ts');
const reg = loadTsModule('src/ai/modelRegistry.ts');
const cancel = loadTsModule('src/ai/jobCancellation.ts');

async function runTests() {
  console.log('--- Clipki A1: Intelligence Architecture Foundation Tests ---');

  // 1. WebGPU available vs unavailable (without requesting GPU device)
  {
    let adapterRequested = false;
    let deviceRequested = false;
    const reportAvailable = await cap.detectCapabilities({
      navigator: {
        gpu: {
          requestAdapter: async () => {
            adapterRequested = true;
            return {
              requestDevice: async () => {
                deviceRequested = true;
                return {};
              },
            };
          },
        },
        hardwareConcurrency: 8,
        deviceMemory: 8,
      },
      webAssembly: { validate: () => true },
      caches: { open: async () => ({}) },
      faceDetectorCtor: function FakeFaceDetector() {},
    });

    assert.equal(adapterRequested, true);
    assert.equal(deviceRequested, false, 'Must not allocate GPU device during detection');
    assert.equal(reportAvailable.webgpu.apiAvailable, true);
    assert.equal(reportAvailable.webgpu.adapterAvailable, true);
    assert.equal(reportAvailable.webgpu.status, 'supported');
    assert.equal(reportAvailable.recommendedBackend, 'webgpu');
    assert.deepEqual(reportAvailable.fallbackChain, ['webgpu', 'wasm']);

    const reportNullAdapter = await cap.detectCapabilities({
      navigator: {
        gpu: { requestAdapter: async () => null },
      },
      webAssembly: { validate: () => true },
    });
    assert.equal(reportNullAdapter.webgpu.apiAvailable, true);
    assert.equal(reportNullAdapter.webgpu.adapterAvailable, false);
    assert.equal(reportNullAdapter.webgpu.status, 'unsupported');
    assert.equal(reportNullAdapter.recommendedBackend, 'wasm');

    const reportThrows = await cap.detectCapabilities({
      navigator: {
        gpu: {
          requestAdapter: async () => {
            throw new Error('Blocked by policy');
          },
        },
      },
    });
    assert.equal(reportThrows.webgpu.status, 'unsupported');
    assert.equal(reportThrows.recommendedBackend, 'wasm');
  }

  // 2. WebAssembly availability vs WASM SIMD availability / unknown probe outcomes
  {
    assert.equal(cap.detectWebAssemblySupport({ webAssembly: { validate: () => true } }), 'supported');
    assert.equal(cap.detectWebAssemblySupport({ webAssembly: null }), 'unsupported');

    assert.equal(cap.detectWasmSimdSupport({ webAssembly: { validate: () => true } }), 'supported');
    assert.equal(cap.detectWasmSimdSupport({ webAssembly: { validate: () => false } }), 'unsupported');
    // Missing validate() or throwing validate() -> genuinely unknown SIMD probe
    assert.equal(cap.detectWasmSimdSupport({ webAssembly: {} }), 'unknown');
    assert.equal(
      cap.detectWasmSimdSupport({
        webAssembly: {
          validate: () => {
            throw new Error('boom');
          },
        },
      }),
      'unknown'
    );
    assert.equal(cap.detectWasmSimdSupport({ webAssembly: null }), 'unsupported');

    // WebAssembly unavailable + WebGPU unavailable -> must NOT recommend WASM
    const reportNoWasm = await cap.detectCapabilities({
      navigator: {},
      webAssembly: null,
    });
    assert.equal(reportNoWasm.webAssembly, 'unsupported');
    assert.equal(reportNoWasm.wasmSimd, 'unsupported');
    assert.equal(reportNoWasm.recommendedBackend, 'none');
    assert.deepEqual(reportNoWasm.fallbackChain, []);

    // SIMD unsupported, but WebAssembly itself is available -> preserve standard WASM fallback
    const reportNoSimd = await cap.detectCapabilities({
      navigator: {},
      webAssembly: { validate: () => false },
    });
    assert.equal(reportNoSimd.webAssembly, 'supported');
    assert.equal(reportNoSimd.wasmSimd, 'unsupported');
    assert.equal(reportNoSimd.recommendedBackend, 'wasm');
    assert.deepEqual(reportNoSimd.fallbackChain, ['wasm']);

    // Unknown SIMD probe with WebAssembly object present
    const reportUnknownSimd = await cap.detectCapabilities({
      navigator: {},
      webAssembly: {},
    });
    assert.equal(reportUnknownSimd.webAssembly, 'supported');
    assert.equal(reportUnknownSimd.wasmSimd, 'unknown');
    assert.equal(reportUnknownSimd.recommendedBackend, 'wasm');
  }

  // 3. Missing or unknown device-memory and hardwareConcurrency information
  {
    const reportMissing = await cap.detectCapabilities({
      navigator: {},
      webAssembly: { validate: () => true },
    });
    assert.equal(reportMissing.hardware.deviceMemoryGiBHint, null);
    assert.equal(reportMissing.hardware.deviceMemoryStatus, 'unknown');
    assert.equal(reportMissing.hardware.hardwareConcurrency, null);
    assert.equal(reportMissing.hardware.hardwareConcurrencyStatus, 'unknown');
    assert.ok(
      reportMissing.limitations.some((l) => l.toLowerCase().includes('memory')),
      'Should note unknown device memory in limitations'
    );
  }

  // 4. Cache API unavailable
  {
    const reportNoCache = await cap.detectCapabilities({
      navigator: {},
      caches: undefined,
    });
    assert.equal(reportNoCache.cacheApi, 'unsupported');
    assert.ok(
      reportNoCache.limitations.some((l) => l.toLowerCase().includes('cache api')),
      'Should note Cache API unavailability'
    );
  }

  // 5. Model registry state transitions (cacheState separated from runtimeState)
  {
    const registry = new reg.LocalModelRegistry();
    const meta = {
      id: 'mediapipe/face-detector',
      name: 'BlazeFace Short Range',
      version: '1.0.0',
      task: 'face_detection',
      license: 'Apache-2.0',
      approxSizeBytes: 230_000,
      preferredBackend: 'wasm',
      fallbackBackends: ['browser_native'],
      declaredAssets: [{ name: 'blaze_face_short_range.tflite', approxBytes: 230_000 }],
    };

    const initial = registry.register(meta, 'not_cached');
    assert.equal(initial.runtimeState, 'unloaded');
    assert.equal(initial.cacheState, 'not_cached');
    assert.equal(registry.isExecutable(meta.id), false);

    // Cached alone must NOT mean executable
    registry.setCacheState(meta.id, 'cached');
    assert.equal(registry.get(meta.id).cacheState, 'cached');
    assert.equal(registry.isExecutable(meta.id), false);

    registry.markLoading(meta.id, 'wasm');
    assert.equal(registry.get(meta.id).runtimeState, 'loading');
    assert.equal(registry.isExecutable(meta.id), false);

    let disposedCount = 0;
    registry.markReady(meta.id, 'wasm', () => {
      disposedCount += 1;
    });
    assert.equal(registry.get(meta.id).runtimeState, 'ready');
    assert.equal(registry.get(meta.id).activeBackend, 'wasm');
    assert.equal(registry.isExecutable(meta.id), true);

    const disposed = await registry.dispose(meta.id);
    assert.equal(disposedCount, 1);
    assert.equal(disposed.runtimeState, 'disposed');
    assert.equal(disposed.activeBackend, null);
    assert.equal(disposed.cacheState, 'cached', 'Disposing RAM runtime preserves disk cacheState');
    assert.equal(registry.isExecutable(meta.id), false);

    // Idempotent second dispose() must not re-invoke hook
    const disposedAgain = await registry.dispose(meta.id);
    assert.equal(disposedCount, 1);
    assert.equal(disposedAgain.runtimeState, 'disposed');
    assert.equal(disposedAgain.cacheState, 'cached');
  }

  // 6. Repeated ready transitions, failure after ready, and disposal-hook execution
  {
    const registry = new reg.LocalModelRegistry();
    registry.register({
      id: 'test/model-fail',
      name: 'Fail Test',
      version: '1.0.0',
      task: 'text_embedding',
      license: 'Apache-2.0',
      approxSizeBytes: 1000,
      preferredBackend: 'webgpu',
      fallbackBackends: ['wasm'],
      declaredAssets: [],
    }, 'cached');

    let firstHookDisposed = 0;
    let secondHookDisposed = 0;
    let thirdHookDisposed = 0;

    // Repeated markReady must dispose previous owned resource instead of silently discarding it
    registry.markReady('test/model-fail', 'webgpu', () => {
      firstHookDisposed += 1;
    });
    registry.markReady('test/model-fail', 'wasm', () => {
      secondHookDisposed += 1;
    });
    assert.equal(firstHookDisposed, 1, 'Previous disposal hook must run when replaced by markReady');
    assert.equal(secondHookDisposed, 0);

    // Failure after ready must release owned disposal hook and preserve cacheState
    const failed = registry.markFailed('test/model-fail', 'WebGPU OOM');
    assert.equal(secondHookDisposed, 1, 'Owned disposal hook must run on markFailed after ready');
    assert.equal(failed.runtimeState, 'failed');
    assert.equal(failed.cacheState, 'cached');
    assert.equal(failed.activeBackend, null);
    assert.equal(failed.lastError, 'WebGPU OOM');
    assert.equal(registry.isExecutable('test/model-fail'), false);

    // markLoading after ready must also release owned disposal hook
    registry.markReady('test/model-fail', 'wasm', () => {
      thirdHookDisposed += 1;
    });
    registry.markLoading('test/model-fail', 'webgpu');
    assert.equal(thirdHookDisposed, 1, 'Owned disposal hook must run on markLoading after ready');

    // Disposal hook throwing should still transition cleanly to disposed
    registry.markReady('test/model-fail', 'wasm', () => {
      throw new Error('Dispose cleanup warning');
    });
    const disposed = await registry.dispose('test/model-fail');
    assert.equal(disposed.runtimeState, 'disposed');
    assert.equal(disposed.lastError, 'Dispose cleanup warning');
  }

  // 7 & 8. Cancellation of active job + stale result rejection when newer job starts
  {
    const coordinator = new cancel.AnalysisJobCoordinator();
    const appliedClipResults = [];

    const jobA = coordinator.startJob('clip_analysis', 'clip_A');
    assert.equal(jobA.isCurrent(), true);
    assert.equal(jobA.signal.aborted, false);

    // Start slow async work for clip_A
    const promiseA = jobA.runGuarded(async (token) => {
      await new Promise((r) => setTimeout(r, 30));
      // Even if underlying async operation finishes without checking token,
      // runGuarded must reject the stale result if superseded.
      return { clipId: 'clip_A', score: 100 };
    });

    // Switch clip immediately -> clip_B supersedes clip_A
    const jobB = coordinator.startJob('clip_analysis', 'clip_B');
    assert.equal(jobA.signal.aborted, true, 'Starting jobB must abort jobA AbortSignal');
    assert.equal(jobA.isCurrent(), false);
    assert.equal(jobB.isCurrent(), true);

    const promiseB = jobB.runGuarded(async (token) => {
      token.throwIfCancelled();
      return { clipId: 'clip_B', score: 200 };
    });

    const [outcomeA, outcomeB] = await Promise.all([promiseA, promiseB]);

    assert.equal(outcomeA.status, 'cancelled', 'Stale clip_A result must be discarded');
    assert.equal(outcomeB.status, 'completed', 'Current clip_B result must succeed');
    if (outcomeA.status === 'completed') appliedClipResults.push(outcomeA.value);
    if (outcomeB.status === 'completed') appliedClipResults.push(outcomeB.value);

    assert.deepEqual(appliedClipResults, [{ clipId: 'clip_B', score: 200 }]);
  }

  // 9. Cancellation not treated as an ordinary application error
  {
    const coordinator = new cancel.AnalysisJobCoordinator();
    const job = coordinator.startJob('clip_analysis', 'clip_C');

    const outcome = await job.runGuarded(async (token) => {
      coordinator.cancelContext('clip_analysis', 'Modal closed');
      token.throwIfCancelled();
      return 'should not reach';
    });

    assert.equal(outcome.status, 'cancelled');
    assert.notEqual(outcome.status, 'failed');

    const cancelErr = new cancel.JobCancelledError(job.jobId, 'clip_analysis');
    assert.equal(cancel.isJobCancelledError(cancelErr), true);
    assert.equal(cancel.isJobCancelledError(new Error('Real network failure')), false);
  }

  console.log('ALL A1 INTELLIGENCE FOUNDATION TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
