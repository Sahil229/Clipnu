# Chrome Web Store Listing — Clipki

> Last Updated: 2026-12-28  
> Manifest Version: `0.1.1`  
> Website: https://clipki.sahiluxd.com/  
> Privacy Policy: https://clipki.sahiluxd.com/privacy  
> Support / Contact: https://clipki.sahiluxd.com/contact

---

## Store Listing

**Extension Name** [REQUIRED]
Clipki

**Short Description** [REQUIRED]
Capture moments in real time as you watch YouTube, Twitch, and Kick. Frame, add subtitles, and export short-form clips locally.

**Detailed Description** [REQUIRED]
Real-time clipping. Made for creators.

Capture live moments and video highlights as you watch YouTube (Free), Twitch (Pro), and Kick (Pro)—then frame, add subtitles, and export ready-to-post short-form clips right from Chrome without opening heavy desktop editing software.

Key features:
- **Real-time clipping as you watch:** Select one crop region for a single vertical shot, or two regions (such as speaker and slides, or cam and screen) for a split-screen layout
- **Interactive framing:** Drag the split divider, swap top and bottom frames, or double-click any frame to zoom and pan
- **Title Banner & AI Subtitles:** Add a static Title Banner in Light or Dark style, or generate local AI Subtitles with customizable styling (Pro)
- **Moment Finder (Pro):** Scan prerecorded videos, completed VODs, and Live DVR to jump straight to highlight-worthy timestamps
- **Flexible formats & local export:** Export 1080p 30 FPS 9:16 clips on Free (up to 6 exports/month, 10 saved clips), or unlock Pro for unlimited exports, 9:16 / 1:1 / 4:5 / 16:9 aspect ratios, up to 2K 60 FPS, Quick Export and Enhanced Export, clip trimming, 50-clip Library, and Batch ZIP export

How to use:
1. Open a video, stream, or VOD on YouTube (Free), Twitch (Pro), or Kick (Pro) and click the Clipki icon to open Studio.
2. Click Select Frame 1 (and optionally Select Frame 2) and drag boxes over the video player.
3. Click Clip now (or press R) to record in real time, then press R or click Stop when done.
4. Preview your layout, trim or add a Title Banner / AI Subtitles, and save to Library or export locally to your Downloads folder.

Privacy:
All video recording, cropping, rendering, and clip storage happen locally inside your browser. Clipki does not run third-party analytics inside the extension or upload your captured video or audio to developer servers.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Capture and compose selected regions of supported videos (YouTube, Twitch, and Kick) into short-form clips locally in the browser.

**Primary Language** [REQUIRED]
English

---

## Graphics & Assets Checklist

| Asset | Dimensions | Status | Source / Capture Notes |
|---|---|---|---|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `public/icons/icon-128.png` |
| Extension Icons [REQUIRED] | 16×16, 48×48, 128×128 PNG | ✅ Ready | `public/icons/icon-16.png`, `public/icons/icon-48.png`, `public/icons/icon-128.png` |
| Screenshot 1 — Studio & Crop Framing [REQUIRED] | 1280×800 PNG/JPEG | ⬜ Pending manual capture | Capture live supported video page with Clipki Studio sidebar open, Frame 1 & Frame 2 crop boxes visible, and Live Preview active. |
| Screenshot 2 — Review / Library [RECOMMENDED] | 1280×800 PNG/JPEG | ⬜ Pending manual capture | Capture Review preview with split-screen + Title Banner / AI Subtitles OR Library tab showing saved clips and Quick Export / Enhanced Export options. |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG/JPEG | ⬜ Pending manual creation | Brand tile matching Clipki v0.1.1 identity and real-time multi-platform positioning. |

---

## Permissions Justification

| Permission | Type | Justification |
|---|---|---|
| `tabCapture` | permissions | **Fallback only** (not the primary recording path). Used only if direct `<video>` element capture (`directCapture`) is unavailable on the active supported tab. |
| `offscreen` | permissions | Creates a temporary offscreen document solely to host the fallback `tabCapture` MediaRecorder stream and local AI processing when needed. |
| `storage` | permissions | Persists user preferences (`clipki_onboarded`, `clipki_settings`, presets, and session state) locally in `chrome.storage.local`. |
| `activeTab` | permissions | Allows Clipki to toggle the Studio sidebar on the currently active supported tab when the user clicks the extension toolbar icon, and supports fallback tab capture on user action. |
| `scripting` | permissions | Allows Clipki to inject the Studio interface when the user clicks the toolbar icon on a supported tab that was already open before installing or updating. |
| `downloads` | permissions | Saves the user's locally rendered short-form clip or Batch ZIP archive to their Downloads folder when they click Export / Download. |
| `https://www.youtube.com/*`, `https://www.twitch.tv/*`, `https://clips.twitch.tv/*`, `https://kick.com/*`, `https://www.kick.com/*` | content_scripts | Injects the Clipki Studio sidebar and crop-region overlay on supported video pages where the user chooses to clip. |

---

## Reviewer Notes (For Chrome Web Store Submission)

- **User-Initiated Only:** Clipki does not record automatically. The user must click the toolbar icon on a supported video page and explicitly click **Clip now** (or press `R`) to start recording.
- **100% Local Video Processing:** All video capture, cropping, composition, subtitle rendering, and MP4/WebM encoding run locally in the user's browser. No captured video or audio is transmitted to developer servers.
- **No DRM Bypass or Server Scraping:** Clipki does not bypass DRM, does not circumvent platform access controls, and does not scrape or download full source video files from YouTube, Twitch, or Kick servers.
- **Authorized Content:** Users are responsible for ensuring they own or have permission/license to process and share any content they record.

---

## Privacy & Data Use

- **No Video/Audio Uploads:** Clipki does not collect, transmit, or sell browsing history or captured video/audio to developer servers. Optional account sign-in is only required for Pro licence verification and export quota tracking.
- **Local Storage Only:** Extension preferences (`clipki_onboarded`, `clipki_settings`) are stored in `chrome.storage.local`. Saved clips (up to 10 clips on Free, or 50 on Pro, including video blobs, thumbnails, and metadata) are stored locally in the browser's IndexedDB (`ClipkiDB`) under the active site origin; saving pauses when the limit is reached until the user deletes a clip or upgrades.
- **Remote Code:** None. All JavaScript, CSS, and fonts (`Archivo.woff2`) are bundled inside the extension package.

---

## Legal & Policy Items Requiring Human Review (Pre-Submission)

1. **Platform Terms of Service & Copyright Review:** Clipki supports `youtube.com`, `twitch.tv`, and `kick.com` to record playback locally. Legal/policy review is recommended regarding third-party platform Terms of Service and Chrome Web Store Intellectual Property / Platform Policy expectations.
2. **Website Terms of Use (`website/src/app/terms/page.tsx`):** Formal legal review is recommended before commercial scale.
