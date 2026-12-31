// tests/m1_productivity.test.mjs
// Run via: node tests/m1_productivity.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const ROOT = process.cwd();

// Helper to transpile and evaluate real TS modules from src/ in Node
const moduleCache = new Map();
function loadTsModule(relPath, importMetaDev = false) {
  const cacheKey = `${relPath}::dev=${importMetaDev}`;
  if (moduleCache.has(cacheKey)) {
    return moduleCache.get(cacheKey);
  }

  const absPath = path.resolve(ROOT, relPath);
  let source = fs.readFileSync(absPath, 'utf8');
  source = source.replace(/import\.meta\.env\.DEV/g, importMetaDev ? 'true' : 'false');

  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: absPath,
  }).outputText;

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier === './remaster') {
      return { remasterVideo: async (b) => b };
    }
    if (specifier.startsWith('.')) {
      const targetAbs = path.resolve(path.dirname(absPath), specifier) + '.ts';
      const targetRel = path.relative(ROOT, targetAbs);
      return loadTsModule(targetRel, importMetaDev);
    }
    return require(specifier);
  };

  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', transpiled);
  fn(mod.exports, localRequire, mod, absPath, path.dirname(absPath));
  moduleCache.set(cacheKey, mod.exports);
  return mod.exports;
}

// ============================================================================
// 1. Capabilities Tests (Free default, explicit DEV override, Prod safety)
// ============================================================================
console.log('--- Clipki M1 Productivity Unit Tests ---');

{
  const capMod = loadTsModule('src/shared/capabilities.ts', false);
  assert.equal(capMod.FREE_CAPABILITIES.plan, 'free');
  assert.equal(capMod.FREE_CAPABILITIES.savedClipsMax, 10);
  assert.equal(capMod.FREE_CAPABILITIES.monthlyExportsMax, 6);
  assert.equal(capMod.FREE_CAPABILITIES.canBatchExport, false);

  // Default in dev without override MUST be Free
  const devDefault = capMod.resolveCapabilities({ isDev: true, devOverridePlan: null });
  assert.equal(devDefault.plan, 'free');
  assert.equal(devDefault.savedClipsMax, 10);

  // Explicit dev override works ONLY when isDev === true
  const devPro = capMod.resolveCapabilities({ isDev: true, devOverridePlan: 'pro' });
  assert.equal(devPro.plan, 'pro');
  assert.equal(devPro.savedClipsMax, 50);
  assert.equal(devPro.canBatchExport, true);

  // Production MUST ignore devOverridePlan
  const prodIgnore = capMod.resolveCapabilities({ isDev: false, devOverridePlan: 'pro' });
  assert.equal(prodIgnore.plan, 'free');
  assert.equal(prodIgnore.savedClipsMax, 10);
  assert.equal(prodIgnore.canBatchExport, false);

  // Pro Monthly & Pro Lifetime parity
  const futureIso = new Date(Date.now() + 86400_000).toISOString();
  const proMonthly = capMod.resolveCapabilities({
    isDev: false,
    entitlement: { plan: 'pro', licenceType: 'monthly', status: 'active', expiresAt: futureIso },
  });
  assert.equal(proMonthly.plan, 'pro');
  assert.equal(proMonthly.licenceType, 'monthly');
  assert.equal(proMonthly.savedClipsMax, 50);

  const proLifetime = capMod.resolveCapabilities({
    isDev: false,
    entitlement: { plan: 'pro', licenceType: 'lifetime', status: 'active', expiresAt: null },
  });
  assert.equal(proLifetime.plan, 'pro');
  assert.equal(proLifetime.licenceType, 'lifetime');
  assert.equal(proLifetime.savedClipsMax, 50);

  // Expired monthly falls back to Free
  const pastIso = new Date(Date.now() - 86400_000).toISOString();
  const expiredMonthly = capMod.resolveCapabilities({
    isDev: false,
    entitlement: { plan: 'pro', licenceType: 'monthly', status: 'active', expiresAt: pastIso },
  });
  assert.equal(expiredMonthly.plan, 'free');

  console.log('Test 1 (Capabilities Free default, dev-only override & Monthly/Lifetime): PASS');
}

// ============================================================================
// 2. Presets & Branding Sanitization Tests
// ============================================================================
{
  const presetsMod = loadTsModule('src/shared/presets.ts', false);

  const preset = presetsMod.sanitizePresetInput({
    name: '  Gaming Split  ',
    layout: { compositionRatio: '30/70', splitPercent: 32, swapOrder: true, aspectRatio: '9:16' },
    caption: { color: 'black', yPercent: 68 },
    branding: { enabled: true, handle: '  @sahilplays  ', position: 'bottom-right', opacity: 0.9 },
    exportDefaults: { mode: 'remaster', deblurPreset: 'maximum' },
  }, 1000);

  assert.equal(preset.schemaVersion, 1);
  assert.equal(preset.name, 'Gaming Split');
  assert.equal(preset.layout.splitPercent, 32);
  assert.equal(preset.layout.swapOrder, true);
  assert.equal(preset.branding.enabled, true);
  assert.equal(preset.branding.handle, '@sahilplays');
  assert.equal(preset.branding.position, 'bottom-right');

  // Empty handle forces branding.enabled = false
  const noHandle = presetsMod.sanitizeBrandingConfig({ enabled: true, handle: '   ' });
  assert.equal(noHandle.enabled, false);

  // Max 20 presets cap
  let list = [];
  for (let i = 0; i < 25; i++) {
    const p = presetsMod.sanitizePresetInput({
      id: `p_${i}`,
      name: `Preset ${i}`,
      layout: { compositionRatio: '50/50', splitPercent: 50, swapOrder: false, aspectRatio: '9:16' },
      caption: { color: 'white', yPercent: 72 },
      branding: presetsMod.DEFAULT_BRANDING_CONFIG,
      exportDefaults: { mode: 'quick', deblurPreset: 'balanced' },
    }, 1000 + i);
    list = presetsMod.upsertPresetInList(list, p);
  }
  assert.equal(list.length, 20);
  list = presetsMod.deletePresetFromList(list, 'p_24');
  assert.equal(list.length, 19);

  console.log('Test 2 (Presets & Branding sanitization + max-20 cap): PASS');
}

// ============================================================================
// 3. ZIP Export & Real Windows Extraction Integrity Test
// ============================================================================
{
  const zipMod = loadTsModule('src/shared/zipExport.ts', false);

  const file1 = new TextEncoder().encode('Hello Clipki MP4 stream 1 - ' + 'A'.repeat(256));
  const file2 = new TextEncoder().encode('Hello Clipki MP4 stream 2 - ' + 'B'.repeat(512));
  const file3 = new TextEncoder().encode('Duplicate name test payload');

  const { parts, totalBytes, filenames } = zipMod.createZipParts([
    { filename: '../../evil/My Clip: 01?.mp4', data: file1, lastModified: new Date('2026-12-21T10:00:00Z') },
    { filename: 'Second Clip.mp4', data: file2, lastModified: new Date('2026-12-21T10:01:00Z') },
    { filename: 'Second Clip.mp4', data: file3, lastModified: new Date('2026-12-21T10:02:00Z') },
  ]);

  assert.deepEqual(filenames, ['My Clip 01.mp4', 'Second Clip.mp4', 'Second Clip (2).mp4']);
  const combined = Buffer.concat(parts.map((p) => Buffer.from(p)));
  assert.equal(combined.length, totalBytes);

  // Cancellation test
  const ac = new AbortController();
  ac.abort();
  assert.throws(
    () => zipMod.createZipParts([{ filename: 'a.mp4', data: file1 }], { signal: ac.signal }),
    (err) => err.name === 'AbortError'
  );

  // Real Windows Expand-Archive verification
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipki-zip-test-'));
  const zipPath = path.join(tmpDir, 'test-batch.zip');
  const outDir = path.join(tmpDir, 'extracted');
  fs.writeFileSync(zipPath, combined);

  try {
    if (process.platform === 'win32') {
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath}', '${outDir}')`,
        ],
        { stdio: 'pipe' }
      );
    } else {
      fs.mkdirSync(outDir, { recursive: true });
      execFileSync('unzip', ['-q', zipPath, '-d', outDir], { stdio: 'pipe' });
    }

    const extractedFiles = fs.readdirSync(outDir);
    assert.deepEqual(extractedFiles.sort(), ['My Clip 01.mp4', 'Second Clip (2).mp4', 'Second Clip.mp4'].sort());
    const ext1 = fs.readFileSync(path.join(outDir, 'My Clip 01.mp4'));
    const ext2 = fs.readFileSync(path.join(outDir, 'Second Clip.mp4'));
    const ext3 = fs.readFileSync(path.join(outDir, 'Second Clip (2).mp4'));

    assert.equal(Buffer.compare(ext1, Buffer.from(file1)), 0);
    assert.equal(Buffer.compare(ext2, Buffer.from(file2)), 0);
    assert.equal(Buffer.compare(ext3, Buffer.from(file3)), 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('Test 3 (ZIP STORE builder, sanitization, deduplication & Windows Expand-Archive): PASS');
}

// ============================================================================
// 4. Batch Exporter Sequential Queue, Error Isolation & Cancellation Tests
// ============================================================================
{
  const batchMod = loadTsModule('src/overlay/batchExporter.ts', false);

  const mockRecords = new Map([
    ['c1', { id: 'c1', title: 'Clip One', savedAt: 1000, mimeType: 'video/mp4', videoBlob: new Blob(['ftypMP4data1'], { type: 'video/mp4' }) }],
    ['c2', null], // Missing / corrupt clip -> should be isolated, not abort batch
    ['c3', { id: 'c3', title: 'Clip Three', savedAt: 2000, mimeType: 'video/mp4', videoBlob: new Blob(['ftypMP4data3'], { type: 'video/mp4' }) }],
  ]);

  const callOrder = [];
  const quickOut = await batchMod.runBatchExport({
    clipIds: ['c1', 'c2', 'c3'],
    mode: 'quick',
    getClipById: async (id) => {
      callOrder.push(id);
      return mockRecords.get(id) ?? null;
    },
  });

  assert.deepEqual(callOrder, ['c1', 'c2', 'c3']);
  assert.ok(quickOut.zipBlob instanceof Blob);
  assert.ok(quickOut.result.exportAttemptId.length > 0);
  assert.deepEqual(quickOut.result.completedClipIds, ['c1', 'c3']);
  assert.deepEqual(quickOut.result.failedClipIds, ['c2']);
  assert.equal(quickOut.result.cancelled, false);
  assert.equal(quickOut.result.zipDispatched, false); // Caller sets true after download dispatch

  // Remaster reuse + mid-batch cancellation test
  const ac = new AbortController();
  const remasterCalls = [];
  const cancelOut = await batchMod.runBatchExport({
    clipIds: ['c1', 'c3'],
    mode: 'remaster',
    deblurPreset: 'maximum',
    signal: ac.signal,
    getClipById: async (id) => mockRecords.get(id) ?? null,
    remasterFn: async (blob, onProg, cfg) => {
      remasterCalls.push(cfg);
      onProg?.(50);
      ac.abort(); // Cancel after first clip
      return blob;
    },
  });

  assert.equal(remasterCalls.length, 1);
  assert.equal(remasterCalls[0].resolution, '1080p');
  assert.equal(remasterCalls[0].sharpness, 1.45);
  assert.equal(cancelOut.zipBlob, null);
  assert.equal(cancelOut.result.cancelled, true);

  console.log('Test 4 (Batch Exporter sequential queue, error isolation, remaster reuse & cancellation): PASS');
}
