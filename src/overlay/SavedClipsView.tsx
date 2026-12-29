import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  BatchExportProgress,
  ExportFps,
  ExportQualityPreset,
  ExportResolution,
  SavedClip,
} from '../shared/types';
import { formatTimestamp } from '../shared/utils';
import { BATCH_MEMORY_WARNING_BYTES } from './batchExporter';

export interface BatchExportUiConfig {
  mode: 'quick' | 'remaster';
  resolution: ExportResolution;
  deblurPreset: 'balanced' | 'maximum';
  fps: ExportFps;
  quality: ExportQualityPreset;
}

interface SavedClipsViewProps {
  savedClips: SavedClip[];
  maxClips?: number;
  monthlyExportsMax?: number | null;
  exportsUsed?: number;
  onUpgradeClick?: () => void;
  onUpgradeFeature?: (featureName: string) => void;
  canBatchExport?: boolean;
  canEditClips?: boolean;
  allowedResolutions?: ExportResolution[];
  allowedFps?: ExportFps[];
  allowedQualityPresets?: ExportQualityPreset[];
  canUseAdvancedDeblur?: boolean;
  isBatchExporting?: boolean;
  batchProgress?: BatchExportProgress | null;
  batchNotice?: string | null;
  onDeleteClip: (id: string) => void;
  onBatchDelete?: (ids: string[]) => Promise<void> | void;
  onBatchExport?: (ids: string[], config: BatchExportUiConfig) => void;
  onCancelBatchExport?: () => void;
  onPlayClip?: (clip: SavedClip) => void;
  onDownloadClip?: (clip: SavedClip) => void;
  onEditClip?: (clip: SavedClip) => void;
}

export const SavedClipsView: React.FC<SavedClipsViewProps> = ({
  savedClips,
  maxClips = 10,
  monthlyExportsMax = null,
  exportsUsed = 0,
  onUpgradeClick,
  onUpgradeFeature,
  canBatchExport = false,
  canEditClips = false,
  allowedResolutions = ['1080p'],
  allowedFps = [30],
  allowedQualityPresets = ['standard'],
  canUseAdvancedDeblur = false,
  isBatchExporting = false,
  batchProgress = null,
  batchNotice = null,
  onDeleteClip,
  onBatchDelete,
  onBatchExport,
  onCancelBatchExport,
  onPlayClip,
  onDownloadClip,
  onEditClip,
}) => {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [zipChoice, setZipChoice] = useState<'quick_1080p' | 'enhanced_1080p' | 'enhanced_2k'>('enhanced_1080p');
  const [zipDeblur, setZipDeblur] = useState<'balanced' | 'maximum'>('balanced');
  const [zipFps, setZipFps] = useState<ExportFps>(30);
  const [zipQuality, setZipQuality] = useState<ExportQualityPreset>('standard');
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [showBatchZipModal, setShowBatchZipModal] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const portalTarget =
    (containerRef.current?.getRootNode?.() as ShadowRoot | undefined)?.getElementById?.('clipnu-shadow-root') ??
    (typeof document !== 'undefined' ? document.body : null);

  const clipCount = savedClips.length;
  const effectiveMax = Math.max(1, maxClips);
  const fillPercent = Math.min(100, (clipCount / effectiveMax) * 100);
  const storageState = clipCount >= effectiveMax ? 'full' : clipCount >= Math.max(1, effectiveMax - 2) ? 'warning' : 'normal';

  const hasExportQuota = typeof monthlyExportsMax === 'number' && monthlyExportsMax > 0;
  const safeExportsUsed = Math.max(0, exportsUsed);
  const exportFillPercent = hasExportQuota
    ? Math.min(100, (safeExportsUsed / monthlyExportsMax) * 100)
    : 0;
  const exportQuotaState = !hasExportQuota
    ? 'normal'
    : safeExportsUsed >= monthlyExportsMax
      ? 'full'
      : safeExportsUsed >= Math.max(1, monthlyExportsMax - 1)
        ? 'warning'
        : 'normal';

  // Prune stale selected IDs when savedClips changes
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(savedClips.map((c) => c.id));
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [savedClips]);

  // Exit select mode if library becomes empty or user no longer has batch capability
  useEffect(() => {
    if ((savedClips.length === 0 || !canBatchExport) && isSelectMode) {
      setIsSelectMode(false);
      setSelectedIds(new Set());
      setConfirmBatchDelete(false);
    }
  }, [savedClips.length, canBatchExport, isSelectMode]);

  const selectedTotalBytes = useMemo(() => {
    let total = 0;
    for (const clip of savedClips) {
      if (selectedIds.has(clip.id) && typeof clip.blobSize === 'number') {
        total += clip.blobSize;
      }
    }
    return total;
  }, [savedClips, selectedIds]);

  const toggleSelectId = (id: string) => {
    setConfirmBatchDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setConfirmBatchDelete(false);
    if (selectedIds.size === savedClips.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(savedClips.map((c) => c.id)));
    }
  };

  const exitSelectMode = () => {
    setIsSelectMode(false);
    setSelectedIds(new Set());
    setConfirmBatchDelete(false);
  };

  return (
    <div ref={containerRef} className="clipnu-saved-clips-container">
      {/* Compact Dashboard Usage Stats */}
      <div className="clipnu-library-stats-bar">
        <div className="clipnu-library-stats-pills">
          <div className={`clipnu-stat-pill ${storageState}`}>
            <span className="clipnu-stat-label">Library</span>
            <span className="clipnu-stat-value">
              {clipCount} / {effectiveMax} clips
            </span>
          </div>

          {hasExportQuota && (
            <div className={`clipnu-stat-pill ${exportQuotaState}`}>
              <span className="clipnu-stat-label">Exports</span>
              <span className="clipnu-stat-value">
                {safeExportsUsed} / {monthlyExportsMax} this month
              </span>
            </div>
          )}
        </div>

        {savedClips.length > 0 && !isBatchExporting && (
          <button
            type="button"
            className={`clipnu-select-mode-btn ${isSelectMode ? 'active' : ''} ${!canBatchExport ? 'locked' : ''}`}
            title={canBatchExport ? 'Select clips for batch actions' : 'Pro feature — Bulk Selection & Delete'}
            onClick={() => {
              if (!canBatchExport) {
                onUpgradeFeature?.('Bulk Selection & Delete');
                return;
              }
              if (isSelectMode) exitSelectMode();
              else setIsSelectMode(true);
            }}
          >
            {!canBatchExport ? 'Select (Pro)' : isSelectMode ? 'Done' : 'Select'}
          </button>
        )}
      </div>

      {storageState === 'full' && (
        <div className="clipnu-usage-alert-banner" role="status">
          <div className="clipnu-usage-alert-text">
            <strong>Library full</strong>
            <span>
              {clipCount}/{effectiveMax} clips saved. Delete a clip or upgrade to Pro.
            </span>
          </div>
          {onUpgradeClick && (
            <button
              type="button"
              className="clipnu-usage-alert-cta"
              onClick={onUpgradeClick}
            >
              Upgrade
            </button>
          )}
        </div>
      )}

      {hasExportQuota && exportQuotaState === 'full' && (
        <div className="clipnu-usage-alert-banner" role="status">
          <div className="clipnu-usage-alert-text">
            <strong>Monthly export limit reached</strong>
            <span>
              {safeExportsUsed}/{monthlyExportsMax} exports used this month. Upgrade to Pro for unlimited exports.
            </span>
          </div>
          {onUpgradeClick && (
            <button
              type="button"
              className="clipnu-usage-alert-cta"
              onClick={onUpgradeClick}
            >
              Upgrade
            </button>
          )}
        </div>
      )}

      {/* Multi-select sub-toolbar */}
      {isSelectMode && savedClips.length > 0 && !isBatchExporting && (
        <div className="clipnu-batch-select-toolbar">
          <button type="button" className="clipnu-batch-link-btn" onClick={toggleSelectAll}>
            {selectedIds.size === savedClips.length ? 'Clear all' : `Select all (${savedClips.length})`}
          </button>
          <span className="clipnu-batch-selected-count">
            {selectedIds.size} selected
          </span>
        </div>
      )}

      {/* Batch Export Progress Banner */}
      {isBatchExporting && batchProgress && (
        <div className="clipnu-batch-progress-card" role="status" aria-live="polite">
          <div className="clipnu-batch-progress-top">
            <span className="clipnu-batch-progress-title">
              {batchProgress.phase === 'packaging'
                ? 'Packaging ZIP archive...'
                : `Exporting ${batchProgress.currentIndex} of ${batchProgress.totalCount}: ${batchProgress.currentClipTitle}`}
            </span>
            <span className="clipnu-batch-progress-pct">{batchProgress.overallProgress}%</span>
          </div>
          <div className="clipnu-remaster-progress-track">
            <div
              className="clipnu-remaster-progress-fill"
              style={{ width: `${batchProgress.overallProgress}%` }}
            />
          </div>
          <div className="clipnu-batch-progress-actions">
            <span className="clipnu-batch-progress-sub">
              Processing sequentially to protect browser memory
            </span>
            {onCancelBatchExport && (
              <button
                type="button"
                className="clipnu-batch-cancel-btn"
                onClick={onCancelBatchExport}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {batchNotice && !isBatchExporting && (
        <div className="clipnu-batch-notice" role="status">
          {batchNotice}
        </div>
      )}

      {/* Empty State or Compact List Layout */}
      {savedClips.length === 0 ? (
        <div className="clipnu-saved-empty-state">
          <p className="clipnu-saved-empty-text">
            No clips yet — record your first highlight in the Studio tab ↑
          </p>
        </div>
      ) : (
        <div className="clipnu-saved-list">
          {savedClips.map((clip) => {
            const isSelected = selectedIds.has(clip.id);
            return (
              <div
                key={clip.id}
                className={`clipnu-saved-list-item ${isSelectMode ? 'select-mode' : ''} ${isSelected ? 'selected' : ''}`}
                onClick={() => {
                  if (isSelectMode && !isBatchExporting) {
                    toggleSelectId(clip.id);
                  }
                }}
              >
                {isSelectMode && (
                  <button
                    type="button"
                    className={`clipnu-card-select-checkbox inline ${isSelected ? 'checked' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isBatchExporting) toggleSelectId(clip.id);
                    }}
                    aria-label={isSelected ? `Deselect ${clip.title}` : `Select ${clip.title}`}
                    aria-pressed={isSelected}
                  >
                    {isSelected ? '✓' : ''}
                  </button>
                )}

                <div className="clipnu-saved-list-thumb-wrap">
                  {clip.thumbnailUrl ? (
                    <img
                      src={clip.thumbnailUrl}
                      alt={clip.title}
                      className="clipnu-saved-list-thumb"
                    />
                  ) : (
                    <div className="clipnu-saved-list-placeholder">
                      <span>Clip</span>
                    </div>
                  )}

                  {!isSelectMode && (
                    <button
                      type="button"
                      className="clipnu-saved-list-play-btn"
                      title="Play clip"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayClip?.(clip);
                      }}
                      aria-label={`Play ${clip.title}`}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        style={{ marginLeft: '1px' }}
                      >
                        <polygon points="6 4 20 12 6 20 6 4" />
                      </svg>
                    </button>
                  )}

                </div>

                <div className="clipnu-saved-list-info">
                  <p className="clipnu-saved-card-title" title={clip.title}>
                    {clip.title || 'Untitled Clip'}
                  </p>
                  <div className="clipnu-saved-meta-row">
                    <span className="clipnu-saved-card-date">
                      {new Date(clip.savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </span>
                    <span className="clipnu-saved-meta-sep" aria-hidden="true">•</span>
                    <span className="clipnu-saved-meta-dur">
                      {formatTimestamp(clip.duration)}
                    </span>
                  </div>
                </div>

                {/* Inline Actions (hidden in select mode) */}
                {!isSelectMode && (
                  <div className="clipnu-saved-list-actions">
                    {(clip.rawBlob || clip.hasRawBlob) && onEditClip && (
                      <button
                        type="button"
                        className={`clipnu-saved-action-btn edit ${!canEditClips ? 'locked' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(null);
                          if (!canEditClips) {
                            onUpgradeFeature?.('Clip Editing');
                            return;
                          }
                          onEditClip(clip);
                        }}
                        title={canEditClips ? 'Edit clip' : 'Pro feature — Clip Editing'}
                        aria-label={canEditClips ? `Edit ${clip.title}` : `Edit ${clip.title} (Pro)`}
                      >
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                        </svg>
                      </button>
                    )}

                    <button
                      type="button"
                      className="clipnu-saved-action-btn download"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(null);
                        if (onDownloadClip) {
                          onDownloadClip(clip);
                        }
                      }}
                      title="Download clip"
                      aria-label={`Download ${clip.title}`}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                    </button>

                    <button
                      type="button"
                      className="clipnu-saved-action-btn delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(clip.id);
                      }}
                      title="Delete clip"
                      aria-label={`Delete ${clip.title}`}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Sticky 2-Button Batch Action Bar (Pro only) */}
      {canBatchExport && isSelectMode && selectedIds.size > 0 && !isBatchExporting && (
        <div className="clipnu-batch-action-bar">
          {selectedTotalBytes > BATCH_MEMORY_WARNING_BYTES && (
            <div className="clipnu-batch-memory-warn">
              Large batch ({Math.round(selectedTotalBytes / (1024 * 1024))} MB). Export in smaller groups if memory is limited.
            </div>
          )}

          <div className="clipnu-batch-action-row two-buttons">
            {onBatchDelete && (
              <button
                type="button"
                className="clipnu-batch-delete-btn"
                onClick={() => setConfirmBatchDelete(true)}
                title="Delete selected clips"
              >
                Delete ({selectedIds.size})
              </button>
            )}

            <button
              type="button"
              className="clipnu-batch-zip-btn"
              onClick={() => setShowBatchZipModal(true)}
              title={`Download ${selectedIds.size} clips as ZIP`}
            >
              Download ZIP ({selectedIds.size})
            </button>
          </div>
        </div>
      )}

      {portalTarget &&
        (confirmDeleteId || confirmBatchDelete || showBatchZipModal) &&
        createPortal(
          <>
            {/* Single Clip Delete Confirmation Modal */}
            {confirmDeleteId && (
              <div
                className="clipnu-download-modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Delete this clip?"
                onClick={() => setConfirmDeleteId(null)}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="clipnu-download-dialog clipnu-confirm-dialog" onClick={(e) => e.stopPropagation()}>
                  <div className="clipnu-download-header">
                    <h3 className="clipnu-download-title">Delete this clip?</h3>
                    <button
                      type="button"
                      className="clipnu-download-close-btn"
                      onClick={() => setConfirmDeleteId(null)}
                      aria-label="Close confirmation modal"
                    >
                      ✕
                    </button>
                  </div>
                  <p className="clipnu-limit-modal-body">
                    This clip will be permanently removed from your library.
                  </p>
                  <div className="clipnu-confirm-modal-actions">
                    <button
                      type="button"
                      className="clipnu-settings-secondary-btn"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="clipnu-settings-danger-btn"
                      onClick={() => {
                        const targetId = confirmDeleteId;
                        setConfirmDeleteId(null);
                        onDeleteClip(targetId);
                      }}
                    >
                      Delete clip
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Batch Delete Confirmation Modal */}
            {confirmBatchDelete && (
              <div
                className="clipnu-download-modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Confirm delete selected clips"
                onClick={() => setConfirmBatchDelete(false)}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="clipnu-download-dialog clipnu-confirm-dialog" onClick={(e) => e.stopPropagation()}>
                  <div className="clipnu-download-header">
                    <h3 className="clipnu-download-title">
                      Delete {selectedIds.size} {selectedIds.size === 1 ? 'clip' : 'clips'}?
                    </h3>
                    <button
                      type="button"
                      className="clipnu-download-close-btn"
                      onClick={() => setConfirmBatchDelete(false)}
                      aria-label="Close confirmation modal"
                    >
                      ✕
                    </button>
                  </div>
                  <p className="clipnu-limit-modal-body">
                    {selectedIds.size === 1
                      ? 'This clip will be permanently removed from your library.'
                      : 'These clips will be permanently removed from your library.'}
                  </p>
                  <div className="clipnu-confirm-modal-actions">
                    <button
                      type="button"
                      className="clipnu-settings-secondary-btn"
                      onClick={() => setConfirmBatchDelete(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="clipnu-settings-danger-btn"
                      onClick={async () => {
                        const ids = Array.from(selectedIds);
                        setConfirmBatchDelete(false);
                        await onBatchDelete?.(ids);
                        exitSelectMode();
                      }}
                    >
                      {selectedIds.size === 1 ? 'Delete clip' : 'Delete clips'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Shared Export Options Modal for Download ZIP (matches Individual Download) */}
            {showBatchZipModal && (
              <div
                className="clipnu-download-modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Download ZIP export options"
                onClick={() => setShowBatchZipModal(false)}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Escape') setShowBatchZipModal(false);
                }}
              >
                <div className="clipnu-download-dialog" onClick={(e) => e.stopPropagation()}>
                  <div className="clipnu-download-header">
                    <div>
                      <h3 className="clipnu-download-title">Download ZIP ({selectedIds.size})</h3>
                      <p className="clipnu-download-subtitle">Choose export quality and clarity</p>
                    </div>
                    <button
                      type="button"
                      className="clipnu-download-close-btn"
                      onClick={() => setShowBatchZipModal(false)}
                      aria-label="Close ZIP export options"
                    >
                      ✕
                    </button>
                  </div>

                  <div className="clipnu-download-form">
                    <label className="clipnu-download-field">
                      <span className="clipnu-download-field-label">Resolution &amp; Mode</span>
                      <select
                        className="clipnu-download-select"
                        value={zipChoice}
                        onChange={(e) => {
                          const next = e.target.value as 'quick_1080p' | 'enhanced_1080p' | 'enhanced_2k';
                          if (next === 'enhanced_2k' && !allowedResolutions.includes('2k')) {
                            setShowBatchZipModal(false);
                            onUpgradeFeature?.('2K Export');
                            return;
                          }
                          setZipChoice(next);
                        }}
                      >
                        <option value="enhanced_1080p">1080p HD — Enhanced Export</option>
                        <option value="quick_1080p">1080p HD — Quick Export</option>
                        <option value="enhanced_2k">
                          {allowedResolutions.includes('2k')
                            ? '2K QHD — Enhanced Export'
                            : '2K QHD — Enhanced Export (Pro)'}
                        </option>
                      </select>
                    </label>

                    {zipChoice !== 'quick_1080p' && (
                      <label className="clipnu-download-field">
                        <span className="clipnu-download-field-label">Clarity</span>
                        <select
                          className="clipnu-download-select"
                          value={canUseAdvancedDeblur ? zipDeblur : 'balanced'}
                          onChange={(e) => {
                            const next = e.target.value as 'balanced' | 'maximum';
                            if (next === 'maximum' && !canUseAdvancedDeblur) {
                              setShowBatchZipModal(false);
                              onUpgradeFeature?.('Maximum Clarity');
                              return;
                            }
                            setZipDeblur(next);
                          }}
                        >
                          <option value="balanced">Balanced</option>
                          <option value="maximum">
                            {canUseAdvancedDeblur ? 'Maximum Clarity' : 'Maximum Clarity (Pro)'}
                          </option>
                        </select>
                      </label>
                    )}

                    <div className="clipnu-download-field-row">
                      <label className="clipnu-download-field">
                        <span className="clipnu-download-field-label">Frame Rate</span>
                        <select
                          className="clipnu-download-select"
                          value={allowedFps.includes(zipFps) ? zipFps : 30}
                          onChange={(e) => {
                            const next = Number(e.target.value) as ExportFps;
                            if (!allowedFps.includes(next)) {
                              setShowBatchZipModal(false);
                              onUpgradeFeature?.('60 FPS Export');
                              return;
                            }
                            setZipFps(next);
                          }}
                        >
                          <option value={30}>30 FPS</option>
                          <option value={60}>
                            {allowedFps.includes(60) ? '60 FPS' : '60 FPS (Pro)'}
                          </option>
                        </select>
                      </label>

                      <label className="clipnu-download-field">
                        <span className="clipnu-download-field-label">Quality</span>
                        <select
                          className="clipnu-download-select"
                          value={allowedQualityPresets.includes(zipQuality) ? zipQuality : 'standard'}
                          onChange={(e) => {
                            const next = e.target.value as ExportQualityPreset;
                            if (!allowedQualityPresets.includes(next)) {
                              setShowBatchZipModal(false);
                              onUpgradeFeature?.('Studio Quality Export');
                              return;
                            }
                            setZipQuality(next);
                          }}
                        >
                          <option value="standard">Standard</option>
                          <option value="high">
                            {allowedQualityPresets.includes('high') ? 'High' : 'High (Pro)'}
                          </option>
                          <option value="studio">
                            {allowedQualityPresets.includes('studio') ? 'Studio' : 'Studio (Pro)'}
                          </option>
                        </select>
                      </label>
                    </div>
                  </div>

                  <div className="clipnu-download-footer">
                    <button
                      type="button"
                      className="clipnu-save-clip-btn full-width"
                      onClick={() => {
                        setShowBatchZipModal(false);
                        onBatchExport?.(Array.from(selectedIds), {
                          mode: zipChoice === 'quick_1080p' ? 'quick' : 'remaster',
                          resolution: zipChoice === 'enhanced_2k' ? '2k' : '1080p',
                          deblurPreset: zipDeblur,
                          fps: zipFps,
                          quality: zipQuality,
                        });
                      }}
                    >
                      Export ZIP
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>,
          portalTarget
        )}
    </div>
  );
};

export default SavedClipsView;
