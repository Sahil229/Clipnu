# Clipki Website — Accessibility Report

**Date:** December 9, 2026  
**Target Standard:** WCAG 2.2 Level AA

---

## 1. Accessibility Improvements Implemented

- **Skip Navigation:** Added a keyboard-accessible `"Skip to main content"` link in `website/src/app/layout.tsx` targeting `#main-content` across all pages.
- **Semantic Landmarks & Headings:** Every page uses `<header>`, `<nav aria-label="...">`, `<main id="main-content">`, `<section>`, `<article>`, and `<footer>` with a single `<h1>` and sequential `<h2>`/`<h3>` hierarchy.
- **Keyboard & Focus Management:**
  - Global `:focus-visible` 2px `#B6FF00` lime outline with 3px offset (`globals.css`).
  - `InstallClipkiButton` modal implements `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `aria-describedby`, `Escape` key dismissal, backdrop click dismissal, and focus restoration to the trigger button.
- **Touch Targets:** Navbar links, footer links, and buttons use `min-h-[44px]` or `h-10`/`h-12`/`h-14` sizing.
- **Form Accessibility (`FeedbackForm`):**
  - Explicit `<label htmlFor="...">` for every visible field (`Name`, `Email`, `Feedback category`, `Message`).
  - `aria-invalid` and `aria-describedby` linked to `role="alert"` inline error messages.
  - `aria-live="polite"` (`role="status"`) for submission success and `aria-live="assertive"` (`role="alert"`) for submission errors.
  - Hidden `_gotcha` honeypot marked `aria-hidden="true"` and `tabIndex={-1}`.
- **Reduced Motion:** `prefers-reduced-motion: reduce` disables CSS animations in `globals.css` and `useReducedMotion()` disables GSAP/Motion animations in `HeroSection`, `HowItWorksSection`, `HeroCaptureAnimation`, `WhyClipkiSection`, `Navbar`, and `ProductVideo`.
- **Video & Media:** `ProductVideo` is a silent UI walkthrough (`muted` by default) with an accessible mute/unmute toggle (`aria-label`).

---

## 2. Manual Testing Still Required

Automated build/lint checks do not replace live assistive-technology verification. Before or right after launch, test:
1. Full keyboard-only Tab / Shift+Tab / Enter / Escape walkthrough across all 6 pages and the Install modal.
2. Screen reader announcement check (NVDA on Windows or VoiceOver on macOS) for the Feedback form validation, loading, success, and error states.
3. Browser zoom at 200% and 320px mobile viewport reflow check.
4. Automated Lighthouse / axe DevTools audit against the live Vercel URL.
