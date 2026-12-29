/**
 * Clipki AI Creative Engine — Local Model Registry & Lifecycle (Milestone A1)
 *
 * Tracks model metadata, declared asset requirements, cache state, and runtime
 * readiness/disposal state without downloading models or initializing runtimes.
 * Cache state and runtime readiness are explicitly separated: cached assets alone
 * never imply that a model is executable.
 */

export type ModelTaskType =
  | 'speech_transcription'
  | 'face_detection'
  | 'pose_estimation'
  | 'foreground_segmentation'
  | 'text_embedding'
  | 'text_generation';

export type ModelRuntimeBackend = 'webgpu' | 'wasm' | 'webgl' | 'browser_native';

export type ModelCacheState =
  | 'not_cached'
  | 'downloading'
  | 'cached'
  | 'cache_unavailable'
  | 'error';

export type ModelRuntimeState =
  | 'unloaded'
  | 'loading'
  | 'ready'
  | 'failed'
  | 'disposed';

export interface ModelAssetRequirement {
  name: string;
  relativePath?: string;
  approxBytes?: number;
}

export interface ModelMetadata {
  id: string;
  name: string;
  version: string;
  task: ModelTaskType;
  license: string;
  approxSizeBytes: number;
  preferredBackend: ModelRuntimeBackend;
  fallbackBackends: ModelRuntimeBackend[];
  declaredAssets: ModelAssetRequirement[];
}

export interface ModelEntryState {
  metadata: ModelMetadata;
  cacheState: ModelCacheState;
  runtimeState: ModelRuntimeState;
  activeBackend: ModelRuntimeBackend | null;
  lastError: string | null;
  updatedAt: number;
}

export type ModelDisposeHook = () => void | Promise<void>;

interface InternalModelRecord {
  state: ModelEntryState;
  disposeHook: ModelDisposeHook | null;
}

function cloneEntryState(entry: ModelEntryState): ModelEntryState {
  return {
    ...entry,
    metadata: {
      ...entry.metadata,
      fallbackBackends: [...entry.metadata.fallbackBackends],
      declaredAssets: entry.metadata.declaredAssets.map((a) => ({ ...a })),
    },
  };
}

export class LocalModelRegistry {
  private entries = new Map<string, InternalModelRecord>();

  public register(
    metadata: ModelMetadata,
    initialCacheState: ModelCacheState = 'not_cached'
  ): ModelEntryState {
    if (!metadata || typeof metadata.id !== 'string' || metadata.id.trim().length === 0) {
      throw new Error('Model metadata must include a non-empty id.');
    }

    const existing = this.entries.get(metadata.id);
    if (existing) {
      existing.state.metadata = cloneEntryState({
        ...existing.state,
        metadata,
      }).metadata;
      existing.state.updatedAt = Date.now();
      return cloneEntryState(existing.state);
    }

    const state: ModelEntryState = {
      metadata: {
        ...metadata,
        fallbackBackends: [...metadata.fallbackBackends],
        declaredAssets: metadata.declaredAssets.map((a) => ({ ...a })),
      },
      cacheState: initialCacheState,
      runtimeState: 'unloaded',
      activeBackend: null,
      lastError: null,
      updatedAt: Date.now(),
    };

    this.entries.set(metadata.id, { state, disposeHook: null });
    return cloneEntryState(state);
  }

  public get(modelId: string): ModelEntryState | null {
    const rec = this.entries.get(modelId);
    return rec ? cloneEntryState(rec.state) : null;
  }

  public list(): ModelEntryState[] {
    return Array.from(this.entries.values(), (rec) => cloneEntryState(rec.state));
  }

  public setCacheState(
    modelId: string,
    cacheState: ModelCacheState,
    errorMessage?: string
  ): ModelEntryState {
    const rec = this.requireRecord(modelId);
    rec.state.cacheState = cacheState;
    if (cacheState === 'error' && errorMessage) {
      rec.state.lastError = errorMessage;
    } else if (cacheState !== 'error' && rec.state.runtimeState !== 'failed') {
      rec.state.lastError = null;
    }
    rec.state.updatedAt = Date.now();
    return cloneEntryState(rec.state);
  }

  public markLoading(modelId: string, backend: ModelRuntimeBackend): ModelEntryState {
    const rec = this.requireRecord(modelId);
    // Release any previously owned runtime resources before reloading
    this.releaseHookAsync(rec);
    rec.state.runtimeState = 'loading';
    rec.state.activeBackend = backend;
    rec.state.lastError = null;
    rec.state.updatedAt = Date.now();
    return cloneEntryState(rec.state);
  }

  public markReady(
    modelId: string,
    backend: ModelRuntimeBackend,
    disposeHook?: ModelDisposeHook
  ): ModelEntryState {
    const rec = this.requireRecord(modelId);
    const nextHook = typeof disposeHook === 'function' ? disposeHook : null;
    // If replacing an existing ready runtime with a new one, dispose the prior hook safely
    if (rec.disposeHook && rec.disposeHook !== nextHook) {
      this.releaseHookAsync(rec);
    }
    rec.state.runtimeState = 'ready';
    rec.state.activeBackend = backend;
    rec.state.lastError = null;
    rec.state.updatedAt = Date.now();
    rec.disposeHook = nextHook;
    return cloneEntryState(rec.state);
  }

  public markFailed(modelId: string, errorMessage: string): ModelEntryState {
    const rec = this.requireRecord(modelId);
    // Release any previously owned runtime resources if failure occurs after ready
    this.releaseHookAsync(rec);
    rec.state.runtimeState = 'failed';
    rec.state.activeBackend = null;
    rec.state.lastError = errorMessage || 'Model initialization failed.';
    rec.state.updatedAt = Date.now();
    return cloneEntryState(rec.state);
  }

  /**
   * Explicitly disposes a model's runtime resources and transitions it to 'disposed'.
   * Safe and idempotent: repeated calls when already disposed without a hook are no-ops.
   * Preserves cacheState (since cached weights on disk are independent of RAM state).
   */
  public async dispose(modelId: string): Promise<ModelEntryState> {
    const rec = this.requireRecord(modelId);
    if (rec.state.runtimeState === 'disposed' && !rec.disposeHook) {
      return cloneEntryState(rec.state);
    }

    const hook = rec.disposeHook;
    rec.disposeHook = null;

    if (hook) {
      try {
        await hook();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Model disposal hook failed.';
        rec.state.lastError = msg;
      }
    }

    rec.state.runtimeState = 'disposed';
    rec.state.activeBackend = null;
    rec.state.updatedAt = Date.now();
    return cloneEntryState(rec.state);
  }

  private releaseHookAsync(rec: InternalModelRecord): void {
    const hook = rec.disposeHook;
    if (!hook) return;
    rec.disposeHook = null;
    try {
      const maybePromise = hook();
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        (maybePromise as Promise<void>).catch((err: unknown) => {
          rec.state.lastError =
            err instanceof Error ? err.message : 'Model disposal hook failed.';
        });
      }
    } catch (err: unknown) {
      rec.state.lastError =
        err instanceof Error ? err.message : 'Model disposal hook failed.';
    }
  }

  public async disposeAll(): Promise<void> {
    const ids = Array.from(this.entries.keys());
    for (const id of ids) {
      await this.dispose(id);
    }
  }

  /**
   * Returns true only when the runtime is explicitly loaded and ready.
   * Never infers executability from cacheState alone.
   */
  public isExecutable(modelId: string): boolean {
    const rec = this.entries.get(modelId);
    return Boolean(rec && rec.state.runtimeState === 'ready');
  }

  private requireRecord(modelId: string): InternalModelRecord {
    const rec = this.entries.get(modelId);
    if (!rec) {
      throw new Error(`Model "${modelId}" is not registered.`);
    }
    return rec;
  }
}
