import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('--- Running Clipki Pre-Launch UX/UI Redesign & Crop Parity Tests ---');

// 1. Workstream A: Studio & Moment Finder cleanup
const overlayApp = read('src/overlay/OverlayApp.tsx');
const momentPanel = read('src/overlay/MomentFinderPanel.tsx');

assert.ok(!overlayApp.includes('Select crop frames'), 'Should rename Select crop frames to Select capture frames');
assert.ok(overlayApp.includes('Select capture frames'), 'Select capture frames label present');
assert.ok(!overlayApp.includes('Stop Recording'), 'Recording stop button simplified to Stop');
assert.ok(overlayApp.includes('Help, Quality Tips &amp; Shortcuts'), 'Compact Help & Tips CTA present');
assert.ok(overlayApp.includes('Help, Tips &amp; Shortcuts'), 'Help, Tips & Shortcuts modal present');

assert.ok(!momentPanel.includes('windows evaluated'), 'Technical evaluated-window text removed');
assert.ok(!momentPanel.includes('signalTags.slice'), 'Redundant signalTags removed');
assert.ok(momentPanel.includes('% Match'), 'Understandable Match score badge present');
assert.ok(momentPanel.includes('onDismiss'), 'Dismiss functionality preserved in MomentFinderPanel');
console.log('Test 1: Workstream A (Studio & Moment Finder) -> PASS');

// 2. Workstream B: Modals & Pro Comparison
const planPricingGrid = read('src/overlay/PlanPricingGrid.tsx');
assert.ok(
  planPricingGrid.includes('clipnu-plan-compare-grid') && overlayApp.includes('<PlanPricingGrid'),
  'Universal Free vs Pro comparison modal present'
);
assert.ok(overlayApp.includes('Discard this recording?'), 'Dedicated Discard confirmation modal present');
assert.ok(overlayApp.includes('Delete all saved clips?'), 'Dedicated Clear All confirmation modal present');
assert.ok(!overlayApp.includes('Discard?'), 'Inline Discard?/Keep buttons removed');
console.log('Test 2: Workstream B (Modals & Pro Comparison) -> PASS');

// 3. Workstream C: Preview, Captions & Download
assert.ok(!overlayApp.includes('clipnu-review-specs-tag'), 'Technical codec/file-size badge removed');
assert.ok(!overlayApp.includes('Creator Presets'), 'Creator Presets removed');
assert.ok(!overlayApp.includes('Creator Handle Preview'), 'Creator Handle Preview removed');
assert.ok(overlayApp.includes('clipnu-ai-locked-btn'), 'Free AI Captions uses locked style without active shimmer');
assert.ok(overlayApp.includes('AI Subtitles ready'), 'AI Subtitles completion state updated');
assert.ok(overlayApp.includes('controlsList="nodownload"'), 'Native video download bypassed prevented');
assert.ok(overlayApp.includes('<h3 className="clipnu-download-title">Download</h3>'), 'Simplified Download modal title present');
assert.ok(!overlayApp.includes('9-tap GPU'), 'GPU/9-tap technical jargon removed from Download modal');
console.log('Test 3: Workstream C (Preview, Captions & Download) -> PASS');

// 4. Workstream D: Library, Settings & Website
const savedClipsView = read('src/overlay/SavedClipsView.tsx');
assert.ok(savedClipsView.includes('clipnu-library-stats-pills'), 'Compact dashboard stat pills present in Library');
assert.ok(savedClipsView.includes('clipnu-saved-list'), 'Compact list layout present in Library');
assert.ok(savedClipsView.includes('clipnu-batch-action-row two-buttons'), '2-button batch action bar present');
assert.ok(savedClipsView.includes('Delete this clip?'), 'Dedicated single-clip Delete confirmation modal present');
assert.ok(!savedClipsView.includes('clipnu-delete-confirm-row'), 'Inline single-clip delete row removed');
assert.ok(savedClipsView.includes('These clips will be permanently removed from your library.'), 'Dedicated batch Delete confirmation modal present');
assert.ok(savedClipsView.includes('Export ZIP'), 'Simplified ZIP export options modal present');
assert.ok(overlayApp.includes('Delete all saved clips?'), 'Dedicated Clear All confirmation modal present');
assert.ok(
  overlayApp.includes('Having trouble connecting?') && overlayApp.includes('aria-expanded={showManualConnectCode}'),
  'Manual connection code behind accessible secondary disclosure'
);
assert.ok(overlayApp.includes('Give Feedback'), 'Prominent Give Feedback CTA present in Settings');
assert.ok(!overlayApp.includes('Quick Record Key (R)'), 'Redundant R shortcut toggle removed from Settings');
console.log('Test 4: Workstream D (Library, Settings & Website) -> PASS');

// 5. Workstream E & QA Corrections: Aspect Ratio, Crop Parity, Passive Wheel & Modal Typography
const renderMath = read('src/overlay/renderMath.ts');
const phonePreview = read('src/overlay/PhonePreview.tsx');
const overlayCss = read('src/overlay/Overlay.css');
assert.ok(renderMath.includes('Math.max(0.4, Math.min(3.0, rawScale))'), 'renderMath supports zoom-out (<1.0) and zoom-in (>1.0)');
assert.ok(phonePreview.includes("from './renderMath'"), 'PhonePreview uses calculateCropRect from renderMath for parity');
assert.ok(phonePreview.includes('clipnu-zoom-thirds-grid'), 'Rule-of-thirds crop grid present in PhonePreview');
assert.ok(phonePreview.includes('clipnu-zoom-top-actions') && phonePreview.includes('Reset zoom and pan'), 'Top-right Reset icon and Apply Zoom controls present');
assert.ok(!phonePreview.includes('onWheel={'), 'React passive onWheel removed from PhonePreview');
assert.ok(phonePreview.includes("addEventListener('wheel', handleNativeWheel, { passive: false })"), 'Non-passive native wheel listener registered');
assert.ok(overlayCss.includes('.clipnu-phone-frame.review-mode-viewport.aspect-16-9'), 'Phone frame overrides width for 16:9 landscape');
assert.ok(overlayCss.includes('.clipnu-preview-fullwidth-workspace') && overlayCss.includes('height: 340px;') && overlayCss.includes('width: calc(100% + 40px);'), 'Edge-to-edge full-width and tall dark preview workspace present');
assert.ok(overlayCss.includes('--ck-lime: #B6FF00') && overlayCss.includes('--ck-ink: #101310'), 'Website-aligned design tokens present in Overlay.css');
assert.ok(overlayCss.includes('flex-direction: row !important;'), 'Feedback banner enforces horizontal row layout');
assert.ok(overlayCss.includes('padding: 0 34px 0 12px;') && overlayCss.includes('appearance: none;'), 'Shared dropdown right-padding and chevron styling present');
assert.ok(!phonePreview.includes('Clip Preview ('), 'Redundant Clip Preview ratio label removed');
assert.ok(overlayCss.includes('width: 340px;') && overlayCss.includes('height: 191px;'), '16:9 landscape dimensions present inside full-width workspace');
assert.ok(overlayCss.includes('.clipnu-download-modal-backdrop {\n  font-family:') || overlayCss.includes(".clipnu-download-modal-backdrop {\r\n  font-family:"), 'Modal backdrop enforces consistent sans-serif font-family');
assert.ok(overlayCss.includes('box-sizing: border-box;') && overlayCss.includes('overflow: hidden;'), 'Rendering progress card prevents horizontal bleeding');
console.log('Test 5: Workstream A/B/G/I (Design System, Edge-to-Edge Preview, Feedback Row, Dropdowns, Progress Box) -> PASS');

// 6. Final Pre-Launch Corrections: Shadow DOM Portals, Filmstrip Trim Sync, Pro Edit, ZIP Parity, Playback Perf, 2D Pan at 1x, Decode Recovery
assert.ok(savedClipsView.includes("getElementById?.('clipnu-shadow-root')") && savedClipsView.includes("createPortal("), 'SavedClipsView portals Download ZIP, Bulk Delete and Single Delete modals into Shadow DOM root');
assert.ok(savedClipsView.includes('Library full') && savedClipsView.includes('Monthly export limit reached'), 'Compact usage alert banners present in Library');
assert.ok(savedClipsView.includes('zipChoice') && savedClipsView.includes('zipFps') && savedClipsView.includes('zipQuality'), 'ZIP export modal exposes shared Resolution/Clarity/FPS/Quality options');

const batchExporter = read('src/overlay/batchExporter.ts');
assert.ok(batchExporter.includes('resolution =') && batchExporter.includes('fps =') && batchExporter.includes('quality ='), 'batchExporter applies shared resolution, fps, quality and clarity options');

const filmstrip = read('src/overlay/FilmstripTrimTimeline.tsx');
assert.ok(filmstrip.includes('clampTrimRange') && filmstrip.includes('clipnu-filmstrip-handle') && filmstrip.includes('onTrimStart'), 'Interactive FilmstripTrimTimeline supports live trim pause callback');
assert.ok(!filmstrip.includes('adjustStart') && !filmstrip.includes('adjustEnd'), 'Separate Start/End +/- buttons removed from FilmstripTrimTimeline');
assert.ok(overlayApp.includes('<FilmstripTrimTimeline') && overlayApp.includes('captureDiagnostics.blobDuration || recordingElapsed'), 'FilmstripTrimTimeline shared across Studio Review (with fallback duration) and Library Edit');
assert.ok(overlayApp.includes('[capabilities.canEditClips, openProUpgradePrompt, triggerToast]'), 'handleStartEditClip includes capabilities.canEditClips dependency');
assert.ok(overlayApp.includes('Sign in') && overlayApp.includes('Sign out'), 'Simplified Account UI uses Sign in / Sign out');
assert.ok(phonePreview.includes('trimmingActive') && phonePreview.includes('trimOriginPendingRef') && phonePreview.includes('drewPausedFrame'), 'PhonePreview supports trim-pause, trimStart playback origin, and throttled playback');
assert.ok(phonePreview.includes('playbackError') && phonePreview.includes('HAVE_CURRENT_DATA'), 'PhonePreview includes defensive decoder readiness and retry recovery');

const bgSrc = read('src/background/index.ts');
assert.ok(bgSrc.includes('anonRegisterInFlight') && bgSrc.includes('res.status === 401'), 'Anonymous token registration deduplicates concurrent calls and only re-registers on 401');
assert.ok(phonePreview.includes("ctx.fillStyle = '#000000'") && phonePreview.includes('computeAlignedGeometry') && phonePreview.includes('geo.fullX - geo.outX'), 'Pixel-aligned original capture area and output frame preview transform implemented');
assert.ok(phonePreview.includes('bgContextCanvasRef') && phonePreview.includes('renderZoomContextBackground'), 'Full selected capture area rendered as dimmed context during zoom/pan');
assert.ok(phonePreview.includes('if (!vid.paused) return;') && phonePreview.includes('if (video.paused)'), 'Trim playback micro-stutter prevented by avoiding mid-playback seeks and redundant timeupdate state');
assert.ok(overlayApp.includes('fixWebmDuration(rawStoppedBlob') && overlayApp.includes('fixWebmDuration(rawBlob'), 'Raw MediaRecorder WebM blobs patched with valid EBML duration before review playback');
assert.ok(overlayApp.includes('generateUniqueClipTitle') && !overlayApp.includes('clipki-review-title') && !overlayApp.includes('clipki-edit-title'), 'Manual Clip Title inputs removed and automatic unique clip naming implemented');
assert.ok(
  overlayCss.includes('.clipnu-zoom-top-actions') &&
  overlayCss.includes('.clipnu-zoom-reset-icon-btn') &&
  phonePreview.includes('clipnu-zoom-top-actions') &&
  !phonePreview.includes('clipnu-zoom-step-btn') &&
  !phonePreview.includes('↺ Reset') &&
  overlayCss.includes('.clipnu-save-clip-btn:not(:disabled)') &&
  overlayCss.includes('.clipnu-save-clip-btn:disabled') &&
  (overlayCss.includes('.clipnu-settings-divider {\n  display: none;') || overlayCss.includes('.clipnu-settings-divider {\r\n  display: none;')) &&
  overlayCss.includes('.clipnu-saved-list-item'),
  'Zoom top actions simplified (Reset icon + Check), button states preserved, and global less-boxy styling applied'
);

// Test 7: Pro-only video trimming, Library duration outside thumbnail, and serialized WebM seeking
const filmstripSrc = read('src/overlay/FilmstripTrimTimeline.tsx');
const savedClipsSrc = read('src/overlay/SavedClipsView.tsx');
assert.ok(
  filmstripSrc.includes('locked = false') &&
  filmstripSrc.includes('disabled={locked}') &&
  filmstripSrc.includes('onLockedClick?.()') &&
  overlayApp.includes('locked={!capabilities.canEditClips}') &&
  overlayApp.includes("openProUpgradePrompt('Video Trimming')"),
  'Video trimming is gated behind Pro capabilities with locked UI and upgrade prompt'
);
assert.ok(
  !savedClipsSrc.includes('clipnu-saved-dur-tag') &&
  savedClipsSrc.includes('clipnu-saved-meta-dur'),
  'Library clip duration moved out of thumbnail overlay into clip metadata row'
);
assert.ok(
  phonePreview.includes('safeSeekVideo') &&
  phonePreview.includes('HAVE_CURRENT_DATA'),
  'PhonePreview serializes seeks and defers until HAVE_CURRENT_DATA'
);

// Test 8: 1:1 square aspect ratio geometry, pan/zoom/reset, and export parity
assert.ok(
  overlayCss.includes('.clipnu-phone-frame.review-mode-viewport.aspect-1-1') &&
  overlayCss.includes('width: 280px;') &&
  overlayCss.includes('height: 280px;') &&
  renderMath.includes("case '1:1':") &&
  renderMath.includes('width: 1080, height: 1080') &&
  renderMath.includes('width: 1440, height: 1440') &&
  phonePreview.includes('handleSliceDoubleClick') &&
  phonePreview.includes('handleZoomPanMouseDown') &&
  phonePreview.includes('panOffset: { x: 0, y: 0 }'),
  '1:1 square aspect ratio supports full zoom, 2D pan, reset, and 1080x1080/1440x1440 export parity'
);

// Test 9: Background-tab visibility safeguard during clip rendering/saving
assert.ok(
  overlayApp.includes('activeSaveSessionIdRef') &&
  overlayApp.includes('pendingBgInterruptNoticeRef') &&
  overlayApp.includes("document.addEventListener('visibilitychange', handleVisibilityChange)") &&
  overlayApp.includes('Clip processing was interrupted because Clipki was moved to the background. Keep this tab active while saving your clip.'),
  'Background-tab visibility safeguard cancels save persistence and notifies user on return'
);
console.log('Test 6: Final QA Corrections (Pixel-Aligned Context, Global Less-Boxy Design, WebM Duration Fix) -> PASS');

console.log('--- ALL PRE-LAUNCH REDESIGN TESTS PASSED ---');
