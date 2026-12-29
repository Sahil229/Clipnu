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

console.log('--- Clipki M5 Automatic Audio Normalisation Tests ---');

const audioProc = loadTsModule('src/overlay/audioProcessing.ts');

// Test 1: Quiet speech (-28 dBFS) boosted toward -14 dBFS
{
  const amp = audioProc.dbfsToLinear(-28) * Math.SQRT2;
  const buf = new Float32Array(16000);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = amp * Math.sin((2 * Math.PI * 300 * i) / 16000);
  }
  const analysis = audioProc.analyzeAudioLoudness([buf, buf]);
  const plan = audioProc.computeNormalizationGain(analysis);
  assert.equal(plan.shouldApply, true);
  assert.equal(plan.reason, 'normalize');
  assert.ok(plan.gainDb > 10 && plan.gainDb <= audioProc.MAX_GAIN_DB);

  const left = new Float32Array(buf);
  const right = new Float32Array(buf);
  audioProc.applyNormalizationWithLimiter(left, right, plan.gainLinear);
  const after = audioProc.analyzeAudioLoudness([left, right]);
  assert.ok(Math.abs(after.rmsDbfs - audioProc.TARGET_RMS_DBFS) <= 1.0);
  console.log('Test 1 (Quiet speech normalized toward -14 dBFS): PASS');
}

// Test 2: Normal speech (-14 dBFS within +/-1.5 dB) preserved without amplification
{
  const targetAmp = audioProc.dbfsToLinear(-14) * Math.SQRT2;
  const buf = new Float32Array(16000);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = targetAmp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  }
  const analysis = audioProc.analyzeAudioLoudness([buf, buf]);
  assert.equal(analysis.isBalanced, true);
  const plan = audioProc.computeNormalizationGain(analysis);
  assert.equal(plan.shouldApply, false);
  assert.equal(plan.reason, 'already_balanced');
  console.log('Test 2 (Normal/balanced speech preserved without amplification): PASS');
}

// Test 3: Already-loud audio (-8 dBFS) attenuated safely, never amplified
{
  const loudAmp = audioProc.dbfsToLinear(-8) * Math.SQRT2;
  const buf = new Float32Array(16000);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = loudAmp * Math.sin((2 * Math.PI * 440 * i) / 16000);
  }
  const analysis = audioProc.analyzeAudioLoudness([buf, buf]);
  const plan = audioProc.computeNormalizationGain(analysis);
  assert.equal(plan.shouldApply, true);
  assert.ok(plan.gainDb < 0 && plan.gainLinear < 1.0);
  console.log('Test 3 (Already-loud audio attenuated safely): PASS');
}

// Test 4: Silent audio skipped safely
{
  const silent = new Float32Array(16000);
  const analysis = audioProc.analyzeAudioLoudness([silent, silent]);
  assert.equal(analysis.isSilent, true);
  const plan = audioProc.computeNormalizationGain(analysis);
  assert.equal(plan.shouldApply, false);
  assert.equal(plan.reason, 'silent');
  console.log('Test 4 (Silent audio skipped safely): PASS');
}

// Test 5: Sudden loud peaks constrained below -1 dBFS limiter ceiling (< 1.0)
{
  const quiet = new Float32Array(16000).fill(0.02);
  quiet[100] = 0.85;
  quiet[200] = -0.85;
  const analysis = audioProc.analyzeAudioLoudness([quiet, quiet]);
  const plan = audioProc.computeNormalizationGain(analysis);
  assert.equal(plan.shouldApply, true);

  const left = new Float32Array(quiet);
  const right = new Float32Array(quiet);
  audioProc.applyNormalizationWithLimiter(left, right, plan.gainLinear);
  let maxOut = 0;
  for (let i = 0; i < left.length; i++) {
    maxOut = Math.max(maxOut, Math.abs(left[i]), Math.abs(right[i]));
  }
  assert.ok(maxOut <= audioProc.PEAK_CEILING_LINEAR + 1e-6);
  assert.ok(maxOut < 1.0);
  console.log('Test 5 (Sudden loud peaks limited below -1 dBFS): PASS');
}

// Test 6: No double amplification on repeated export / Library re-export / batch remaster
{
  const quietAmp = audioProc.dbfsToLinear(-24) * Math.SQRT2;
  const left = new Float32Array(16000);
  const right = new Float32Array(16000);
  for (let i = 0; i < left.length; i++) {
    const s = quietAmp * Math.sin((2 * Math.PI * 350 * i) / 16000);
    left[i] = s;
    right[i] = s;
  }
  const firstPlan = audioProc.computeNormalizationGain(audioProc.analyzeAudioLoudness([left, right]));
  assert.equal(firstPlan.shouldApply, true);
  audioProc.applyNormalizationWithLimiter(left, right, firstPlan.gainLinear);

  // Second pass on the already-normalized audio must be a no-op
  const secondPlan = audioProc.computeNormalizationGain(audioProc.analyzeAudioLoudness([left, right]));
  assert.equal(secondPlan.shouldApply, false);
  assert.equal(secondPlan.reason, 'already_balanced');
  console.log('Test 6 (No double amplification on repeated processing): PASS');
}

// Test 7: Automatic normalisation in composerV2 & complete removal of silence-removal code
{
  assert.equal(fs.existsSync(path.resolve('src/overlay/silenceDetector.ts')), false);

  const composerV2Src = fs.readFileSync(path.resolve('src/overlay/composerV2.ts'), 'utf8');
  assert.ok(composerV2Src.includes('if (runnerOpts.normalizeAudio !== false)'));
  assert.ok(composerV2Src.includes('applyNormalizationWithLimiter'));
  assert.ok(composerV2Src.includes('timestampMapper.calculateAudioChunkPts'));
  assert.ok(!composerV2Src.includes('silenceDetector'));
  assert.ok(!composerV2Src.includes('keptIntervals'));

  const overlaySrc = fs.readFileSync(path.resolve('src/overlay/OverlayApp.tsx'), 'utf8');
  assert.ok(!overlaySrc.includes('Remove Silence'));
  assert.ok(!overlaySrc.includes('Restore Original'));
  assert.ok(!overlaySrc.includes('Normalize Audio'));
  assert.ok(!overlaySrc.includes('silenceDetector'));

  const previewSrc = fs.readFileSync(path.resolve('src/overlay/PhonePreview.tsx'), 'utf8');
  assert.ok(!previewSrc.includes('silenceDetector'));
  assert.ok(!previewSrc.includes('keptIntervals'));

  const remasterSrc = fs.readFileSync(path.resolve('src/overlay/remaster.ts'), 'utf8');
  assert.ok(remasterSrc.includes('encodeCanvasStreamToMp4'));

  console.log('Test 7 (Automatic composerV2 normalisation, A/V sync & silence-removal removed): PASS');
}
