/**
 * Isolated Synchronization Components for Clipnu
 *
 * Implements:
 * 1. Atomic Backpressure Controller with capacity pre-reservation and hysteresis
 * 2. Pure Rational Timestamp Mapper for 30 FPS video and sample-accurate audio
 *
 * Note: These components provide isolated primitives. They do not claim to resolve
 * end-to-end audio/video synchronization until clock relationships are verified.
 */

// ============================================================================
// 1. ATOMIC BACKPRESSURE CONTROLLER
// ============================================================================

export interface BackpressureOptions {
  highWatermark?: number;  // Maximum active load (encodeQueueSize + reservedCapacity) (default: 6)
  lowWatermark?: number;   // Threshold load to resume dispatching waiting callers (default: 2)
  drainTimeoutMs?: number; // Safety timeout for graceful drain (default: 5000ms)
}

/**
 * Minimal interface representing an encoder with queue tracking.
 * Compatible with WebCodecs VideoEncoder without coupling to full DOM typings.
 */
export interface QueueableEncoder {
  readonly encodeQueueSize: number;
  readonly state: CodecState;
  ondequeue: ((this: any, ev: Event) => any) | null;
}

/**
 * Bounded backpressure controller using a capacity-reservation semaphore.
 *
 * Guarantees:
 * - Active load (encodeQueueSize + reservedCapacity) never exceeds highWatermark.
 * - Hysteresis dispatching: waiters are only dispatched once active load drops to or below lowWatermark.
 * - executeEncode() accepts exactly one synchronous encode submission and cleans up reservations on throw.
 * - drain() rejects new acquisitions, flushes pending work, and returns false on timeout.
 * - Safe dequeue handling: wraps original ondequeue in try/finally.
 */
export class AtomicBackpressureController {
  private waiters: Array<(proceed: boolean) => void> = [];
  private _reservedCapacity = 0;
  private _isDraining = false;
  private _isTerminated = false;
  private readonly highWatermark: number;
  private readonly lowWatermark: number;
  private readonly drainTimeoutMs: number;

  constructor(
    private encoder: QueueableEncoder,
    options?: BackpressureOptions
  ) {
    const high = options?.highWatermark ?? 6;
    const low = options?.lowWatermark ?? 2;
    const timeout = options?.drainTimeoutMs ?? 5000;

    // Validate watermark configuration
    if (!Number.isInteger(high) || high < 1) {
      throw new RangeError(`AtomicBackpressureController: highWatermark must be an integer >= 1 (received ${high})`);
    }
    if (!Number.isInteger(low) || low < 0) {
      throw new RangeError(`AtomicBackpressureController: lowWatermark must be an integer >= 0 (received ${low})`);
    }
    if (low > high) {
      throw new RangeError(`AtomicBackpressureController: lowWatermark (${low}) cannot be greater than highWatermark (${high})`);
    }
    if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0) {
      throw new RangeError(`AtomicBackpressureController: drainTimeoutMs must be a positive number (received ${timeout})`);
    }

    this.highWatermark = high;
    this.lowWatermark = low;
    this.drainTimeoutMs = timeout;

    const originalOndequeue = encoder.ondequeue;
    encoder.ondequeue = (e: Event) => {
      try {
        if (typeof originalOndequeue === 'function') {
          originalOndequeue.call(encoder, e);
        }
      } finally {
        this.dispatchNextWaiters();
      }
    };
  }

  public get reservedCapacity(): number {
    return this._reservedCapacity;
  }

  public get activeLoad(): number {
    return this.encoder.encodeQueueSize + this._reservedCapacity;
  }

  public get isDraining(): boolean {
    return this._isDraining;
  }

  public get isTerminated(): boolean {
    return this._isTerminated;
  }

  public get pendingWaitersCount(): number {
    return this.waiters.length;
  }

  /**
   * Dispatches waiters when active load has drained to or below lowWatermark.
   * Capacity is pre-reserved synchronously BEFORE resolving each waiter promise.
   * Never dispatches while _isDraining or _isTerminated is true.
   */
  private dispatchNextWaiters(): void {
    if (this._isTerminated || this._isDraining) return;

    // Hysteresis: only dispatch when active load has drained down to or below lowWatermark
    if (this.activeLoad > this.lowWatermark) {
      return;
    }

    while (
      this.waiters.length > 0 &&
      this.activeLoad < this.highWatermark &&
      !this._isTerminated &&
      !this._isDraining
    ) {
      this._reservedCapacity++; // Pre-reserve capacity immediately
      const resolve = this.waiters.shift()!;
      resolve(true);
    }
  }

  /**
   * Asynchronously acquires capacity for exactly one encode submission.
   * Returns false if terminated, draining, or if encoder is not configured.
   */
  public async acquireSlot(): Promise<boolean> {
    if (this._isTerminated || this._isDraining || this.encoder.state !== 'configured') {
      return false;
    }

    if (this.activeLoad >= this.highWatermark) {
      const granted = await new Promise<boolean>((resolve) => {
        this.waiters.push(resolve);
      });
      return granted && !this._isTerminated && !this._isDraining;
    }

    // Capacity is available immediately
    this._reservedCapacity++;
    return true;
  }

  /**
   * Releases one unit of reserved capacity.
   * Called immediately after synchronous encode() returns, or on error.
   */
  public releaseReservation(): void {
    if (this._reservedCapacity > 0) {
      this._reservedCapacity--;
    }
    this.dispatchNextWaiters();
  }

  /**
   * Executes a single synchronous encode submission with guaranteed reservation cleanup.
   *
   * Accepts a synchronous function () => T.
   * If encodeFn throws synchronously, reservation is released in finally block.
   */
  public async executeEncode<T>(encodeFn: () => T): Promise<T> {
    const acquired = await this.acquireSlot();
    if (!acquired) {
      throw new Error('AtomicBackpressureController: Slot acquisition failed (encoder terminated or draining)');
    }

    try {
      return encodeFn();
    } finally {
      this.releaseReservation();
    }
  }

  /**
   * Graceful Drain:
   * 1. Marks controller as draining (_isDraining = true).
   * 2. Immediately rejects all callers in waiters queue with false and clears the queue.
   * 3. Blocks any new acquireSlot() requests.
   * 4. Awaits encoder.encodeQueueSize and in-flight reservedCapacity to drop to zero.
   * 5. Returns false on timeout or termination. Returns true only if queue and reservations are 0.
   */
  public async drain(): Promise<boolean> {
    if (this._isTerminated) return false;
    this._isDraining = true;

    // Immediately resolve and clear any queued waiters with false
    while (this.waiters.length > 0) {
      const resolve = this.waiters.shift()!;
      resolve(false);
    }

    const startTime = Date.now();
    while (
      (this.encoder.encodeQueueSize > 0 || this._reservedCapacity > 0) &&
      !this._isTerminated
    ) {
      if (Date.now() - startTime > this.drainTimeoutMs) {
        console.warn('AtomicBackpressureController: Drain timed out after', this.drainTimeoutMs, 'ms');
        return false;
      }
      await new Promise<void>((r) => setTimeout(r, 10));
    }

    return !this._isTerminated && this.encoder.encodeQueueSize === 0 && this._reservedCapacity === 0;
  }

  /**
   * Hard Abort: cancels all pending waiters with false and resets reservations.
   */
  public abort(): void {
    this._isTerminated = true;
    this._reservedCapacity = 0;
    while (this.waiters.length > 0) {
      const resolve = this.waiters.shift()!;
      resolve(false);
    }
  }
}

// ============================================================================
// 2. ISOLATED RATIONAL TIMESTAMP MAPPER
// ============================================================================

export interface TimestampMapperConfig {
  targetFps?: number;          // Target video FPS (default: 30)
  expectedSampleRate?: number; // Audio sample rate in Hz (default: 48000)
}

export interface RationalTimestamp {
  ptsUs: number;
  durationUs: number;
}

/**
 * Isolated pure component for rational timestamp calculations.
 * Avoids integer float truncation: 30 frames sum to exactly 1,000,000 microseconds.
 */
export class TimestampMapper {
  public readonly targetFps: number;
  public readonly expectedSampleRate: number;

  constructor(config?: TimestampMapperConfig) {
    this.targetFps = config?.targetFps ?? 30;
    this.expectedSampleRate = config?.expectedSampleRate ?? 48000;
  }

  /**
   * Computes rational, exact microsecond timestamps for a discrete video slot index.
   * Frame k spans [ round(k * 1e6 / fps), round((k+1) * 1e6 / fps) ).
   */
  public calculateRationalVideoPts(slot: number): RationalTimestamp {
    const ptsUs = Math.round((slot * 1_000_000) / this.targetFps);
    const nextPtsUs = Math.round(((slot + 1) * 1_000_000) / this.targetFps);
    const durationUs = nextPtsUs - ptsUs;

    return { ptsUs, durationUs };
  }

  /**
   * Calculates audio presentation timestamp and duration from continuous PCM sample offsets.
   */
  public calculateAudioChunkPts(
    sampleOffset: number,
    numberOfFrames: number,
    sampleRate: number = this.expectedSampleRate
  ): RationalTimestamp {
    const ptsUs = Math.round((sampleOffset / sampleRate) * 1_000_000);
    const endPtsUs = Math.round(((sampleOffset + numberOfFrames) / sampleRate) * 1_000_000);
    const durationUs = endPtsUs - ptsUs;

    return { ptsUs, durationUs };
  }

  /**
   * Quantizes elapsed media time in seconds onto the nearest discrete video slot index.
   */
  public quantizeMediaTimeToSlot(elapsedMediaSeconds: number): number {
    if (elapsedMediaSeconds <= 0) return 0;
    return Math.round(elapsedMediaSeconds * this.targetFps);
  }

  /**
   * Quantizes microsecond duration into equivalent target video slots.
   */
  public quantizeDurationUsToSlots(durationUs: number): number {
    if (durationUs <= 0) return 0;
    return Math.round((durationUs * this.targetFps) / 1_000_000);
  }

  /**
   * Pure mathematical discontinuity check between actual and expected audio timestamps.
   */
  public detectAudioDiscontinuity(
    actualTimestampUs: number,
    expectedTimestampUs: number,
    toleranceUs = 10_000
  ): { hasDiscontinuity: boolean; deltaUs: number } {
    const deltaUs = actualTimestampUs - expectedTimestampUs;
    return {
      hasDiscontinuity: Math.abs(deltaUs) > toleranceUs,
      deltaUs,
    };
  }
}
