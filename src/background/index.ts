// Background service worker for Clipnu
import { ExtensionMessage, CaptureDiagnostics } from '../shared/types';

const OFFSCREEN_PATH = 'src/offscreen/index.html';

// Helper to check whether the offscreen document is already running
async function hasOffscreenDocument(): Promise<boolean> {
  if ('getContexts' in chrome.runtime) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    return contexts.length > 0;
  }
  return false;
}

// Helper to ensure the offscreen document exists
async function ensureOffscreenDocument(): Promise<void> {
  const exists = await hasOffscreenDocument();
  if (exists) {
    return;
  }

  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: [
        chrome.offscreen.Reason.USER_MEDIA,
        chrome.offscreen.Reason.AUDIO_PLAYBACK,
      ],
      justification: 'Capture and process active YouTube tab video and audio stream for Clipnu recording and composition',
    });
  } catch (err: any) {
    if (!err?.message?.includes('Only a single offscreen document may be created')) {
      console.warn('Clipnu Background: Error creating offscreen document:', err);
    }
  }
}

// Helper to close the offscreen document
async function closeOffscreenDocument(): Promise<void> {
  const exists = await hasOffscreenDocument();
  if (!exists) return;

  try {
    await chrome.offscreen.closeDocument();
  } catch (err) {
    console.warn('Clipnu Background: Error closing offscreen document:', err);
  }
}

// Helper to obtain tab media stream ID via chrome.tabCapture callback API
function getTabMediaStreamId(targetTabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId }, (streamId) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (!streamId) {
        reject(new Error('Failed to acquire streamId from chrome.tabCapture'));
      } else {
        resolve(streamId);
      }
    });
  });
}

// Keep offscreen document lazy — only spin up when user opens Clipnu on YouTube or fallback capture is needed.

// 1. Toolbar icon click listener: toggles overlay on YouTube
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !tab.url) return;

  if (tab.url.startsWith('https://www.youtube.com/')) {
    // Ensure offscreen document is ready in memory
    ensureOffscreenDocument().catch(() => {});

    const message: ExtensionMessage = {
      type: 'TOGGLE_OVERLAY',
    };

    try {
      await chrome.tabs.sendMessage(tab.id, message);
    } catch (error) {
      console.warn('Clipnu: Could not communicate with YouTube tab:', error);
    }
  }
});

let activeCaptureTabId: number | null = null;

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeCaptureTabId === tabId) {
    activeCaptureTabId = null;
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }).catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (activeCaptureTabId === tabId && changeInfo.status === 'loading') {
    activeCaptureTabId = null;
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }).catch(() => {});
  }
});

// 2. Message router for Tab Capture & MediaRecorder Recording
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  if (message.type === 'PREPARE_TAB_CAPTURE') {
    const tabId = sender.tab?.id;
    if (!tabId) {
      sendResponse({ status: 'error', errorMessage: 'Target tab ID not found' });
      return true;
    }

    (async () => {
      try {
        await ensureOffscreenDocument();

        // If tab is already actively streaming, reuse existing stream without calling getMediaStreamId again
        if (activeCaptureTabId === tabId) {
          sendResponse({ status: 'ready' });
          return;
        }

        const streamId = await getTabMediaStreamId(tabId);
        activeCaptureTabId = tabId;
        const diagnostics = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_PREPARE_CAPTURE',
          payload: { streamId },
        });
        sendResponse(diagnostics);
      } catch (err: any) {
        if (err?.message?.includes('active stream')) {
          activeCaptureTabId = tabId;
          sendResponse({ status: 'ready' });
        } else {
          console.warn('Clipnu Background: Error in PREPARE_TAB_CAPTURE:', err);
          sendResponse({ status: 'error', errorMessage: err?.message });
        }
      }
    })();

    return true;
  }

  if (message.type === 'OFFSCREEN_RELEASE_CAPTURE') {
    activeCaptureTabId = null;
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }).catch(() => {});
    sendResponse({ status: 'released' });
    return true;
  }

  if ((message as any).type === 'PREWARM_OFFSCREEN') {
    ensureOffscreenDocument()
      .then(() => sendResponse({ status: 'ready' }))
      .catch((err) => sendResponse({ status: 'error', message: err?.message }));
    return true;
  }

  if (message.type === 'START_TAB_CAPTURE' || (message.type as any) === 'START_RECORDING') {
    const tabId = sender.tab?.id;
    if (!tabId) {
      sendResponse({
        status: 'error',
        hasVideoTrack: false,
        hasAudioTrack: false,
        width: 0,
        height: 0,
        frameRate: 0,
        errorMessage: 'Target tab ID not found',
      } as CaptureDiagnostics);
      return true;
    }

    (async () => {
      try {
        await ensureOffscreenDocument();

        let streamId: string | null = null;
        // Only request a new streamId if this tab is not already actively streaming
        if (activeCaptureTabId !== tabId) {
          try {
            streamId = await getTabMediaStreamId(tabId);
            activeCaptureTabId = tabId;
          } catch (streamErr: any) {
            if (streamErr?.message?.includes('active stream')) {
              activeCaptureTabId = tabId;
              streamId = null;
            } else {
              throw streamErr;
            }
          }
        }

        // Instruct offscreen document to begin recording (instantaneous if stream already pre-warmed)
        let diagnostics: CaptureDiagnostics = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_START_CAPTURE',
          payload: { streamId },
        });

        // If the offscreen document reported missing stream (e.g. stream lost across reload), retry clean capture once
        if (diagnostics.status === 'error' && !streamId) {
          try {
            activeCaptureTabId = null;
            streamId = await getTabMediaStreamId(tabId);
            activeCaptureTabId = tabId;
            diagnostics = await chrome.runtime.sendMessage({
              type: 'OFFSCREEN_START_CAPTURE',
              payload: { streamId },
            });
          } catch (retryErr: any) {
            console.warn('Clipnu Background: Retry stream acquisition warning:', retryErr);
          }
        }

        if (diagnostics.status === 'error') {
          activeCaptureTabId = null;
        }

        sendResponse(diagnostics);
      } catch (err: any) {
        activeCaptureTabId = null;
        console.error('Clipnu Background: Failed to start tab capture & recording:', err);
        sendResponse({
          status: 'error',
          hasVideoTrack: false,
          hasAudioTrack: false,
          width: 0,
          height: 0,
          frameRate: 0,
          errorMessage: err?.message || 'Failed to start tab recording',
        } as CaptureDiagnostics);
      }
    })();

    return true; // Keep message channel open for async response
  }

  if (message.type === 'STOP_TAB_CAPTURE' || (message.type as any) === 'STOP_RECORDING') {
    (async () => {
      try {
        const diagnostics: CaptureDiagnostics = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_STOP_CAPTURE',
        });
        activeCaptureTabId = null;
        sendResponse(diagnostics);
      } catch (err: any) {
        console.warn('Clipnu Background: Error stopping recording:', err);
        sendResponse({
          status: 'stopped',
          hasVideoTrack: false,
          hasAudioTrack: false,
          width: 0,
          height: 0,
          frameRate: 0,
          errorMessage: err?.message,
        } as CaptureDiagnostics);
      }
    })();

    return true;
  }

  if (message.type === 'OFFSCREEN_GET_RECORDING_BLOB') {
    (async () => {
      try {
        const info = await chrome.runtime.sendMessage(message);
        sendResponse(info);
      } catch (err: any) {
        sendResponse({ hasBlob: false, blobSize: 0, mimeType: '', blobUrl: '' });
      }
    })();
    return true;
  }

  // STEP 04: Forward Vertical Composition Rendering requests to Offscreen Document
  if (message.type === 'START_RENDER_COMPOSITION') {
    (async () => {
      try {
        await ensureOffscreenDocument();
        const result = await chrome.runtime.sendMessage(message);
        sendResponse(result);
      } catch (err: any) {
        console.error('Clipnu Background: Render composition error:', err);
        sendResponse({
          status: 'error',
          progress: 0,
          width: 1080,
          height: 1920,
          duration: 0,
          blobSize: 0,
          mimeType: '',
          playbackVerified: false,
          errorMessage: err?.message || 'Failed to execute vertical composition rendering',
        });
      }
    })();
    return true;
  }

  if (message.type === 'CANCEL_RENDER_COMPOSITION') {
    (async () => {
      try {
        const result = await chrome.runtime.sendMessage(message);
        sendResponse(result);
      } catch (err: any) {
        sendResponse({ status: 'cancelled' });
      }
    })();
    return true;
  }

  if (message.type === 'DOWNLOAD_CLIP') {
    const { url, filename } = (message as any).payload || {};
    if (url) {
      chrome.downloads.download(
        {
          url,
          filename: filename || 'clipnu-video.mp4',
          saveAs: false, // Auto-save directly to Downloads folder without dialog
        },
        (downloadId) => {
          sendResponse({ success: !!downloadId, downloadId });
        }
      );
      return true;
    }
    sendResponse({ success: false, error: 'No URL provided' });
    return true;
  }

  if (message.type === 'RENDER_PROGRESS_UPDATE') {
    // Broadcast progress update from offscreen document to all active YouTube tabs
    chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
      for (const tab of tabs) {
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, message).catch(() => {});
        }
      }
    });
    return false;
  }

  return true;
});

// Close offscreen document when target tabs close to prevent leaks
chrome.tabs.onRemoved.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
  if (tabs.length === 0) {
    await closeOffscreenDocument();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  console.log('Clipnu extension installed');
});

export {};
