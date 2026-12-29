/**
 * Clipki AI Creative Engine — Job Cancellation & Stale-Result Protection (Milestone A1)
 *
 * Provides AbortSignal + monotonic generation/jobId coordination so starting a new
 * analysis job (e.g. switching clips or trim bounds) invalidates prior work and
 * guarantees stale async results are safely discarded without raising app errors.
 */

export class JobCancelledError extends Error {
  public readonly isCancellation = true;
  public readonly jobId: string;
  public readonly contextKey: string;

  constructor(jobId: string, contextKey: string, reason?: string) {
    super(reason || `Analysis job "${jobId}" (${contextKey}) was cancelled.`);
    this.name = 'JobCancelledError';
    this.jobId = jobId;
    this.contextKey = contextKey;
  }
}

export function isJobCancelledError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof JobCancelledError) return true;
  if (typeof err === 'object') {
    const rec = err as { isCancellation?: unknown; name?: unknown };
    if (rec.isCancellation === true) return true;
    if (rec.name === 'AbortError' || rec.name === 'JobCancelledError') return true;
  }
  return false;
}

export type GuardedJobOutcome<T> =
  | { status: 'completed'; value: T; jobId: string; generation: number }
  | { status: 'cancelled'; jobId: string; generation: number; reason: string }
  | { status: 'failed'; jobId: string; generation: number; error: Error };

export interface AnalysisJobToken {
  readonly jobId: string;
  readonly contextKey: string;
  readonly targetKey: string | null;
  readonly generation: number;
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  isCancelled(): boolean;
  throwIfCancelled(): void;
  /**
   * Resolves an async or sync operation only if this job is still current.
   * Returns `{ status: 'cancelled' }` instead of rejecting when superseded or aborted.
   *
   * IMPORTANT USAGE CONTRACT:
   * Callers MUST NOT apply results or mutate shared/UI/clip state inside `work` before
   * `runGuarded()` confirms `outcome.status === 'completed'`. Because some browser APIs
   * cannot be physically aborted mid-flight, `work` may finish after a newer job has
   * already started; only `runGuarded()`'s returned outcome is safe to commit.
   */
  runGuarded<T>(work: (token: AnalysisJobToken) => Promise<T> | T): Promise<GuardedJobOutcome<T>>;
}

interface ActiveContextJob {
  jobId: string;
  targetKey: string | null;
  generation: number;
  controller: AbortController;
}

export class AnalysisJobCoordinator {
  private generations = new Map<string, number>();
  private activeJobs = new Map<string, ActiveContextJob>();

  /**
   * Starts a new job for `contextKey`, automatically cancelling any previous active job
   * in the same context so stale results cannot overwrite newer clip state.
   */
  public startJob(contextKey: string, targetKey: string | null = null): AnalysisJobToken {
    const prev = this.activeJobs.get(contextKey);
    if (prev && !prev.controller.signal.aborted) {
      prev.controller.abort(`Superseded by new job in context "${contextKey}"`);
    }

    const nextGen = (this.generations.get(contextKey) ?? 0) + 1;
    this.generations.set(contextKey, nextGen);

    const jobId = `${contextKey}#${nextGen}`;
    const controller = new AbortController();
    const record: ActiveContextJob = {
      jobId,
      targetKey,
      generation: nextGen,
      controller,
    };
    this.activeJobs.set(contextKey, record);

    const isCurrent = (): boolean => {
      const current = this.activeJobs.get(contextKey);
      return Boolean(
        current &&
          current.jobId === jobId &&
          current.generation === nextGen &&
          !controller.signal.aborted
      );
    };

    const token: AnalysisJobToken = {
      jobId,
      contextKey,
      targetKey,
      generation: nextGen,
      signal: controller.signal,
      isCurrent,
      isCancelled: () => !isCurrent(),
      throwIfCancelled: () => {
        if (!isCurrent()) {
          const reason =
            typeof controller.signal.reason === 'string'
              ? controller.signal.reason
              : undefined;
          throw new JobCancelledError(jobId, contextKey, reason);
        }
      },
      runGuarded: async <T>(
        work: (t: AnalysisJobToken) => Promise<T> | T
      ): Promise<GuardedJobOutcome<T>> => {
        if (!isCurrent()) {
          return {
            status: 'cancelled',
            jobId,
            generation: nextGen,
            reason: 'Job cancelled before execution.',
          };
        }

        try {
          const value = await work(token);
          if (!isCurrent()) {
            return {
              status: 'cancelled',
              jobId,
              generation: nextGen,
              reason: 'Stale job result discarded after newer job or cancellation.',
            };
          }
          return {
            status: 'completed',
            value,
            jobId,
            generation: nextGen,
          };
        } catch (err: unknown) {
          if (isJobCancelledError(err) || !isCurrent()) {
            return {
              status: 'cancelled',
              jobId,
              generation: nextGen,
              reason:
                err instanceof Error ? err.message : 'Job cancelled during execution.',
            };
          }
          return {
            status: 'failed',
            jobId,
            generation: nextGen,
            error: err instanceof Error ? err : new Error(String(err)),
          };
        }
      },
    };

    return token;
  }

  public cancelContext(contextKey: string, reason: string = 'Cancelled by caller'): boolean {
    const active = this.activeJobs.get(contextKey);
    if (!active) return false;
    if (!active.controller.signal.aborted) {
      active.controller.abort(reason);
    }
    this.activeJobs.delete(contextKey);
    return true;
  }

  public cancelAll(reason: string = 'All analysis jobs cancelled'): void {
    for (const key of Array.from(this.activeJobs.keys())) {
      this.cancelContext(key, reason);
    }
  }

  public getCurrentGeneration(contextKey: string): number {
    return this.generations.get(contextKey) ?? 0;
  }
}
