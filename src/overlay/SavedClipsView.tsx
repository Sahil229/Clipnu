import React, { useState } from 'react';
import { SavedClip } from '../shared/types';
import { formatTimestamp } from '../shared/utils';

interface SavedClipsViewProps {
  savedClips: SavedClip[];
  onDeleteClip: (id: string) => void;
  onPlayClip?: (clip: SavedClip) => void;
  onDownloadClip?: (clip: SavedClip) => void;
  onEditClip?: (clip: SavedClip) => void;
}

export const SavedClipsView: React.FC<SavedClipsViewProps> = ({
  savedClips,
  onDeleteClip,
  onPlayClip,
  onDownloadClip,
  onEditClip,
}) => {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const clipCount = savedClips.length;
  const maxClips = 10;
  const fillPercent = Math.min(100, (clipCount / maxClips) * 100);
  const storageState = clipCount >= maxClips ? 'full' : clipCount >= 8 ? 'warning' : 'normal';

  return (
    <div className="clipnu-saved-clips-container">
      {/* Storage Indicator */}
      <div className={`clipnu-storage-card ${storageState}`}>
        <div className="clipnu-storage-header">
          <span className="clipnu-storage-count">
            {clipCount} / {maxClips} clips saved
          </span>
          {storageState === 'full' ? (
            <span className="clipnu-storage-status full">Library full</span>
          ) : storageState === 'warning' ? (
            <span className="clipnu-storage-status warning">Almost full</span>
          ) : null}
        </div>
        <div className="clipnu-storage-bar-track">
          <div
            className={`clipnu-storage-bar-fill ${storageState}`}
            style={{ width: `${fillPercent}%` }}
          />
        </div>
        {storageState === 'full' && (
          <p className="clipnu-storage-full-msg">
            Library full — download or delete a clip to make room.
          </p>
        )}
      </div>

      {/* Empty State or 3-Column Clips Grid */}
      {savedClips.length === 0 ? (
        <div className="clipnu-saved-empty-state">
          <p className="clipnu-saved-empty-text">
            No clips yet — record your first highlight in the Studio tab ↑
          </p>
        </div>
      ) : (
        <div className="clipnu-saved-grid">
          {savedClips.map((clip) => (
            <div key={clip.id} className="clipnu-saved-card-shell">
              <div className="clipnu-saved-grid-card">
                {clip.thumbnailUrl ? (
                  <img
                    src={clip.thumbnailUrl}
                    alt={clip.title}
                    className="clipnu-saved-grid-thumb"
                  />
                ) : (
                  <div className="clipnu-saved-grid-placeholder">
                    <span>Clip</span>
                  </div>
                )}

                {/* Center Circular Play Button */}
                <button
                  type="button"
                  className="clipnu-saved-play-btn"
                  title="Play clip"
                  onClick={() => onPlayClip?.(clip)}
                  aria-label={`Play ${clip.title}`}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    style={{ marginLeft: '2px' }}
                  >
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                </button>

                {/* Duration badge in corner */}
                <span className="clipnu-saved-dur-tag">
                  {formatTimestamp(clip.duration)}
                </span>
              </div>

              <div className="clipnu-saved-card-meta">
                <p className="clipnu-saved-card-title" title={clip.title}>
                  {clip.title || 'Untitled Clip'}
                </p>
                <span className="clipnu-saved-card-date">
                  {new Date(clip.savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                </span>
              </div>

              {/* Footer Actions: Delete (2-step confirm), Edit (if rawBlob exists), and Download */}
              <div className="clipnu-saved-card-footer-actions">
                {confirmDeleteId === clip.id ? (
                  <div className="clipnu-delete-confirm-row" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="clipnu-delete-confirm-yes"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(null);
                        onDeleteClip(clip.id);
                      }}
                      title="Confirm delete"
                      aria-label="Confirm delete clip"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      className="clipnu-delete-confirm-no"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(null);
                      }}
                      title="Cancel delete"
                      aria-label="Cancel delete"
                    >
                      ✕
                    </button>
                  </div>
                ) : (
                  <>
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

                    {clip.rawBlob && onEditClip && (
                      <button
                        type="button"
                        className="clipnu-saved-action-btn edit"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(null);
                          onEditClip(clip);
                        }}
                        title="Edit clip (caption, split & zoom)"
                        aria-label={`Edit ${clip.title}`}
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
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default SavedClipsView;
