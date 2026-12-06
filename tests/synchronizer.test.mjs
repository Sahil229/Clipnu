// Automated unit test suite for Clipnu isolated synchronization components
// Location: tests/synchronizer.test.mjs
// Run via: node tests/synchronizer.test.mjs

import assert from 'node:assert/strict';

// Mock encoder implementing QueueableEncoder
class MockEncoder {
  constructor(initialQueueSize = 0) {
    this.encodeQueueSize = initialQueueSize;
    this.state = 'configured';
    this.ondequeue = null;
  }

  simulateHardwareDequeue(count = 1) {
    this.encodeQueueSize = Math.max(0, this.encodeQueueSize - count);
    if (typeof this.ondequeue === 'function') {
      this.ondequeue(new Event('dequeue'));
    }
  }
}

// Inline class definitions mirroring src/overlay/synchronizer.ts for direct Node ESM execution
class AtomicBackpressureController {
  constructor(encoder, options) {
    const high = options?.highWatermark ?? 6;
    const low = options?.lowWatermark ?? 2;
    const timeout = options?.drainTimeoutMs ?? 5000;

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

    this.encoder = encoder;
    this.highWatermark = high;
    this.lowWatermark = low;
    this.drainTimeoutMs = timeout;
    this.waiters = [];
    this._reservedCapacity = 0;
    this._isDraining = false;
    this._isTerminated = false;

    const originalOndequeue = encoder.ondequeue;
    encoder.ondequeue = (e) => {
      try {
        if (typeof originalOndequeue === 'function') originalOndequeue.call(encoder, e);
      } finally {
        this.dispatchNextWaiters();
      }
    };
  }

  get reservedCapacity() { return this._reservedCapacity; }
  get activeLoad() { return this.encoder.encodeQueueSize + this._reservedCapacity; }
  get isDraining() { return this._isDraining; }
  get isTerminated() { return this._isTerminated; }
  get pendingWaitersCount() { return this.waiters.length; }

  dispatchNextWaiters() {
    if (this._isTerminated || this._isDraining) return;
    if (this.activeLoad > this.lowWatermark) {
      return;
    }
    while (
      this.waiters.length > 0 &&
      this.activeLoad < this.highWatermark &&
      !this._isTerminated &&
      !this._isDraining
    ) {
      this._reservedCapacity++;
      const resolve = this.waiters.shift();
      resolve(true);
    }
  }

  async acquireSlot() {
    if (this._isTerminated || this._isDraining || this.encoder.state !== 'configured') {
      return false;
    }
    if (this.activeLoad >= this.highWatermark) {
      const granted = await new Promise((resolve) => this.waiters.push(resolve));
      return granted && !this._isTerminated && !this._isDraining;
    }
    this._reservedCapacity++;
    return true;
  }

  releaseReservation() {
    if (this._reservedCapacity > 0) this._reservedCapacity--;
    this.dispatchNextWaiters();
  }

  async executeEncode(encodeFn) {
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

  async drain() {
    if (this._isTerminated) return false;
    this._isDraining = true;

    // Immediately resolve and clear any queued waiters with false
    while (this.waiters.length > 0) {
      const resolve = this.waiters.shift();
      resolve(false);
    }

    const startTime = Date.now();
    while (
      (this.encoder.encodeQueueSize > 0 || this._reservedCapacity > 0) &&
      !this._isTerminated
    ) {
      if (Date.now() - startTime > this.drainTimeoutMs) {
        return false;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    return !this._isTerminated && this.encoder.encodeQueueSize === 0 && this._reservedCapacity === 0;
  }

  abort() {
    this._isTerminated = true;
    this._reservedCapacity = 0;
    while (this.waiters.length > 0) {
      this.waiters.shift()(false);
    }
  }
}

class TimestampMapper {
  constructor(config) {
    this.targetFps = config?.targetFps ?? 30;
    this.expectedSampleRate = config?.expectedSampleRate ?? 48000;
  }

  calculateRationalVideoPts(slot) {
    const ptsUs = Math.round((slot * 1_000_000) / this.targetFps);
    const nextPtsUs = Math.round(((slot + 1) * 1_000_000) / this.targetFps);
    const durationUs = nextPtsUs - ptsUs;
    return { ptsUs, durationUs };
  }

  calculateAudioChunkPts(sampleOffset, numberOfFrames, sampleRate = this.expectedSampleRate) {
    const ptsUs = Math.round((sampleOffset / sampleRate) * 1_000_000);
    const endPtsUs = Math.round(((sampleOffset + numberOfFrames) / sampleRate) * 1_000_000);
    const durationUs = endPtsUs - ptsUs;
    return { ptsUs, durationUs };
  }

  detectAudioDiscontinuity(actualTimestampUs, expectedTimestampUs, toleranceUs = 10_000) {
    const deltaUs = actualTimestampUs - expectedTimestampUs;
    return {
      hasDiscontinuity: Math.abs(deltaUs) > toleranceUs,
      deltaUs,
    };
  }
}

// ============================================================================
// TEST SUITE
// ============================================================================

async function runTests() {
  console.log('--- Starting Clipnu Synchronization Unit Tests (tests/synchronizer.test.mjs) ---');

  // Test 1: Capacity Reservation and Watermark Enforcement
  {
    console.log('Test 1: Backpressure watermark enforcement and capacity bounds...');
    const encoder = new MockEncoder(0);
    const controller = new AtomicBackpressureController(encoder, { highWatermark: 4, lowWatermark: 3 });

    assert.strictEqual(await controller.acquireSlot(), true);
    assert.strictEqual(await controller.acquireSlot(), true);
    assert.strictEqual(await controller.acquireSlot(), true);
    assert.strictEqual(await controller.acquireSlot(), true);

    assert.strictEqual(controller.reservedCapacity, 4);
    assert.strictEqual(controller.activeLoad, 4);

    let fifthGranted = false;
    controller.acquireSlot().then((g) => { fifthGranted = g; });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fifthGranted, false);
    assert.strictEqual(controller.pendingWaitersCount, 1);

    controller.releaseReservation();
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fifthGranted, true);
    assert.strictEqual(controller.reservedCapacity, 4);
    assert.strictEqual(controller.pendingWaitersCount, 0);

    console.log('  -> PASS');
  }

  // Test 2: executeEncode() Single Synchronous Submission and Error Cleanup
  {
    console.log('Test 2: executeEncode() synchronous encode error reservation cleanup...');
    const encoder = new MockEncoder(0);
    const controller = new AtomicBackpressureController(encoder, { highWatermark: 4 });

    assert.strictEqual(controller.reservedCapacity, 0);

    let encodeExecuted = false;
    const res = await controller.executeEncode(() => {
      encodeExecuted = true;
      return 'encoded_chunk_meta';
    });
    assert.strictEqual(encodeExecuted, true);
    assert.strictEqual(res, 'encoded_chunk_meta');
    assert.strictEqual(controller.reservedCapacity, 0);

    let caughtError = null;
    try {
      await controller.executeEncode(() => {
        throw new Error('Simulated synchronous WebCodecs hardware encoder failure!');
      });
    } catch (err) {
      caughtError = err;
    }

    assert.notStrictEqual(caughtError, null);
    assert.strictEqual(caughtError.message, 'Simulated synchronous WebCodecs hardware encoder failure!');
    assert.strictEqual(controller.reservedCapacity, 0);
    assert.strictEqual(controller.activeLoad, 0);

    console.log('  -> PASS');
  }

  // Test 3: Hysteresis and LowWatermark Dispatch
  {
    console.log('Test 3: Hysteresis lowWatermark dispatching...');
    const encoder = new MockEncoder(0);
    const controller = new AtomicBackpressureController(encoder, { highWatermark: 4, lowWatermark: 2 });

    await controller.acquireSlot(); // 1
    await controller.acquireSlot(); // 2
    await controller.acquireSlot(); // 3
    await controller.acquireSlot(); // 4
    assert.strictEqual(controller.activeLoad, 4);

    let waiter1 = false;
    let waiter2 = false;
    controller.acquireSlot().then((g) => { waiter1 = g; });
    controller.acquireSlot().then((g) => { waiter2 = g; });
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(controller.pendingWaitersCount, 2);

    // Release 1: activeLoad becomes 3 (> lowWatermark 2) -> do not dispatch
    controller.releaseReservation();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(waiter1, false);
    assert.strictEqual(controller.pendingWaitersCount, 2);

    // Release 2: activeLoad becomes 2 (<= lowWatermark 2) -> dispatches
    controller.releaseReservation();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(waiter1, true);
    assert.strictEqual(waiter2, true);
    assert.strictEqual(controller.activeLoad, 4);

    controller.abort();
    console.log('  -> PASS');
  }

  // Test 4: Drain Rejection and Timeout Verification
  {
    console.log('Test 4: Drain rejection and timeout verification...');
    const encoder = new MockEncoder(2);
    const controller = new AtomicBackpressureController(encoder, { highWatermark: 4, drainTimeoutMs: 80 });

    const drainPromise = controller.drain();
    assert.strictEqual(controller.isDraining, true);

    const acquireWhileDraining = await controller.acquireSlot();
    assert.strictEqual(acquireWhileDraining, false);

    const drainResult = await drainPromise;
    assert.strictEqual(drainResult, false, 'drain() must return false on timeout when work remains pending');

    const encoderClean = new MockEncoder(1);
    const controllerClean = new AtomicBackpressureController(encoderClean, { drainTimeoutMs: 500 });
    const cleanDrainPromise = controllerClean.drain();
    setTimeout(() => { encoderClean.simulateHardwareDequeue(1); }, 30);
    const cleanResult = await cleanDrainPromise;
    assert.strictEqual(cleanResult, true, 'drain() must return true when all work successfully drains');

    console.log('  -> PASS');
  }

  // Test 5: Rational 30 FPS Timestamp Accuracy
  {
    console.log('Test 5: Rational 30 FPS timestamp accuracy...');
    const mapper = new TimestampMapper({ targetFps: 30 });

    let totalDuration = 0;
    for (let slot = 0; slot < 30; slot++) {
      const { ptsUs, durationUs } = mapper.calculateRationalVideoPts(slot);
      assert.strictEqual(ptsUs, totalDuration);
      totalDuration += durationUs;
    }

    assert.strictEqual(totalDuration, 1_000_000, `Expected 1,000,000us, got ${totalDuration}us`);
    const frame30 = mapper.calculateRationalVideoPts(30);
    assert.strictEqual(frame30.ptsUs, 1_000_000);

    console.log('  -> PASS');
  }

  // Test 6: Audio Sample Timestamps and Discontinuity Detection
  {
    console.log('Test 6: Audio sample timestamps and discontinuity detection...');
    const mapper = new TimestampMapper({ expectedSampleRate: 48000 });

    const chunk0 = mapper.calculateAudioChunkPts(0, 1024);
    assert.strictEqual(chunk0.ptsUs, 0);
    assert.strictEqual(chunk0.durationUs, 21333);

    const chunk1 = mapper.calculateAudioChunkPts(1024, 1024);
    assert.strictEqual(chunk1.ptsUs, 21333);
    assert.strictEqual(chunk1.durationUs, 21334);
    assert.strictEqual(chunk0.durationUs + chunk1.durationUs, 42667);

    const normal = mapper.detectAudioDiscontinuity(21333, 21333);
    assert.strictEqual(normal.hasDiscontinuity, false);

    const gap = mapper.detectAudioDiscontinuity(80000, 21333);
    assert.strictEqual(gap.hasDiscontinuity, true);
    assert.strictEqual(gap.deltaUs, 58667);

    console.log('  -> PASS');
  }

  // Test 7: Pending Waiters Rejection on Drain Initiation
  {
    console.log('Test 7: Pending waiters rejected immediately when drain begins...');
    const encoder = new MockEncoder(0);
    const controller = new AtomicBackpressureController(encoder, { highWatermark: 2, lowWatermark: 1 });

    await controller.acquireSlot();
    await controller.acquireSlot();
    assert.strictEqual(controller.activeLoad, 2);

    let waiter1Result = null;
    let waiter2Result = null;
    controller.acquireSlot().then((g) => { waiter1Result = g; });
    controller.acquireSlot().then((g) => { waiter2Result = g; });
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(controller.pendingWaitersCount, 2);

    // Call drain() -> all pending waiters must immediately receive false
    const drainPromise = controller.drain();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(waiter1Result, false);
    assert.strictEqual(waiter2Result, false);
    assert.strictEqual(controller.pendingWaitersCount, 0);

    // Release the two existing reservations -> drain finishes cleanly
    controller.releaseReservation();
    controller.releaseReservation();
    const drainFinished = await drainPromise;
    assert.strictEqual(drainFinished, true);

    console.log('  -> PASS');
  }

  // Test 8: Pre-Existing Reservation Cleanup During Drain
  {
    console.log('Test 8: Pre-existing reservations released correctly during drain...');
    const encoder = new MockEncoder(0);
    const controller = new AtomicBackpressureController(encoder, { highWatermark: 2 });

    await controller.acquireSlot(); // Slot 1 acquired
    assert.strictEqual(controller.reservedCapacity, 1);

    // Start drain
    const drainPromise = controller.drain();
    assert.strictEqual(controller.isDraining, true);

    // Release previously acquired reservation
    controller.releaseReservation();
    assert.strictEqual(controller.reservedCapacity, 0);

    const drainFinished = await drainPromise;
    assert.strictEqual(drainFinished, true);

    console.log('  -> PASS');
  }

  // Test 9: Watermark Configuration Validation
  {
    console.log('Test 9: Invalid watermark configuration throws RangeError...');
    const encoder = new MockEncoder(0);

    // lowWatermark > highWatermark
    assert.throws(
      () => new AtomicBackpressureController(encoder, { highWatermark: 2, lowWatermark: 5 }),
      RangeError
    );

    // highWatermark < 1
    assert.throws(
      () => new AtomicBackpressureController(encoder, { highWatermark: 0 }),
      RangeError
    );

    // lowWatermark < 0
    assert.throws(
      () => new AtomicBackpressureController(encoder, { highWatermark: 4, lowWatermark: -1 }),
      RangeError
    );

    // drainTimeoutMs <= 0
    assert.throws(
      () => new AtomicBackpressureController(encoder, { drainTimeoutMs: 0 }),
      RangeError
    );

    console.log('  -> PASS');
  }

  // Test 10: Safe Dequeue Handling (ondequeue error protection)
  {
    console.log('Test 10: Safe dequeue handling wraps original ondequeue in try/finally...');
    const encoder = new MockEncoder(2);
    // Attach throwing original ondequeue
    encoder.ondequeue = () => {
      throw new Error('Unchecked third-party error in external ondequeue handler');
    };

    const controller = new AtomicBackpressureController(encoder, { highWatermark: 2, lowWatermark: 1 });
    let waiterResolved = false;
    controller.acquireSlot().then((g) => { waiterResolved = g; });
    await new Promise((r) => setTimeout(r, 10));

    // Simulate dequeue which invokes the throwing handler
    // The controller's try/finally must still execute dispatchNextWaiters!
    assert.throws(() => {
      encoder.simulateHardwareDequeue(2);
    });

    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(waiterResolved, true, 'Waiter must be dispatched despite throwing external ondequeue');

    console.log('  -> PASS');
  }

  console.log('--- ALL 10 UNIT TESTS PASSED SUCCESSFULLY! ---');
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
