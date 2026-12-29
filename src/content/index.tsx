// Runtime process polyfill for browser extension content script
if (typeof (globalThis as any).process === 'undefined') {
  (globalThis as any).process = { env: { NODE_ENV: 'production' } };
}

import React from 'react';
import ReactDOM from 'react-dom/client';
import OverlayApp from '../overlay/OverlayApp';
import overlayStyles from '../overlay/Overlay.css?inline';
import { ExtensionMessage } from '../shared/types';
import { platformAdapter } from './platformAdapter';
import { ensureArchivoFontLoaded } from '../shared/archivoFont';

const HOST_ID = 'clipnu-overlay-host';

let toggleOverlayFn: (() => void) | null = null;
let setFullscreenStateFn: ((isFullscreen: boolean) => void) | null = null;
let pendingToggle = false;

function injectGoogleFonts(): void {
  const fontId = 'clipnu-archivo-font';
  if (!document.getElementById(fontId)) {
    const link = document.createElement('link');
    link.id = fontId;
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
  }
}

function mountClipnuOverlay(replaceStale = false): void {
  const existingHost = document.getElementById(HOST_ID);
  if (existingHost) {
    if (!replaceStale) {
      return;
    }
    existingHost.remove();
  }

  ensureArchivoFontLoaded().catch(() => {});

  const hostElement = document.createElement('div');
  hostElement.id = HOST_ID;
  hostElement.style.position = 'fixed';
  hostElement.style.top = '0';
  hostElement.style.left = '0';
  hostElement.style.width = '100vw';
  hostElement.style.height = '100vh';
  hostElement.style.zIndex = '2147483647';
  hostElement.style.pointerEvents = 'none';

  const shadowRoot = hostElement.attachShadow({ mode: 'open' });

  // Inject CSS directly into Shadow DOM for complete style isolation
  const styleElement = document.createElement('style');
  styleElement.textContent = overlayStyles;
  shadowRoot.appendChild(styleElement);

  // App mount target within Shadow DOM
  const appContainer = document.createElement('div');
  appContainer.id = 'clipnu-shadow-root';
  appContainer.style.width = '100%';
  appContainer.style.height = '100%';
  appContainer.style.pointerEvents = 'none';

  // Completely isolate pointer and mouse events within Clipnu so they never bubble to YouTube's player
  appContainer.addEventListener('pointerdown', (e) => e.stopPropagation());
  appContainer.addEventListener('mousedown', (e) => e.stopPropagation());
  appContainer.addEventListener('click', (e) => e.stopPropagation());

  shadowRoot.appendChild(appContainer);

  document.body.appendChild(hostElement);

  const root = ReactDOM.createRoot(appContainer);
  root.render(
    <React.StrictMode>
      <OverlayApp
        onRegisterToggle={(fn) => {
          toggleOverlayFn = fn;
          if (pendingToggle) {
            pendingToggle = false;
            fn();
          }
        }}
        onRegisterFullscreen={(fn) => {
          setFullscreenStateFn = fn;
        }}
        onModalChange={(isModalOpen) => {
          hostElement.style.pointerEvents = isModalOpen ? 'auto' : 'none';
        }}
      />
    </React.StrictMode>
  );

  // Start unified multi-platform detector (YouTube via detector.ts, plus Twitch & Kick)
  platformAdapter.init();
}

// Initialize when DOM is ready
function ensureInitialized(replaceStale = false): void {
  if (document.body) {
    mountClipnuOverlay(replaceStale);
  } else {
    document.addEventListener('DOMContentLoaded', () => mountClipnuOverlay(replaceStale), { once: true });
  }
}

// Only initialize Clipnu in the main/top-level window (never in sandboxed subframes/iframes)
if (
  (typeof window === 'undefined' || window.top === window.self) &&
  !(globalThis as any).__CLIPNU_CONTENT_INITIALIZED__
) {
  (globalThis as any).__CLIPNU_CONTENT_INITIALIZED__ = true;
  ensureInitialized(true);

  // Handle YouTube SPA navigation without duplicating instances
  window.addEventListener('yt-navigate-finish', () => {
    if (!document.getElementById(HOST_ID)) {
      mountClipnuOverlay();
    }
  });

  // Native HTML5 fullscreen monitoring
  document.addEventListener('fullscreenchange', () => {
    const isFullscreen = !!document.fullscreenElement;
    if (setFullscreenStateFn) {
      setFullscreenStateFn(isFullscreen);
    }
  });

  // Listen for messages from background script (e.g. toolbar icon click)
  chrome.runtime.onMessage.addListener(
    (message: ExtensionMessage, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id || !message || typeof message.type !== 'string') {
        return false;
      }
      if (message.type === 'TOGGLE_OVERLAY') {
        if (toggleOverlayFn) {
          pendingToggle = false;
          toggleOverlayFn();
          sendResponse({ success: true });
        } else {
          pendingToggle = true;
          ensureInitialized();
          sendResponse({ success: true, deferred: true });
        }
        return false;
      }
      return false;
    }
  );
}
