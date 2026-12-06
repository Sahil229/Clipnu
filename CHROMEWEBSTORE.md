# Chrome Web Store Listing — Clipki

> Last Updated: 2026-12-04

## Store Listing

**Extension Name** [REQUIRED]
Clipki

**Short Description** [REQUIRED]
Record and crop YouTube videos into 9:16 vertical clips with split-screen framing and custom captions.

**Detailed Description** [REQUIRED]
Turn horizontal YouTube videos into ready-to-post 9:16 vertical clips right inside your browser.

Clipki adds a lightweight studio sidebar on YouTube watch pages so creators and video editors can frame, record, caption, and export vertical shorts without downloading full videos or opening heavy desktop editing software.

Key features:
Select one crop region for full-screen 9:16 video, or two regions (such as facecam and gameplay) for a split-screen vertical layout
Drag the split divider, swap top and bottom frames, or double-click any frame to zoom and pan
Add custom notched captions in Light or Dark style and drag them anywhere on the preview
Trim start and end points before exporting
Save up to 10 clips in your local Library, re-edit them later, and export crisp 1080x1920 MP4 files directly to your Downloads folder

How to use:
1. Open any YouTube video and click the Clipki extension icon to open the Studio sidebar.
2. Click Select Frame 1 (and optionally Select Frame 2) and drag boxes over the video player.
3. Click Clip now (or press R) to record, then press R or click Stop Recording when done.
4. Adjust split, zoom, trim, and caption, then save to Library or download your MP4.

Privacy:
All video recording, cropping, rendering, and storage happen 100% locally inside your browser. Clipki does not collect personal data, run analytics, or upload your videos to any external server.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Record and crop selected regions of YouTube videos into 9:16 vertical MP4 clips locally in the browser.

**Primary Language** [REQUIRED]
English

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `public/icons/icon-128.png` |
| Extension Icons [REQUIRED] | 16×16, 48×48, 128×128 PNG | ✅ Ready | `public/icons/icon-{16,48,128}.png` |
| Screenshot 1 [REQUIRED] | 1280×800 | ⬜ Capture before upload | — |
| Screenshot 2 [RECOMMENDED] | 1280×800 | ⬜ Capture before upload | — |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Create before upload | — |

---

## Permissions Justification

| Permission | Type | Justification |
|---|---|---|
| `tabCapture` | permissions | Used as a fallback capture method to record audio and video from the active YouTube tab when direct video element capture is unavailable. |
| `offscreen` | permissions | Creates a temporary offscreen document solely to host the fallback `tabCapture` MediaRecorder stream when needed. |
| `storage` | permissions | Persists user preferences (such as onboarding dismissal state) locally in `chrome.storage.local`. |
| `activeTab` | permissions | Allows Clipki to toggle the Studio sidebar on the currently active YouTube tab when the user clicks the extension toolbar icon. |
| `downloads` | permissions | Saves the user's exported 1080×1920 MP4 clip directly to their Downloads folder when they click Download. |
| `https://www.youtube.com/*` (content script) | content_scripts | Injects the Clipki Studio sidebar and crop-region overlay only on YouTube watch pages where the user chooses to clip. |

---

## Privacy & Data Use

- **Data Collection:** None. Clipki does not collect, transmit, or sell any user data, browsing history, or video content.
- **Local Storage Only:** Onboarding preferences are stored in `chrome.storage.local`, and saved clips are stored locally in the browser's IndexedDB (`ClipkiDB`).
- **Network Requests:** None. Fonts (`Archivo.woff2`) and all rendering/encoding run 100% locally in the browser.
- **Remote Code:** None. All JavaScript, CSS, and fonts are bundled inside the extension package.
