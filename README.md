<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="Assets/Logo%20svg/wordmark_white.svg">
  <source media="(prefers-color-scheme: light)" srcset="Assets/Logo%20svg/wordmark_black.svg">
  <img alt="Clipki logo" src="Assets/Logo%20svg/wordmark_black.svg" width="220">
</picture>

<h3>Real-time clipping. Made for creators.</h3>

<p>
  <strong>Clipki</strong>, formerly known as <strong>Clipnu</strong>, is a local-first video clipping Chrome extension that helps creators capture, compose and export short-form videos.
</p>

<p>
  <a href="https://chromewebstore.google.com/detail/affpapeicncdlkdefgfpkhleibepnkje?utm_source=item-share-cb">
    <img alt="Chrome Web Store v0.1.1" src="https://img.shields.io/badge/Chrome%20Web%20Store-v0.1.1-B6FF00?style=flat-square&logo=googlechrome&logoColor=0D0F0C&labelColor=131519">
  </a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-FFFFFF?style=flat-square&labelColor=131519">
  <img alt="Local Media Processing" src="https://img.shields.io/badge/Media%20Processing-Local-B6FF00?style=flat-square&labelColor=131519">
  <a href="https://clipki.sahiluxd.com/">
    <img alt="Website" src="https://img.shields.io/badge/Website-clipki.sahiluxd.com-FFFFFF?style=flat-square&labelColor=131519">
  </a>
  <a href="LICENSE">
    <img alt="License: Proprietary" src="https://img.shields.io/badge/License-Proprietary-A1A7B3?style=flat-square&labelColor=131519">
  </a>
</p>

<p>
  <sub>
    <strong>Repository identity note:</strong> This repository retains its original name, <code>Clipnu</code>, for link and history continuity. The current product name is <strong>Clipki</strong>.
  </sub>
</p>

<p>
  <a href="#product-showcase">Showcase</a> ·
  <a href="#key-features">Features</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#developer-setup">Developer Setup</a> ·
  <a href="#documentation">Documentation</a>
</p>

</div>

---

## Product Showcase

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshot-1-framing.png" alt="Clipki Studio sidebar over a YouTube player with Frame 1 and Frame 2 crop boxes active" width="100%">
      <p align="center"><sub><strong>1. Draw frames &amp; capture</strong> — Box a streamer cam and gameplay directly on the video player, then press <code>R</code> or click <strong>Clip now</strong>.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshot-2-preview-library.png" alt="Clipki 9:16 split-screen preview panel alongside the local clip Library" width="100%">
      <p align="center"><sub><strong>2. Compose &amp; review</strong> — Adjust the split divider, double-click any frame to zoom and pan, add titles or captions, and manage saved clips locally.</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="docs/assets/screenshot-3-settings-privacy.png" alt="Clipki Settings panel showing Quick Record Key, default split layout, local library limit, and local-first privacy highlights" width="72%">
      <p align="center"><sub><strong>3. Local-first settings</strong> — Configure export defaults, keyboard shortcuts, and local browser storage with zero video uploads.</sub></p>
    </td>
  </tr>
</table>

> **Note:** The screenshots above are unmodified existing product captures. Some in-image UI labels (such as the `v1.0` badge, `"Caption bubble"`, and `"website link coming soon."`) reflect an earlier visual version prior to v0.1.1 and the live website launch.

---

## What is Clipki?

Clipki is a **Manifest V3 Chrome extension** that turns live streams, VODs, and videos into ready-to-post short-form clips directly in the browser—without uploading source video to developer servers or opening desktop editing software.

While watching a supported video platform, you select one crop region for a full vertical frame or two regions (for example, speaker + slides or facecam + gameplay) for a split-screen layout. Clipki records, crops, composites, and exports the clip **locally on your device**.

This monorepo contains three components:

- **Chrome Extension (`src/`):** Real-time capture, framing overlay, split-screen compositor, local AI transcription/subtitles, and browser-side MP4/WebM export.
- **Product Website (`website/`):** Next.js 16 App Router site for product presentation, help docs, feedback, account sign-in, and checkout.
- **API Backend (`backend/`):** Cloudflare Worker + D1 SQLite database handling authentication verification, anonymous & signed-in export quotas, entitlements, device binding, and Unified Billing V2 foundation (Dodo Payments for international markets and Razorpay INR for India). Paid checkout is currently disabled in production pending provider launch approval.

---

## Key Features

### Supported Platforms

- **YouTube** (`youtube.com`) — Available on **Free** and **Pro**.
- **Twitch** (`twitch.tv`, `clips.twitch.tv`) — **Pro**.
- **Kick** (`kick.com`) — **Pro**.

### Free vs. Pro Feature Availability

The table below reflects the documented product limits and capabilities in `CHROMEWEBSTORE.md`, `backend/src/quotas.ts`, and `backend/src/entitlements.ts`. Visit the [official Clipki website](https://clipki.sahiluxd.com/pricing) for current pricing and plan availability.

| Capability | Free | Pro |
|---|---|---|
| **Supported platforms** | YouTube | YouTube, Twitch, Kick |
| **Monthly exports** | 6 exports / month (UTC period) | Unlimited |
| **Local saved clips (Library)** | Up to 10 clips | Up to 50 clips |
| **Framing & composition** | Single frame or dual-frame split-screen, drag divider, swap frames, double-click zoom & pan | Same |
| **Aspect ratios** | `9:16` | `9:16`, `1:1`, `4:5`, `16:9` |
| **Export quality** | 1080p, 30 FPS | Up to 2K QHD, 60 FPS (Quick & Enhanced Export) |
| **Title Banner** | Static Light / Dark banner | Static Light / Dark banner |
| **Local AI Subtitles** | — | Included (on-device transcription & customizable styling) |
| **Moment Finder** | — | Included (highlight timestamp scanning on VODs, videos & Live DVR) |
| **Trimming & Batch ZIP export** | — | Included |
| **Device binding** | Anonymous local installation token | Bound Pro device (releasable via account page after recent sign-in) |

> **Note:** Subscription billing options (Monthly and Yearly) and paid checkout are currently **disabled in production** pending payment provider launch approval (`DODO_ENABLED = "false"`, `test_mode`). Visit [clipki.sahiluxd.com/pricing](https://clipki.sahiluxd.com/pricing) for current plan availability.

---

## Quick Start

Use Clipki in five steps:

1. **Install the extension** from the [Chrome Web Store](https://chromewebstore.google.com/detail/affpapeicncdlkdefgfpkhleibepnkje?utm_source=item-share-cb) (or load an unpacked local build during development; see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)).
2. **Open a supported video platform** (YouTube on Free; Twitch or Kick on Pro) and click the **Clipki** icon in the Chrome toolbar to open the Studio sidebar.
3. **Select your frames** by clicking **Select Frame 1** (and optionally **Select Frame 2**) and dragging crop boxes over the video player.
4. **Start recording** by clicking **Clip now** or pressing **`R`**. Press **`R`** again or click **Stop** to finish.
5. **Compose and export** in Clip Preview: drag the split divider, double-click a frame to zoom and pan, add a Title Banner or AI Subtitles (Pro), then save to the local Library or export directly to your Downloads folder.

### Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `R` | Start or stop recording (when Quick Record Key is enabled) |
| `Esc` | Cancel active frame selection or close open modal |
| `Double-click` frame | Zoom and pan inside the selected crop frame |

---

## Architecture

Clipki separates **100% local media processing** inside Chrome from the **lightweight account, quota, and billing services** in the cloud.

```mermaid
flowchart LR
  subgraph Local["Local Browser (Chrome — No Video Uploads)"]
    Platform["Video Page<br/>(YouTube / Twitch / Kick)"]
    UI["Studio Overlay & Framing UI<br/>(src/content/, src/overlay/)"]
    Capture["Capture Pipeline<br/>(directCapture + tabCapture/offscreen fallback)"]
    AI["On-Device AI & Rendering<br/>(Transformers.js, WebCodecs / mp4-muxer)"]
    Store["Local Storage<br/>(IndexedDB ClipkiDB + chrome.storage.local)"]
    Downloads["Local Downloads<br/>(MP4 / WebM / Batch ZIP)"]

    Platform --> Capture
    UI <--> Capture
    Capture --> AI
    AI --> Store
    AI --> Downloads
  end

  subgraph Web["Web & Identity"]
    Site["Product Website<br/>(Next.js 16 — website/)"]
    Firebase["Firebase Authentication<br/>(Google / Email ID Tokens)"]
    Payments["Billing V2 Providers<br/>(Dodo Payments · Razorpay INR)<br/>(checkout disabled in prod)"]
  end

  subgraph Cloud["Cloudflare Backend"]
    Worker["Cloudflare Worker API<br/>(backend/src/, billing/)"]
    D1["Cloudflare D1 (SQLite)<br/>(migrations 0001–0008)"]
    Worker <--> D1
  end

  UI -- "Auth bridge & checkout links" --> Site
  UI -- "Anonymous / session bearer token<br/>(quotas & entitlement checks only)" --> Worker
  Site -- "Sign-in ID tokens" --> Firebase
  Site -- "Entitlement, device & billing APIs" --> Worker
  Site <--> Payments
  Payments -- "Signed webhooks" --> Worker
  Worker -- "Verify ID tokens (JWKS)" --> Firebase
```

For full component responsibilities, API endpoints, and D1 schema evolution, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Repository Structure

| Directory / File | Purpose |
|---|---|
| [`src/`](src/) | Chrome MV3 extension source code (`ai/`, `background/`, `content/`, `offscreen/`, `overlay/`, `shared/`). |
| [`public/`](public/) | Extension icon assets (`16×16`, `48×48`, `128×128`). |
| [`website/`](website/) | Next.js 16 App Router product website, help pages, sign-in, account portal, and checkout. |
| [`backend/`](backend/) | Cloudflare Worker API (`src/`, `src/billing/`) and D1 SQLite migrations (`migrations/0001`–`0008`). |
| [`tests/`](tests/) | Automated Node.js test suites (`.test.mjs`) for extension logic, AI, motion, quotas, and UI parity. |
| [`Assets/`](Assets/) | Brand logo assets (`Logo svg/`, `Logo png/`). |
| [`docs/`](docs/) | Architecture, development, testing guides, and curated README screenshot assets (`docs/assets/`). |
| [`manifest.json`](manifest.json) | Chrome Extension Manifest V3 configuration (currently `v0.1.1`). |
| [`CHROMEWEBSTORE.md`](CHROMEWEBSTORE.md) | Chrome Web Store listing copy, permissions justification, and reviewer notes. |

> **Internal naming note:** Existing source code and test files retain internal `clipnu-*` CSS classes and identifiers to avoid breaking runtime selectors or tests. These are intentionally left unchanged.

---

## Developer Setup

Each package has its own dependencies and scripts:

```bash
# 1. Chrome Extension (repository root)
npm install
npm run build        # Type-checks with tsc and builds the extension into dist/

# 2. Website (website/)
cd website
npm install
npm run dev          # Starts Next.js dev server at http://localhost:3000

# 3. Backend API (backend/)
cd backend
npm install
npm run db:migrate:local
npm run dev          # Starts local Cloudflare Worker via wrangler dev
```

For required tooling, environment variable placeholders (production, staging, and local), and full setup steps, see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). For verification commands, see [docs/TESTING.md](docs/TESTING.md).

---

## Privacy

Clipki follows a **local-first media processing** model with clear boundaries between local browser work and external services:

- **Local video/audio capture and media processing:** Recording, cropping, composition, subtitle generation, and MP4/WebM encoding run locally inside your browser. Captured video and audio are never uploaded to developer servers. Preferences live in `chrome.storage.local`, and saved clips (video blobs, thumbnails, and metadata) live locally in IndexedDB (`ClipkiDB`) under the active site origin up to your plan limit (10 clips on Free, 50 on Pro). All extension JavaScript, CSS, and fonts (`Archivo.woff2`) are bundled locally with no remote executable code.
- **Cloud-based authentication, entitlements, and quota tracking:** An anonymous installation token (`ckanon_`) tracks Free monthly export counts via the Cloudflare Worker backend. Optional account sign-in (via Firebase Authentication) is used for Pro entitlement verification, device binding, and export quota checks. These checks may require backend connectivity.
- **Payment processing:** Unified Billing V2 is designed around **Razorpay INR** (India market) and **Dodo Payments** (international markets). Paid checkout is currently **disabled in production** pending provider launch approval. Payment records and signed webhook events are processed by the backend solely to maintain entitlement status.
- **Website analytics:** The Chrome extension does **not** run third-party analytics. The separate marketing website (`website/`) configures web analytics (Google Tag Manager) where applicable.

For full extension permission justifications, see [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md). For the published privacy policy, visit [clipki.sahiluxd.com/privacy](https://clipki.sahiluxd.com/privacy).

---

## Documentation

| Document | Description |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture, component responsibilities, data flows, and environment boundaries. |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Local setup guide and environment variable reference for extension, website, and backend. |
| [docs/TESTING.md](docs/TESTING.md) | Available test suites and verification commands across all three packages. |
| [backend/README.md](backend/README.md) | Cloudflare Worker API route reference, D1 migrations, auth, and entitlement concepts. |
| [website/README.md](website/README.md) | Next.js product website stack, routes, CSP/headers, and hosting configuration. |
| [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md) | Chrome Web Store listing copy, permissions justification, and reviewer notes. |
| [CHANGELOG.md](CHANGELOG.md) | Chronological release and notable repository changes. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contribution expectations, code quality guidelines, and PR checklist. |
| [SECURITY.md](SECURITY.md) | Responsible security vulnerability reporting and disclosure guidance. |

---

## License and Contact

**Proprietary — All Rights Reserved.** See [LICENSE](LICENSE) for full terms. No license or permission is granted to copy, modify, redistribute, or create derivative works without prior written authorization from the rights holder.

- **Website:** [https://clipki.sahiluxd.com](https://clipki.sahiluxd.com)
- **Contact / Feedback:** [https://clipki.sahiluxd.com/contact](https://clipki.sahiluxd.com/contact)
- **Support Email:** `sahilbhatia2209@gmail.com`
