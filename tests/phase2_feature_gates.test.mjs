import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

console.log('--- Running Clipki Phase 2 Feature-Gate Regression Tests ---');

const capSrc = fs.readFileSync(path.join(root, 'src/shared/capabilities.ts'), 'utf8');
const overlaySrc = fs.readFileSync(path.join(root, 'src/overlay/OverlayApp.tsx'), 'utf8');
const savedClipsSrc = fs.readFileSync(path.join(root, 'src/overlay/SavedClipsView.tsx'), 'utf8');

// 1. Capabilities matrix flags
assert.ok(
  capSrc.includes('canUseMomentFinder: false') &&
    capSrc.includes('canEditClips: false') &&
    capSrc.includes('canUseMomentFinder: true') &&
    capSrc.includes('canEditClips: true'),
  'capabilities.ts must gate canUseMomentFinder and canEditClips for Free and unlock for Pro'
);
console.log('Test 1: Capabilities matrix (Moment Finder & Editing) -> PASS');

// 2. Clear All gated in both UI and handler
const clearAllFn = overlaySrc.slice(
  overlaySrc.indexOf('const handleClearAllClips = useCallback'),
  overlaySrc.indexOf('const handlePlayClip = useCallback')
);
assert.ok(
  clearAllFn.includes("capabilities.plan !== 'pro'") &&
    clearAllFn.includes("openProUpgradePrompt('Clear All Library')"),
  'handleClearAllClips must block Free users'
);
assert.ok(
  overlaySrc.includes("capabilities.plan !== 'pro' ? (") &&
    overlaySrc.includes('Clear All (Pro)'),
  'Settings Clear All button must be locked for Free users'
);
console.log('Test 2: Clear All Pro-only gate -> PASS');

// 3. Select / Batch / Bulk Delete gated; Individual Delete preserved
const batchDeleteFn = overlaySrc.slice(
  overlaySrc.indexOf('const handleBatchDelete = useCallback'),
  overlaySrc.indexOf('const handleCancelBatchExport = useCallback')
);
assert.ok(
  batchDeleteFn.includes('!capabilities.canBatchExport'),
  'handleBatchDelete must block Free users'
);
assert.ok(
  savedClipsSrc.includes('if (!canBatchExport)') &&
    savedClipsSrc.includes('{canBatchExport && isSelectMode'),
  'SavedClipsView must restrict Select mode and batch bar to Pro'
);
const deleteSavedClipFn = overlaySrc.slice(
  overlaySrc.indexOf('const deleteSavedClip = useCallback'),
  overlaySrc.indexOf('const handleClearAllClips = useCallback')
);
assert.ok(
  !deleteSavedClipFn.includes("capabilities.plan !== 'pro'") &&
    savedClipsSrc.includes('className="clipnu-saved-action-btn delete"'),
  'Individual clip deletion must remain available to Free users'
);
console.log('Test 3: Select/Bulk Delete Pro-only & Individual Delete Free -> PASS');

// 4. Find Moment gated in UI and handleFindMoments; momentFinder.ts untouched
const findMomentsFn = overlaySrc.slice(
  overlaySrc.indexOf('const handleFindMoments = useCallback'),
  overlaySrc.indexOf('const handleSelectMoment = useCallback')
);
assert.ok(
  findMomentsFn.includes('!capabilities.canUseMomentFinder'),
  'handleFindMoments must block Free users'
);
assert.ok(
  overlaySrc.includes('capabilities.canUseMomentFinder ? (') &&
    overlaySrc.includes('clipnu-moment-locked-card'),
  'OverlayApp must render locked Moment Finder card for Free users'
);
console.log('Test 4: Find Moment Pro-only gate -> PASS');

// 5. Advanced Editing gated at Edit button, handleStartEditClip, and handleSaveEditedClip
const startEditFn = overlaySrc.slice(
  overlaySrc.indexOf('const handleStartEditClip = useCallback'),
  overlaySrc.indexOf('const handleSaveEditedClip = useCallback')
);
const saveEditFn = overlaySrc.slice(
  overlaySrc.indexOf('const handleSaveEditedClip = useCallback'),
  overlaySrc.indexOf('const saveClip = useCallback')
);
assert.ok(
  startEditFn.includes('!capabilities.canEditClips') &&
    saveEditFn.includes('!capabilities.canEditClips') &&
    savedClipsSrc.includes('if (!canEditClips)'),
  'Clip editing must be gated at UI entry, handleStartEditClip, and handleSaveEditedClip'
);
console.log('Test 5: Advanced Editing Pro-only gate -> PASS');

// 6. Existing AI Captions, Batch ZIP, 1080p, 2K gates & updated copy
assert.ok(
  !overlaySrc.includes('Enable Pro in Settings → Developer Mode'),
  'Stale Developer Mode upgrade copy must be removed'
);
assert.ok(
  overlaySrc.includes('if (!capabilities.canUseAiCaptions)') &&
    overlaySrc.includes('if (!capabilities.canBatchExport)') &&
    overlaySrc.includes('if (!capabilities.allowedResolutions.includes(res))'),
  'AI Captions, Batch ZIP, and 2K resolution gates must remain intact'
);
console.log('Test 6: Existing gates & updated upgrade copy -> PASS');

console.log('--- ALL PHASE 2 FEATURE-GATE TESTS PASSED ---');
