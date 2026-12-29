import React, { useState, useEffect, useRef } from 'react';
import { extractAudioPcm16k } from './audioExtractor';

interface SpikeChunk {
  text: string;
  timestamp: [number, number | null];
}

interface DownloadedAsset {
  file: string;
  loadedBytes: number;
  totalBytes: number;
}

interface SpikeResultState {
  ok: boolean;
  backendUsed?: 'webgpu' | 'wasm';
  isWarmStart?: boolean;
  fallbackNote?: string;
  modelLoadMs?: number;
  inferenceMs?: number;
  totalMs?: number;
  throughputMBps?: number;
  peakMemoryBytes?: number | null;
  downloadedAssets?: DownloadedAsset[];
  text?: string;
  chunks?: SpikeChunk[];
  error?: string;
  cancelled?: boolean;
  audioDurationSec?: number;
}

export const M3SpikeDevTester: React.FC = () => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preferredDevice, setPreferredDevice] = useState<'auto' | 'webgpu' | 'wasm'>('auto');
  const [isRunning, setIsRunning] = useState(false);
  const [progressText, setProgressText] = useState<string>('');
  const [ortDebugUrl, setOrtDebugUrl] = useState<string>('');
  const [overallPct, setOverallPct] = useState<number>(0);
  const [fileProgress, setFileProgress] = useState<Record<string, string>>({});
  const [result, setResult] = useState<SpikeResultState | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const listener = (message: any) => {
      if (message?.type === 'AI_SPIKE_PROGRESS' && message.payload) {
        const p = message.payload;
        if (p.mjsUrl) {
          setOrtDebugUrl(`ORT: ${p.mjsUrl}`);
        }
        if (typeof p.overallBytesPercent === 'number') {
          setOverallPct(p.overallBytesPercent);
        }
        const phaseLabel =
          p.phase === 'initializing_runtime'
            ? 'Initialising runtime'
            : p.phase === 'downloading'
            ? 'Downloading model'
            : p.phase === 'loading_model'
            ? 'Loading model'
            : p.phase === 'transcribing'
            ? 'Transcribing audio'
            : 'Processing';
        const speedStr = p.throughputMBps ? ` · ${p.throughputMBps} MB/s` : '';
        const bytesStr = p.totalBytes
          ? ` (${(p.loadedBytes / (1024 * 1024)).toFixed(1)} / ${(p.totalBytes / (1024 * 1024)).toFixed(1)} MB)`
          : '';
        setProgressText(`${phaseLabel}${bytesStr}${speedStr}`);

        if (p.file) {
          const pct = typeof p.progress === 'number' ? `${p.progress}%` : p.status || 'loading';
          setFileProgress((prev) => ({ ...prev, [String(p.file)]: `${p.status || 'loading'} ${pct}`.trim() }));
        }
      }
    };
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(listener);
      return () => chrome.runtime.onMessage.removeListener(listener);
    }
  }, []);

  const handleRunSpike = async () => {
    if (!selectedFile || isRunning) return;
    setIsRunning(true);
    setResult(null);
    setOrtDebugUrl('');
    setOverallPct(0);
    setFileProgress({});
    setProgressText('Decoding audio to 16 kHz mono PCM...');

    let pcmRef: Float32Array | null = null;
    try {
      const { pcm, durationSeconds } = await extractAudioPcm16k(selectedFile);
      pcmRef = pcm;
      if (!pcmRef || pcmRef.length === 0) {
        setResult({ ok: false, error: 'Selected file contains no decodable audio track.' });
        setIsRunning(false);
        return;
      }

      setProgressText(`Audio ready (${durationSeconds.toFixed(1)}s). Running Whisper (${preferredDevice})...`);
      const pcmArray = Array.from(pcmRef);
      pcmRef = null; // Release Float32Array reference promptly

      const response: any = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          {
            type: 'AI_SPIKE_TRANSCRIBE',
            payload: { pcm: pcmArray, preferredDevice },
          },
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message });
            } else {
              resolve(resp || { ok: false, error: 'No response from offscreen AI worker' });
            }
          }
        );
      });

      setResult({ ...response, audioDurationSec: durationSeconds });
    } catch (err: any) {
      setResult({ ok: false, error: err?.message || 'Failed to decode or transcribe file' });
    } finally {
      pcmRef = null;
      setIsRunning(false);
      setProgressText('');
    }
  };

  const handleCancel = () => {
    if (!isRunning) return;
    chrome.runtime.sendMessage({ type: 'AI_SPIKE_CANCEL' }, () => {});
    setProgressText('Cancelling...');
  };

  const totalDownloadBytes = (result?.downloadedAssets || []).reduce(
    (sum, item) => sum + (item.totalBytes || item.loadedBytes || 0),
    0
  );

  return (
    <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div className="clipnu-settings-label-col">
        <span className="clipnu-settings-label">M3-Spike Local Whisper Test</span>
        <span className="clipnu-settings-sub">
          Select a local MP4/WebM/audio file (memory-only, zero uploads)
        </span>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".mp4,.webm,.mp3,.wav,.m4a,.ogg,video/mp4,video/webm,audio/*"
        disabled={isRunning}
        onChange={(e) => {
          const f = e.target.files?.[0] || null;
          setSelectedFile(f);
          setResult(null);
        }}
        style={{ fontSize: '11px' }}
      />

      <div className="clipnu-m3-segmented">
        {(['auto', 'webgpu', 'wasm'] as const).map((dev) => (
          <button
            key={dev}
            type="button"
            disabled={isRunning}
            className={`clipnu-m3-segment-btn ${preferredDevice === dev ? 'selected' : ''}`}
            onClick={() => setPreferredDevice(dev)}
          >
            {dev === 'auto' ? 'Auto' : dev === 'webgpu' ? 'WebGPU' : 'WASM'}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: '6px' }}>
        <button
          type="button"
          className="clipnu-m1-small-btn primary"
          disabled={!selectedFile || isRunning}
          onClick={handleRunSpike}
        >
          {isRunning ? 'Transcribing...' : 'Run M3-Spike'}
        </button>
        {isRunning && (
          <button type="button" className="clipnu-m1-small-btn danger" onClick={handleCancel}>
            Cancel
          </button>
        )}
        {selectedFile && !isRunning && (
          <button
            type="button"
            className="clipnu-m1-small-btn"
            onClick={() => {
              setSelectedFile(null);
              setResult(null);
              if (fileInputRef.current) fileInputRef.current.value = '';
            }}
          >
            Clear
          </button>
        )}
      </div>

      {progressText && (
        <div style={{ fontSize: '11px', color: '#b6ff00', wordBreak: 'break-word' }}>
          {progressText}
        </div>
      )}

      {ortDebugUrl && (
        <div style={{ fontSize: '10px', color: '#a1a1aa', wordBreak: 'break-all' }}>
          {ortDebugUrl}
        </div>
      )}

      {isRunning && overallPct > 0 && (
        <div className="clipnu-remaster-progress-track" style={{ height: '5px' }}>
          <div className="clipnu-remaster-progress-fill" style={{ width: `${overallPct}%` }} />
        </div>
      )}

      {isRunning && Object.keys(fileProgress).length > 0 && (
        <div style={{ fontSize: '10px', color: '#d4d4d8', display: 'flex', flexDirection: 'column', gap: '2px' }}>
          {Object.entries(fileProgress).map(([file, status]) => (
            <div key={file}>
              {file}: {status}
            </div>
          ))}
        </div>
      )}

      {result && (
        <div
          style={{
            padding: '8px',
            borderRadius: '8px',
            background: 'rgba(0,0,0,0.28)',
            border: '1px solid rgba(255,255,255,0.12)',
            fontSize: '11px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          {!result.ok ? (
            <div style={{ color: '#fca5a5' }}>
              {result.cancelled
                ? `Cancelled: ${result.error || 'Cancelled by user.'}`
                : `Error: ${result.error || 'Unknown error'}`}
            </div>
          ) : (
            <>
              <div>
                <strong>Backend:</strong> {result.backendUsed} (requested: {preferredDevice})
                {result.isWarmStart ? ' · Warm Start' : ' · Cold Start'} ·{' '}
                <strong>Audio:</strong> {result.audioDurationSec?.toFixed(1)}s
              </div>
              {result.fallbackNote && (
                <div style={{ color: '#fbbf24' }}>{result.fallbackNote}</div>
              )}
              <div>
                <strong>Model Load:</strong> {result.modelLoadMs} ms ·{' '}
                <strong>Inference:</strong> {result.inferenceMs} ms ·{' '}
                <strong>Total:</strong> {result.totalMs} ms
                {result.throughputMBps ? ` · ${result.throughputMBps} MB/s` : ''}
              </div>
              <div>
                <strong>Downloaded:</strong>{' '}
                {totalDownloadBytes > 0
                  ? `${(totalDownloadBytes / (1024 * 1024)).toFixed(2)} MB`
                  : '0 MB (cached)'}
                {result.peakMemoryBytes
                  ? ` · Peak Heap: ${(result.peakMemoryBytes / (1024 * 1024)).toFixed(1)} MB`
                  : ''}
              </div>
              {result.downloadedAssets && result.downloadedAssets.length > 0 && (
                <div style={{ color: '#a1a1aa', fontSize: '10px' }}>
                  {result.downloadedAssets.map((a) => `${a.file}: ${((a.totalBytes || a.loadedBytes) / (1024 * 1024)).toFixed(2)} MB`).join(' | ')}
                </div>
              )}
              <div>
                <strong>Text:</strong> {result.text || '(empty)'}
              </div>
              {result.chunks && result.chunks.length > 0 && (
                <div
                  style={{
                    maxHeight: '110px',
                    overflowY: 'auto',
                    fontFamily: 'monospace',
                    fontSize: '10px',
                    color: '#d4d4d8',
                  }}
                >
                  {result.chunks.map((c, idx) => (
                    <div key={idx}>
                      [{c.timestamp?.[0]?.toFixed(2) ?? '?'}s → {c.timestamp?.[1]?.toFixed(2) ?? '?'}s] {c.text}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
