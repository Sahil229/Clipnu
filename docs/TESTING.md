# Testing & Verification

This document lists the test suites and verification commands present in the **Clipki** (formerly **Clipnu**) repository on `origin/clipki-cloudflare-staging`.

> **Note:** During the documentation presentation task, **no build or test commands were executed**. Run these commands locally before submitting code changes.

---

## 1. Chrome Extension Test Suites (`tests/`)

The repository includes 25 Node.js test files (`.test.mjs`) covering core reliability, capture/render pipelines, AI intelligence, motion composition, feature gates, and UX parity:

| Area | Test Files |
|---|---|
| **Core & Reliability** | `phase1_core_reliability.test.mjs`, `phase1_security_reliability.test.mjs`, `phase3d_qa_fixes.test.mjs`, `e2e_recording_and_render.test.mjs`, `synchronizer.test.mjs` |
| **Feature Gates & Limits** | `phase2_feature_gates.test.mjs`, `phase2_usage_limits.test.mjs`, `redesign_ux_parity.test.mjs` |
| **Product Milestones** | `m1_productivity.test.mjs`, `m2_advanced_export.test.mjs`, `m3_captions.test.mjs`, `m3_spike.test.mjs`, `m4_multiplatform.test.mjs`, `m5_audio_silence.test.mjs`, `m6_caption_styles.test.mjs`, `moment_finder.test.mjs` |
| **AI & Motion Engine** | `a1_intelligence_foundation.test.mjs`, `a2_multimodal_understanding.test.mjs`, `a3_creative_director.test.mjs`, `a4_creative_validator.test.mjs`, `g1_adaptive_intelligence.test.mjs`, `g1a_motion_foundation.test.mjs`, `g1b_composition_planner.test.mjs`, `g1c_motion_renderer.test.mjs`, `g1d_modal_integration.test.mjs` |

### Run Commands

The root `package.json` defines `build` (`tsc && vite build`), which type-checks the extension source. Individual or grouped `.test.mjs` files can be run using Node's built-in test runner:

```bash
# Run a single suite
node --test tests/phase2_usage_limits.test.mjs

# Run all extension suites
node --test tests/*.test.mjs
```

---

## 2. Backend Worker Tests (`backend/`)

The Cloudflare Worker backend includes **four** unit and integration test suites (using synthetic mock fixtures):

| Test File | Coverage |
|---|---|
| `backend/tests/worker.test.ts` | Core Worker routing, auth, quotas, device binding, and legacy Razorpay flows |
| `backend/tests/billingFoundation.test.ts` | Unified Billing V2 market routing, catalog, country eligibility, and foundation guards |
| `backend/tests/dodoPayments.test.ts` | Dodo Payments test-mode checkout adapter, verification, and signed webhook handling |
| `backend/tests/razorpayInr.test.ts` | Razorpay INR test-mode adapter, India orders/subscriptions, and signature verification |

From `backend/package.json`:

```bash
cd backend
npm run typecheck    # Runs tsc --noEmit
npm test             # Compiles tsconfig.test.json and runs node --test dist-test/tests/*.test.js
npm run build        # Type-checks and performs wrangler deploy --dry-run --outdir dist
```

---

## 3. Product Website Checks (`website/`)

From `website/package.json`:

```bash
cd website
npm run lint         # ESLint
npx tsc --noEmit     # TypeScript type-check
npm run build        # Next.js production build
```

For manual browser verification when testing UI changes:

- Verify keyboard navigation (`Tab`, `Shift+Tab`, `Enter`, `Escape`) on interactive modals and forms.
- Verify `prefers-reduced-motion: reduce` respects motion opt-outs.
- Check responsive layout across desktop and narrow mobile viewports.
