// tests/phase3d_qa_fixes.test.mjs
// Run via: node tests/phase3d_qa_fixes.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const ROOT = process.cwd();

const tsModuleCache = new Map();

function createTsRequire(fromDir) {
  return (id) => {
    if (id.startsWith('.')) {
      const candidateTs = path.resolve(fromDir, id.endsWith('.ts') ? id : `${id}.ts`);
      if (fs.existsSync(candidateTs)) {
        return loadTsModule(path.relative(ROOT, candidateTs));
      }
    }
    return require(id);
  };
}

function loadTsModule(relPath) {
  const absPath = path.resolve(ROOT, relPath);
  if (tsModuleCache.has(absPath)) {
    return tsModuleCache.get(absPath).exports;
  }
  const source = fs.readFileSync(absPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: absPath,
  }).outputText;

  const mod = { exports: {} };
  tsModuleCache.set(absPath, mod);
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', transpiled);
  fn(mod.exports, createTsRequire(path.dirname(absPath)), mod, absPath, path.dirname(absPath));
  return mod.exports;
}

console.log('--- Clipki Phase 3D QA Regression Tests ---');

// Issue A: Cross-origin Library bridge & non-destructive legacy migration
{
  const ipcCalls = [];
  const legacyClip = {
    id: 'clip-legacy-yt-1',
    title: 'Legacy YouTube Clip',
    duration: 12,
    thumbnailUrl: 'data:image/jpeg;base64,AAAA',
    savedAt: 1700000000000,
    compositionRatio: '50/50',
    videoBlob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/mp4' }),
    mimeType: 'video/mp4',
    blobSize: 4,
  };

  const origChrome = globalThis.chrome;
  const origLocation = globalThis.location;
  const origLocalStorage = globalThis.localStorage;
  const origIndexedDB = globalThis.indexedDB;

  const lsMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => lsMap.get(k) ?? null,
    setItem: (k, v) => lsMap.set(k, String(v)),
  };
  globalThis.location = { protocol: 'https:', href: 'https://example.com/' };
  globalThis.indexedDB = {
    open: () => {
      const req = {};
      setTimeout(() => {
        req.result = {
          transaction: () => ({
            objectStore: () => ({
              getAll: () => {
                const getAllReq = {};
                setTimeout(() => {
                  getAllReq.result = [legacyClip];
                  getAllReq.onsuccess?.();
                }, 0);
                return getAllReq;
              },
            }),
          }),
        };
        req.onsuccess?.();
      }, 0);
      return req;
    },
  };
  globalThis.chrome = {
    runtime: {
      lastError: null,
      sendMessage: (msg, cb) => {
        ipcCalls.push(msg);
        if (msg.type === 'CLIP_STORAGE_IMPORT_BATCH') {
          cb({ ok: true, imported: msg.payload.records.length });
        } else if (msg.type === 'CLIP_STORAGE_GET_ALL_META') {
          cb({
            ok: true,
            metadata: [
              {
                id: legacyClip.id,
                title: legacyClip.title,
                duration: legacyClip.duration,
                thumbnailUrl: legacyClip.thumbnailUrl,
                savedAt: legacyClip.savedAt,
                compositionRatio: legacyClip.compositionRatio,
                mimeType: legacyClip.mimeType,
                blobSize: legacyClip.blobSize,
                hasRawBlob: false,
              },
            ],
          });
        } else {
          cb({ ok: true });
        }
      },
    },
  };

  try {
    const clipStorage = loadTsModule('src/shared/clipStorage.ts');
    const meta = await clipStorage.getAllSavedClipMetadata(10);
    assert.equal(meta.length, 1);
    assert.equal(meta[0].id, 'clip-legacy-yt-1');
    assert.ok(
      ipcCalls.some((c) => c.type === 'CLIP_STORAGE_IMPORT_BATCH'),
      'Content script must migrate legacy origin clips non-destructively to background storage'
    );
    assert.ok(
      ipcCalls.some((c) => c.type === 'CLIP_STORAGE_GET_ALL_META'),
      'Content script must query canonical extension-origin storage'
    );
    assert.equal(lsMap.get('clipki_idb_migrated_v1'), '1');
  } finally {
    globalThis.chrome = origChrome;
    globalThis.location = origLocation;
    globalThis.localStorage = origLocalStorage;
    globalThis.indexedDB = origIndexedDB;
  }

  const bgSrc = fs.readFileSync(path.resolve(ROOT, 'src/background/index.ts'), 'utf8');
  for (const msgType of [
    'CLIP_STORAGE_GET_ALL_META',
    'CLIP_STORAGE_GET_ALL',
    'CLIP_STORAGE_GET_BY_ID',
    'CLIP_STORAGE_SAVE',
    'CLIP_STORAGE_DELETE',
    'CLIP_STORAGE_IMPORT_BATCH',
  ]) {
    assert.ok(bgSrc.includes(msgType), `background/index.ts must handle ${msgType}`);
  }
  console.log('Test 1 (Issue A cross-origin Library bridge & migration): PASS');
}

// Issue B: Authoritative 4-plan pricing & user-state resolution across all upgrade modals (Billing V2 contract)
{
  const pricing = loadTsModule('src/shared/pricing.ts');
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.version, 2);
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.offerLabel, 'Launch Offer');
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.market, 'INTL');
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.currency, 'USD');
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.isStaleFallback, true);
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.lifetime.amountMinor, 11900);
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.lifetime.displayPrice, '$119');
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.lifetime.available, false);
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.monthly.amountMinor, 900);
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.monthly.displayPrice, '$9');
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.monthly.available, false);
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.yearly.amountMinor, 5900);
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.yearly.displayPrice, '$59');
  assert.equal(pricing.DEFAULT_PUBLIC_PRICING.plans.yearly.available, false);
  assert.equal(pricing.parsePublicPricingResponse(null).plans.lifetime.amountMinor, 11900);
  assert.equal(pricing.parsePublicPricingResponse(null).isStaleFallback, true);

  // Free user state on stale/launch-disabled fallback
  const freePlans = pricing.resolveExtensionPlanStates(pricing.DEFAULT_PUBLIC_PRICING, {
    plan: 'free',
    licenceType: 'none',
  });
  assert.deepEqual(
    freePlans.map((p) => p.id),
    ['free', 'lifetime', 'monthly', 'yearly']
  );
  const freeCard = freePlans.find((p) => p.id === 'free');
  const lifeFreeCard = freePlans.find((p) => p.id === 'lifetime');
  const moFreeCard = freePlans.find((p) => p.id === 'monthly');
  const yrFreeCard = freePlans.find((p) => p.id === 'yearly');

  assert.equal(freeCard.statusLabel, 'ACTIVE');
  assert.equal(freeCard.isActive, true);
  assert.equal(lifeFreeCard.priceText, '$119');
  assert.equal(lifeFreeCard.priceSubtext, 'one-time');
  assert.equal(lifeFreeCard.statusLabel, 'LAUNCHING SOON');
  assert.equal(lifeFreeCard.ctaLabel, 'LAUNCHING SOON');
  assert.equal(lifeFreeCard.ctaDisabled, true);
  assert.equal(lifeFreeCard.canCheckout, false);
  assert.equal(lifeFreeCard.isProminent, true);
  assert.equal(moFreeCard.priceText, '$9/month');
  assert.equal(moFreeCard.statusLabel, 'LAUNCHING SOON');
  assert.equal(moFreeCard.ctaDisabled, true);
  assert.equal(moFreeCard.canCheckout, false);
  assert.equal(yrFreeCard.priceText, '$59/year');
  assert.equal(yrFreeCard.statusLabel, 'LAUNCHING SOON');
  assert.equal(yrFreeCard.ctaDisabled, true);
  assert.equal(yrFreeCard.canCheckout, false);

  // Free user state when backend enables Lifetime checkout via V2 API response
  const enabledSnapshot = pricing.parsePublicPricingResponse({
    version: 2,
    offerLabel: 'Launch Offer',
    market: 'INTL',
    currency: 'USD',
    plansById: {
      lifetime: {
        id: 'lifetime',
        name: 'Pro Lifetime',
        amountMinor: 11900,
        currency: 'USD',
        displayPrice: '$119',
        intervalLabel: 'one-time',
        offerLabel: 'Launch Offer',
        available: true,
        availabilityReason: null,
        features: pricing.DEFAULT_PUBLIC_PRICING.plans.lifetime.features,
      },
    },
  });
  const enabledLifeCard = pricing
    .resolveExtensionPlanStates(enabledSnapshot, { plan: 'free', licenceType: 'none' })
    .find((p) => p.id === 'lifetime');
  assert.equal(enabledLifeCard.ctaLabel, 'UPGRADE NOW');
  assert.equal(enabledLifeCard.ctaDisabled, false);
  assert.equal(enabledLifeCard.canCheckout, true);

  // Pro Lifetime user state
  const lifetimePlans = pricing.resolveExtensionPlanStates(pricing.DEFAULT_PUBLIC_PRICING, {
    plan: 'pro',
    licenceType: 'lifetime',
  });
  const freeOnPro = lifetimePlans.find((p) => p.id === 'free');
  const lifeOnPro = lifetimePlans.find((p) => p.id === 'lifetime');
  const moOnPro = lifetimePlans.find((p) => p.id === 'monthly');
  const yrOnPro = lifetimePlans.find((p) => p.id === 'yearly');

  assert.equal(freeOnPro.statusLabel, 'BASE PLAN');
  assert.equal(freeOnPro.isActive, false);
  assert.equal(lifeOnPro.statusLabel, 'ACTIVE / PURCHASED');
  assert.equal(lifeOnPro.isActive, true);
  assert.equal(lifeOnPro.ctaLabel, null);
  assert.equal(lifeOnPro.canCheckout, false);
  assert.equal(moOnPro.statusLabel, 'LAUNCHING SOON');
  assert.equal(moOnPro.canCheckout, false);
  assert.equal(yrOnPro.statusLabel, 'LAUNCHING SOON');
  assert.equal(yrOnPro.canCheckout, false);

  // Verify all 3 upgrade modals in OverlayApp use PlanPricingGrid and Lifetime checkout route
  const overlaySrc = fs.readFileSync(path.resolve(ROOT, 'src/overlay/OverlayApp.tsx'), 'utf8');
  assert.equal(overlaySrc.includes('$49'), false, 'OverlayApp.tsx must not hardcode $49');
  const gridMatches = overlaySrc.match(/<PlanPricingGrid/g) || [];
  assert.equal(gridMatches.length, 3, 'All 3 upgrade modals in OverlayApp must render PlanPricingGrid');
  assert.ok(
    overlaySrc.includes('/pricing?plan=lifetime'),
    'Upgrade modals must open Lifetime checkout flow'
  );

  const gridSrc = fs.readFileSync(path.resolve(ROOT, 'src/overlay/PlanPricingGrid.tsx'), 'utf8');
  assert.ok(gridSrc.includes('resolveExtensionPlanStates'), 'PlanPricingGrid must use resolveExtensionPlanStates');
  assert.ok(gridSrc.includes('clipnu-three-card-grid'), 'PlanPricingGrid must use 3-card website layout');
  assert.ok(gridSrc.includes('clipnu-free-plan-bar'), 'PlanPricingGrid must display Free base plan strip');
  assert.ok(
    gridSrc.includes('monthly: 0, yearly: 1, lifetime: 2'),
    'PlanPricingGrid must order Pro cards as Monthly, Yearly, Lifetime matching website'
  );
  const cssSrc = fs.readFileSync(path.resolve(ROOT, 'src/overlay/Overlay.css'), 'utf8');
  assert.ok(
    cssSrc.includes('.clipnu-download-dialog.clipnu-pro-comparison-dialog') &&
      cssSrc.includes('width: min(1040px, calc(100vw - 48px));') &&
      cssSrc.includes('max-width: 1040px;') &&
      cssSrc.includes('grid-template-columns: repeat(3, minmax(0, 1fr));'),
    'Overlay.css must override 400px dialog cap with 1040px 3-column website layout'
  );
  console.log('Test 2 (Issue B authoritative 3-card + Free pricing & user-state modals): PASS');
}

// Issue C: Export CTA immediate feedback & synchronous duplicate-click lock
{
  const overlaySrc = fs.readFileSync(path.resolve(ROOT, 'src/overlay/OverlayApp.tsx'), 'utf8');
  assert.ok(
    overlaySrc.includes('isExportStartingRef.current || isExportPreparing || isRemastering'),
    'Export handlers must guard against duplicate clicks synchronously'
  );
  assert.ok(
    overlaySrc.includes('disabled={isExportPreparing || isRemastering}'),
    'Export CTA must be disabled immediately during preparation and rendering'
  );
  assert.ok(
    overlaySrc.includes("isExportPreparing ? 'Preparing export…' : 'Export'"),
    'Export CTA must immediately show Preparing export… on click'
  );
  console.log('Test 3 (Issue C Export CTA duplicate-click lock & immediate feedback): PASS');
}

// Issue D: Double-frame divider orientation (9:16 & 4:5 vertical stack; 16:9 & 1:1 horizontal side-by-side)
{
  const renderMath = loadTsModule('src/overlay/renderMath.ts');

  const r916 = renderMath.getSplitLayoutRects('9:16', 1080, 1920, 30, '50/50', true, true);
  assert.equal(r916.rect1.dw, 1080);
  assert.equal(r916.rect2.dx, 0);
  assert.equal(r916.rect2.dy, r916.rect1.dh);

  const r45 = renderMath.getSplitLayoutRects('4:5', 1080, 1350, 40, '50/50', true, true);
  assert.equal(r45.rect1.dw, 1080);
  assert.equal(r45.rect2.dx, 0);
  assert.equal(r45.rect2.dy, r45.rect1.dh);

  const r169 = renderMath.getSplitLayoutRects('16:9', 1920, 1080, 35, '50/50', true, true);
  assert.equal(r169.rect1.dh, 1080);
  assert.equal(r169.rect2.dy, 0);
  assert.equal(r169.rect2.dx, r169.rect1.dw);

  const r11 = renderMath.getSplitLayoutRects('1:1', 1080, 1080, 70, '50/50', true, true);
  assert.equal(r11.rect1.dh, 1080);
  assert.equal(r11.rect2.dy, 0);
  assert.equal(r11.rect2.dx, r11.rect1.dw);
  assert.equal(r11.rect1.dw, 756);

  const previewSrc = fs.readFileSync(path.resolve(ROOT, 'src/overlay/PhonePreview.tsx'), 'utf8');
  assert.ok(
    previewSrc.includes("const isHorizontalLayout = aspectRatio === '16:9' || aspectRatio === '1:1';"),
    'PhonePreview must use horizontal side-by-side split for both 16:9 and 1:1'
  );
  assert.ok(
    previewSrc.includes('moveEvent.clientX - rect.left') && previewSrc.includes('moveEvent.clientY - rect.top'),
    'PhonePreview divider drag must map clientX for horizontal layouts and clientY for vertical stacks'
  );
  assert.ok(
    previewSrc.includes("isHorizontalLayout ? { left: `${topPercent}%` } : { top: `${topPercent}%` }"),
    'PhonePreview divider bar must position via left for 16:9/1:1 and top for 9:16/4:5'
  );

  const cssSrc = fs.readFileSync(path.resolve(ROOT, 'src/overlay/Overlay.css'), 'utf8');
  assert.ok(
    cssSrc.includes('.clipnu-preview-divider-bar.vertical-divider') && cssSrc.includes('cursor: ew-resize;'),
    'Overlay.css must style vertical-divider with ew-resize cursor'
  );
  console.log('Test 4 (Issue D double-frame divider orientation & export parity): PASS');
}

// Test 5: Double-frame zoom/scale background alignment across single-frame, 9:16, 4:5, 16:9, 1:1 & 30/50/70 splits
{
  const phonePreviewSrc = fs.readFileSync(path.resolve(ROOT, 'src/overlay/PhonePreview.tsx'), 'utf8');
  const marker = 'export interface AlignedSliceGeometryParams';
  const endMarker = 'export interface PhonePreviewProps';
  const startIdx = phonePreviewSrc.indexOf(marker);
  const endIdx = phonePreviewSrc.indexOf(endMarker);
  assert.ok(startIdx !== -1 && endIdx > startIdx, 'PhonePreview.tsx must export calculateAlignedSliceGeometry');

  const helperTs = phonePreviewSrc.slice(startIdx, endIdx);
  const transpiled = ts.transpileModule(helperTs, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  new Function('exports', 'module', transpiled)(mod.exports, mod);
  const { calculateAlignedSliceGeometry } = mod.exports;
  assert.equal(typeof calculateAlignedSliceGeometry, 'function');

  const sampleFrame = {
    normalized: { x: 0.1, y: 0.15, width: 0.4, height: 0.5 },
    scale: 1.8,
    panOffset: { x: 0.25, y: -0.15 },
  };

  // 5a. Single-frame centered geometry
  {
    const bgW = 440;
    const bgH = 340;
    const outW = 175;
    const outH = 312;
    const outX = (bgW - outW) / 2;
    const outY = (bgH - outH) / 2;
    const bgGeo = calculateAlignedSliceGeometry({
      vW: 1920,
      vH: 1080,
      frame: sampleFrame,
      outW,
      outH,
      outX,
      outY,
      isDirectElement: true,
    });
    const sliceGeo = calculateAlignedSliceGeometry({
      vW: 1920,
      vH: 1080,
      frame: sampleFrame,
      outW,
      outH,
      outX: 0,
      outY: 0,
      isDirectElement: true,
    });
    assert.ok(Math.abs(bgGeo.fullX - outX - sliceGeo.fullX) < 1e-6);
    assert.ok(Math.abs(bgGeo.fullY - outY - sliceGeo.fullY) < 1e-6);
  }

  // 5b. Double-frame vertical (9:16, 4:5) & horizontal (16:9, 1:1) across 30/70, 50/50, 70/30 splits
  const bgW = 440;
  const bgH = 340;
  const ratios = [
    { ar: '9:16', frameW: 175, frameH: 312, horizontal: false },
    { ar: '4:5', frameW: 240, frameH: 300, horizontal: false },
    { ar: '16:9', frameW: 320, frameH: 180, horizontal: true },
    { ar: '1:1', frameW: 240, frameH: 240, horizontal: true },
  ];

  for (const cfg of ratios) {
    const frameLeft = (bgW - cfg.frameW) / 2;
    const frameTop = (bgH - cfg.frameH) / 2;
    for (const splitPct of [30, 50, 70]) {
      const frac = splitPct / 100;
      const slices = cfg.horizontal
        ? [
            { outX: frameLeft, outY: frameTop, outW: cfg.frameW * frac, outH: cfg.frameH },
            {
              outX: frameLeft + cfg.frameW * frac,
              outY: frameTop,
              outW: cfg.frameW * (1 - frac),
              outH: cfg.frameH,
            },
          ]
        : [
            { outX: frameLeft, outY: frameTop, outW: cfg.frameW, outH: cfg.frameH * frac },
            {
              outX: frameLeft,
              outY: frameTop + cfg.frameH * frac,
              outW: cfg.frameW,
              outH: cfg.frameH * (1 - frac),
            },
          ];

      for (const s of slices) {
        const bgGeo = calculateAlignedSliceGeometry({
          vW: 1920,
          vH: 1080,
          frame: sampleFrame,
          outW: s.outW,
          outH: s.outH,
          outX: s.outX,
          outY: s.outY,
          isDirectElement: true,
        });
        const sliceGeo = calculateAlignedSliceGeometry({
          vW: 1920,
          vH: 1080,
          frame: sampleFrame,
          outW: s.outW,
          outH: s.outH,
          outX: 0,
          outY: 0,
          isDirectElement: true,
        });
        // Background canvas offset minus slice origin must equal slice-local coordinates exactly
        assert.ok(
          Math.abs(bgGeo.fullX - s.outX - sliceGeo.fullX) < 1e-6,
          `${cfg.ar} split=${splitPct} X alignment mismatch`
        );
        assert.ok(
          Math.abs(bgGeo.fullY - s.outY - sliceGeo.fullY) < 1e-6,
          `${cfg.ar} split=${splitPct} Y alignment mismatch`
        );
        assert.equal(bgGeo.fullW, sliceGeo.fullW);
        assert.equal(bgGeo.fullH, sliceGeo.fullH);
      }
    }
  }

  // 5c. Verify PhonePreview computes outX/outY from slice bounding rect and re-renders on effectiveSplit
  assert.ok(
    phonePreviewSrc.includes('sliceRect.left - bgRect.left') &&
      phonePreviewSrc.includes('sliceRect.top - bgRect.top'),
    'renderZoomContextBackground must derive outX/outY from active slice bounding rect'
  );
  assert.ok(
    phonePreviewSrc.includes('[mode, ratio, effectiveSplit, aspectRatio, zoomSlice, renderReviewFrame]'),
    'PhonePreview must redraw background alignment when effectiveSplit changes while zoomSlice is active'
  );
  console.log('Test 5 (Double-frame zoom/scale background alignment across all ratios & splits): PASS');
}
