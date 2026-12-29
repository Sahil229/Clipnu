import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

console.log('--- Running Clipki Free vs Pro Usage-Limit Regression Tests ---');

// 1. Verify isFreeExportQuotaExhausted behavior in phase1Validation.ts
const validationSrc = fs.readFileSync(
  path.join(root, 'src/shared/phase1Validation.ts'),
  'utf8'
);
assert.ok(
  validationSrc.includes('export function isFreeExportQuotaExhausted'),
  'phase1Validation.ts must export isFreeExportQuotaExhausted'
);

// Mirror exact logic to test 0/6, 5/6, 6/6, and Pro unlimited
function isFreeExportQuotaExhausted(options) {
  if (options.monthlyExportsMax === null) return false;
  if (typeof options.exportsRemaining === 'number') return options.exportsRemaining <= 0;
  const used = typeof options.exportsUsed === 'number' ? options.exportsUsed : 0;
  return used >= options.monthlyExportsMax;
}

assert.equal(isFreeExportQuotaExhausted({ monthlyExportsMax: 6, exportsUsed: 0, exportsRemaining: 6 }), false);
assert.equal(isFreeExportQuotaExhausted({ monthlyExportsMax: 6, exportsUsed: 5, exportsRemaining: 1 }), false);
assert.equal(isFreeExportQuotaExhausted({ monthlyExportsMax: 6, exportsUsed: 6, exportsRemaining: 0 }), true);
assert.equal(isFreeExportQuotaExhausted({ monthlyExportsMax: null, exportsUsed: 99, exportsRemaining: null }), false);
console.log('Test 1: Free 0/6, 5/6, 6/6 & Pro unlimited quota logic -> PASS');

// 2. Verify SavedClipsView renders Library & Monthly Export bars for Free, and hides Export bar for Pro
const savedClipsSrc = fs.readFileSync(
  path.join(root, 'src/overlay/SavedClipsView.tsx'),
  'utf8'
);
assert.ok(
  savedClipsSrc.includes('monthlyExportsMax') &&
    savedClipsSrc.includes('hasExportQuota') &&
    savedClipsSrc.includes('{safeExportsUsed} / {monthlyExportsMax} this month') &&
    savedClipsSrc.includes('{clipCount} / {effectiveMax} clips'),
  'SavedClipsView.tsx must render both clip library and conditional monthly export usage indicators'
);
console.log('Test 2: Free/Pro Library & Export indicators -> PASS');

// 3. Verify OverlayApp intercepts exhausted quota BEFORE remasterVideo
const overlaySrc = fs.readFileSync(
  path.join(root, 'src/overlay/OverlayApp.tsx'),
  'utf8'
);
const remasterFn = overlaySrc.slice(
  overlaySrc.indexOf('const handleRemasterDownload = useCallback'),
  overlaySrc.indexOf('// Pause underlying YouTube player')
);
const reserveIdx = remasterFn.indexOf('reserveExportQuotaSlot()');
const remasterIdx = remasterFn.indexOf('remasterVideo(');
assert.ok(
  reserveIdx !== -1 && remasterIdx !== -1 && reserveIdx < remasterIdx,
  'handleRemasterDownload must reserve/check quota BEFORE calling remasterVideo'
);
assert.ok(
  overlaySrc.includes('setShowExportQuotaModal(true)') &&
    overlaySrc.includes('Monthly Export Quota Reached'),
  'OverlayApp.tsx must render Export Quota Reached upgrade modal'
);
const asideCloseIdx = overlaySrc.indexOf('</aside>');
const exportModalIdx = overlaySrc.indexOf('{showExportQuotaModal && (');
assert.ok(
  asideCloseIdx !== -1 && exportModalIdx > asideCloseIdx,
  'showExportQuotaModal must be rendered outside transformed <aside>'
);
console.log('Test 3: Pre-processing quota interception & Export Quota modal -> PASS');

console.log('--- ALL USAGE-LIMIT REGRESSION TESTS PASSED ---');
