import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

console.log('--- Running Clipki Phase 1 Core Reliability Tests ---');

// 1. Verify DEFAULT_API_BASE_URL in authBridge.ts
const authBridgeSrc = fs.readFileSync(
  path.join(root, 'src/shared/authBridge.ts'),
  'utf8'
);
assert.ok(
  authBridgeSrc.includes('https://clipki-api-staging.sahilbhatia2209.workers.dev'),
  'authBridge.ts must default to https://clipki-api-staging.sahilbhatia2209.workers.dev'
);
assert.ok(
  !authBridgeSrc.includes('https://clipki-api-staging.workers.dev'),
  'authBridge.ts must not contain broken clipki-api-staging.workers.dev URL'
);
console.log('Test 1: Staging API URL in authBridge.ts -> PASS');

// 2. Verify toast variants & no green checkmark for errors in OverlayApp.tsx / Overlay.css
const overlaySrc = fs.readFileSync(
  path.join(root, 'src/overlay/OverlayApp.tsx'),
  'utf8'
);
const overlayCss = fs.readFileSync(
  path.join(root, 'src/overlay/Overlay.css'),
  'utf8'
);
assert.ok(
  overlaySrc.includes("type ToastVariant = 'success' | 'error' | 'warning' | 'info'"),
  'OverlayApp.tsx must define ToastVariant'
);
assert.ok(
  overlaySrc.includes('variant-${saveToastVariant}') &&
    overlayCss.includes('.clipnu-save-toast.variant-error'),
  'OverlayApp.tsx and Overlay.css must render distinct error toast variant'
);
console.log('Test 2: Toast notification variants -> PASS');

// 3. Verify 10-clip library limit check before renderCompositionV2 & no silent pruning
const clipStorageSrc = fs.readFileSync(
  path.join(root, 'src/shared/clipStorage.ts'),
  'utf8'
);
assert.ok(
  clipStorageSrc.includes('export class LibraryLimitError'),
  'clipStorage.ts must export LibraryLimitError'
);
const saveClipBlock = overlaySrc.slice(
  overlaySrc.indexOf('const saveClip = useCallback'),
  overlaySrc.indexOf('const handleCancelAiCaptions')
);
const canSaveIdx = saveClipBlock.indexOf('!canSaveNewClip(');
const renderIdx = saveClipBlock.indexOf('renderCompositionV2(');
assert.ok(
  canSaveIdx !== -1 && renderIdx !== -1 && canSaveIdx < renderIdx,
  'saveClip must check canSaveNewClip BEFORE calling renderCompositionV2'
);
assert.ok(
  overlaySrc.includes('setShowLibraryLimitModal(true)') &&
    overlaySrc.includes('Upgrade to Pro'),
  'OverlayApp.tsx must render Library Limit Upgrade Modal'
);
console.log('Test 3: Pre-render 10-clip library limit & Upgrade modal -> PASS');

// 4. Verify frame selection validation on Save Clip & removal of silent full-screen fallback
assert.ok(
  overlaySrc.includes('!hasValidSaveSelection(frame1, frame2)'),
  'OverlayApp.tsx must guard Save Clip with hasValidSaveSelection(frame1, frame2)'
);
assert.ok(
  !saveClipBlock.includes('width: 1920, height: 1080'),
  'saveClip must not invent a silent 1920x1080 full-screen frame fallback'
);
console.log('Test 4: Frame selection validation & no silent fallback -> PASS');

// 5. Verify built dist/ bundle embeds the corrected staging API URL
const distAssetsDir = path.join(root, 'dist/assets');
if (fs.existsSync(distAssetsDir)) {
  const jsFiles = fs
    .readdirSync(distAssetsDir)
    .filter((f) => f.endsWith('.js'));
  const foundStagingUrl = jsFiles.some((f) =>
    fs
      .readFileSync(path.join(distAssetsDir, f), 'utf8')
      .includes('https://clipki-api-staging.sahilbhatia2209.workers.dev')
  );
  assert.ok(
    foundStagingUrl,
    'Built dist/assets/*.js must embed https://clipki-api-staging.sahilbhatia2209.workers.dev'
  );
  console.log('Test 5: Built dist/ embeds staging API URL -> PASS');
}

console.log('--- ALL PHASE 1 CORE RELIABILITY TESTS PASSED ---');
