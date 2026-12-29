// tests/m2_advanced_export.test.mjs
// Run via: node tests/m2_advanced_export.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const ROOT = process.cwd();

const moduleCache = new Map();
function loadTsModule(relPath, importMetaDev = false) {
  const cacheKey = `${relPath}::dev=${importMetaDev}`;
  if (moduleCache.has(cacheKey)) return moduleCache.get(cacheKey);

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

console.log('--- Clipki M2 Advanced Export Unit Tests ---');

const renderMath = loadTsModule('src/overlay/renderMath.ts', false);
const capabilities = loadTsModule('src/shared/capabilities.ts', false);
const presets = loadTsModule('src/shared/presets.ts', false);

// Test 1: All 8 (aspectRatio x resolution) dimension pairs are exact and even-numbered
{
  const expected = [
    ['9:16', '1080p', 1080, 1920],
    ['9:16', '2k', 1440, 2560],
    ['1:1', '1080p', 1080, 1080],
    ['1:1', '2k', 1440, 1440],
    ['4:5', '1080p', 1080, 1350],
    ['4:5', '2k', 1440, 1800],
    ['16:9', '1080p', 1920, 1080],
    ['16:9', '2k', 2560, 1440],
  ];
  for (const [ar, res, w, h] of expected) {
    const dims = renderMath.getExportDimensions(ar, res);
    assert.equal(dims.width, w, `${ar} ${res} width`);
    assert.equal(dims.height, h, `${ar} ${res} height`);
    assert.equal(dims.width % 2, 0);
    assert.equal(dims.height % 2, 0);
  }
  console.log('Test 1 (8 Aspect Ratio x Resolution dimensions): PASS');
}

// Test 2: Split layout geometry (16:9 side-by-side vs 9:16/1:1/4:5 top-bottom + single-frame)
{
  const horiz = renderMath.getSplitLayoutRects('16:9', 1920, 1080, 40, '50/50', true, true);
  assert.deepEqual(horiz.rect1, { dx: 0, dy: 0, dw: 768, dh: 1080 });
  assert.deepEqual(horiz.rect2, { dx: 768, dy: 0, dw: 1152, dh: 1080 });

  const vert = renderMath.getSplitLayoutRects('4:5', 1080, 1350, 30, '50/50', true, true);
  assert.deepEqual(vert.rect1, { dx: 0, dy: 0, dw: 1080, dh: 405 });
  assert.deepEqual(vert.rect2, { dx: 0, dy: 405, dw: 1080, dh: 945 });

  const single = renderMath.getSplitLayoutRects('1:1', 1080, 1080, 30, '50/50', true, false);
  assert.deepEqual(single.rect1, { dx: 0, dy: 0, dw: 1080, dh: 1080 });
  assert.equal(single.rect2, null);
  console.log('Test 2 (Split layout geometry for 16:9, 4:5, 1:1 & single-frame): PASS');
}

// Test 3: H.264 Codec Level candidates (Level 5.2 for 2K@60, Level 5.1 for 2K@30, Level 4.2 for 1080p)
{
  const c2k60 = renderMath.getCandidateH264Configs(1440, 2560, 60, 16_000_000);
  assert.equal(c2k60[0].codec, 'avc1.4d0034'); // Level 5.2 first
  assert.equal(c2k60[1].codec, 'avc1.640034');

  const c2k30 = renderMath.getCandidateH264Configs(1440, 2560, 30, 12_000_000);
  assert.equal(c2k30[0].codec, 'avc1.4d0033'); // Level 5.1 first

  const c1080 = renderMath.getCandidateH264Configs(1080, 1920, 60, 8_000_000);
  assert.equal(c1080[0].codec, 'avc1.4d002a'); // Level 4.2

  // Runtime probing: picks first supported, or returns supported=false without silent downgrade
  const resOk = await renderMath.selectSupportedH264Config(1440, 2560, 60, 16_000_000, async (cfg) => ({
    supported: cfg.codec === 'avc1.640034' && cfg.hardwareAcceleration === 'no-preference',
    config: cfg,
  }));
  assert.equal(resOk.supported, true);
  assert.equal(resOk.config.codec, 'avc1.640034');

  const resFail = await renderMath.selectSupportedH264Config(1440, 2560, 60, 16_000_000, async () => ({
    supported: false,
  }));
  assert.equal(resFail.supported, false);
  assert.ok(resFail.reason.includes('1440×2560'));
  console.log('Test 3 (H.264 Level 5.2/5.1/4.2 probing & no silent downgrade): PASS');
}

// Test 4: Explicit Capability Array Checks & Bitrate Scaling
{
  assert.deepEqual(capabilities.FREE_CAPABILITIES.allowedResolutions, ['1080p']);
  assert.deepEqual(capabilities.FREE_CAPABILITIES.allowedFps, [30]);
  assert.deepEqual(capabilities.FREE_CAPABILITIES.allowedQualityPresets, ['standard']);
  assert.deepEqual(capabilities.FREE_CAPABILITIES.allowedAspectRatios, ['9:16']);

  assert.equal(capabilities.PRO_CAPABILITIES.allowedResolutions.includes('2k'), true);
  assert.equal(capabilities.PRO_CAPABILITIES.allowedFps.includes(60), true);
  assert.equal(capabilities.PRO_CAPABILITIES.allowedQualityPresets.includes('studio'), true);

  assert.equal(renderMath.computeTargetBitrate('standard', '1080p', 30), 6_000_000);
  assert.equal(renderMath.computeTargetBitrate('studio', '2k', 60), 28_000_000);
  console.log('Test 4 (Capability arrays & bitrate scaling): PASS');
}

// Test 5: M1 Preset Backward Compatibility
{
  const v1PresetInput = {
    name: 'Legacy M1 Preset',
    layout: { compositionRatio: '50/50', splitPercent: 50, swapOrder: false, aspectRatio: '1:1' },
    caption: { color: 'white', yPercent: 72 },
    branding: { enabled: true, handle: '@legacy', position: 'top-left', opacity: 0.8 },
    exportDefaults: { mode: 'quick', deblurPreset: 'balanced' },
  };
  const sanitized = presets.sanitizePresetInput(v1PresetInput, 5000);
  assert.equal(sanitized.layout.aspectRatio, '1:1');
  assert.equal(sanitized.exportDefaults.mode, 'quick');
  console.log('Test 5 (M1 Preset aspect ratio & backward compatibility): PASS');
}

// Test 6: Responsive branding fitting for short, medium & long creator handles across 9:16/1:1/4:5/16:9 & 1080p/2K
{
  const brandingMod = loadTsModule('src/overlay/brandingOverlay.ts');
  const handles = ['@ok', '@creator_hub', '@getbetteratpublicspeaking.com'];
  const targets = [
    ['9:16', '1080p'],
    ['9:16', '2k'],
    ['1:1', '1080p'],
    ['4:5', '1080p'],
    ['16:9', '1080p'],
  ];

  for (const [ar, res] of targets) {
    const { width, height } = renderMath.getExportDimensions(ar, res);
    const scale = Math.min(width, height) / 1080;
    const baseFs = Math.round(30 * scale);
    const minFs = Math.max(12, Math.round(15 * scale));
    const padX = Math.round(20 * scale);
    const margin = Math.round(36 * scale);

    for (const h of handles) {
      const fit = brandingMod.computeResponsiveBrandingFit(h, width, baseFs, minFs, padX, margin);
      assert.ok(fit.boxWidth <= width - margin * 2, `${ar} ${res} ${h} boxWidth ${fit.boxWidth} exceeded container`);
      assert.ok(fit.fontSize >= minFs && fit.fontSize <= baseFs);
    }
  }

  // Also verify live preview width (212px) scales down long handle proportionally
  const previewShort = brandingMod.computeResponsiveBrandingFit('@ok', 212, 10, 7, 8, 12);
  const previewLong = brandingMod.computeResponsiveBrandingFit('@getbetteratpublicspeaking.com', 212, 10, 7, 8, 12);
  assert.equal(previewShort.fontSize, 10);
  assert.ok(previewLong.fontSize < 10 && previewLong.fontSize >= 7);
  assert.ok(previewLong.boxWidth <= 212 - 24);
  console.log('Test 6 (Responsive branding fitting for short/medium/long handles across aspect ratios): PASS');
}

// Test 7: composerV2 synchronous VideoFrame snapshot & decoded-audio playbackRate pacing
{
  const composerV2Src = fs.readFileSync(path.resolve('src/overlay/composerV2.ts'), 'utf8');
  assert.ok(!composerV2Src.includes('isEncodingFrame'), 'composerV2 must not drop rVFC frames behind isEncodingFrame');
  assert.ok(!composerV2Src.includes('createImageBitmap(canvas)'), 'composerV2 must not stall on async createImageBitmap(canvas)');
  assert.ok(composerV2Src.includes('sourceVideo.playbackRate = fps >= 50 ? 0.5 : 0.75'));
  assert.ok(composerV2Src.includes('pendingVideoFrames >= 4 && !sourceVideo.paused'));
  assert.ok(composerV2Src.includes('await encodeQueue'));
  console.log('Test 7 (composerV2 stutter-free VideoFrame queue & playbackRate pacing): PASS');
}
