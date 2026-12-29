/**
 * Clipki AI Creative Engine — Browser & Hardware Capability Detector (Milestone A1)
 *
 * Safely probes browser/runtime capabilities without requesting unnecessary GPU
 * devices, downloading models, or initializing AI runtimes. Unavailable signals
 * are conservatively reported as 'unknown' rather than guessed.
 */

export type CapabilitySupport = 'supported' | 'unsupported' | 'unknown';
export type PreferredComputeBackend = 'webgpu' | 'wasm' | 'none';

export interface WebGpuCapabilityReport {
  apiAvailable: boolean;
  adapterAvailable: boolean;
  status: CapabilitySupport;
}

export interface HardwareHintsReport {
  /** Logical CPU cores exposed by navigator.hardwareConcurrency, or null if unavailable. */
  hardwareConcurrency: number | null;
  hardwareConcurrencyStatus: 'known' | 'unknown';
  /**
   * Coarse browser-reported deviceMemory hint in GiB (not actual available RAM),
   * or null when the browser does not expose it.
   */
  deviceMemoryGiBHint: number | null;
  deviceMemoryStatus: 'known' | 'unknown';
}

export interface CapabilityReport {
  detectedAt: number;
  webgpu: WebGpuCapabilityReport;
  webAssembly: CapabilitySupport;
  wasmSimd: CapabilitySupport;
  cacheApi: CapabilitySupport;
  nativeFaceDetector: CapabilitySupport;
  hardware: HardwareHintsReport;
  recommendedBackend: PreferredComputeBackend;
  fallbackChain: PreferredComputeBackend[];
  limitations: string[];
}

export interface CapabilityProbeEnvironment {
  navigator?: {
    gpu?: {
      requestAdapter?: () => Promise<unknown>;
    };
    hardwareConcurrency?: unknown;
    deviceMemory?: unknown;
  };
  webAssembly?: {
    validate?: (bytes: BufferSource) => boolean;
  } | null;
  caches?: {
    open?: (cacheName: string) => Promise<unknown>;
  };
  faceDetectorCtor?: unknown;
}

/**
 * Minimal valid WebAssembly module containing a 128-bit SIMD `v128.const` instruction.
 * Used with `WebAssembly.validate()` to probe SIMD support without instantiating a module.
 */
const WASM_SIMD_PROBE_BYTES = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, // WASM magic
  0x01, 0x00, 0x00, 0x00, // WASM version 1
  0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b, // Type section: () -> v128
  0x03, 0x02, 0x01, 0x00, // Function section
  0x0a, 0x16, 0x01, 0x14, 0x00, // Code section
  0xfd, 0x0c, // v128.const
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x0b, // end
]);

export function detectWebAssemblySupport(env?: CapabilityProbeEnvironment): CapabilitySupport {
  if (env && 'webAssembly' in env) {
    return env.webAssembly ? 'supported' : 'unsupported';
  }
  try {
    return typeof WebAssembly !== 'undefined' ? 'supported' : 'unsupported';
  } catch {
    return 'unknown';
  }
}

export function detectWasmSimdSupport(env?: CapabilityProbeEnvironment): CapabilitySupport {
  const webAssembly = detectWebAssemblySupport(env);
  if (webAssembly === 'unsupported') {
    return 'unsupported';
  }
  if (webAssembly === 'unknown') {
    return 'unknown';
  }

  const wasm =
    env && 'webAssembly' in env
      ? env.webAssembly
      : typeof WebAssembly !== 'undefined'
      ? WebAssembly
      : undefined;

  if (!wasm || typeof wasm.validate !== 'function') {
    return 'unknown';
  }
  try {
    return wasm.validate(WASM_SIMD_PROBE_BYTES) ? 'supported' : 'unsupported';
  } catch {
    return 'unknown';
  }
}

export function detectCacheApiSupport(env?: CapabilityProbeEnvironment): CapabilitySupport {
  const cacheStorage = env
    ? env.caches
    : typeof caches !== 'undefined'
    ? caches
    : undefined;
  if (!cacheStorage || typeof cacheStorage.open !== 'function') {
    return 'unsupported';
  }
  return 'supported';
}

export function detectNativeFaceDetectorSupport(env?: CapabilityProbeEnvironment): CapabilitySupport {
  if (env) {
    if (env.faceDetectorCtor === undefined) return 'unsupported';
    return typeof env.faceDetectorCtor === 'function' ? 'supported' : 'unsupported';
  }
  if (typeof globalThis === 'undefined') {
    return 'unknown';
  }
  try {
    const ctor = (globalThis as Record<string, unknown>).FaceDetector;
    return typeof ctor === 'function' ? 'supported' : 'unsupported';
  } catch {
    return 'unknown';
  }
}

export function detectHardwareHints(env?: CapabilityProbeEnvironment): HardwareHintsReport {
  const nav = env
    ? env.navigator
    : typeof navigator !== 'undefined'
    ? (navigator as unknown as CapabilityProbeEnvironment['navigator'])
    : undefined;

  const rawCores = nav?.hardwareConcurrency;
  const hasCores = typeof rawCores === 'number' && Number.isFinite(rawCores) && rawCores > 0;

  const rawMem = nav?.deviceMemory;
  const hasMem = typeof rawMem === 'number' && Number.isFinite(rawMem) && rawMem > 0;

  return {
    hardwareConcurrency: hasCores ? rawCores : null,
    hardwareConcurrencyStatus: hasCores ? 'known' : 'unknown',
    deviceMemoryGiBHint: hasMem ? rawMem : null,
    deviceMemoryStatus: hasMem ? 'known' : 'unknown',
  };
}

export async function detectWebGpuSupport(
  env?: CapabilityProbeEnvironment,
  timeoutMs: number = 1500
): Promise<WebGpuCapabilityReport> {
  const nav = env
    ? env.navigator
    : typeof navigator !== 'undefined'
    ? (navigator as unknown as CapabilityProbeEnvironment['navigator'])
    : undefined;

  const gpu = nav?.gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return {
      apiAvailable: false,
      adapterAvailable: false,
      status: 'unsupported',
    };
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const adapter = await Promise.race([
      gpu.requestAdapter(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), Math.max(50, timeoutMs));
      }),
    ]);

    if (adapter) {
      return {
        apiAvailable: true,
        adapterAvailable: true,
        status: 'supported',
      };
    }

    return {
      apiAvailable: true,
      adapterAvailable: false,
      status: 'unsupported',
    };
  } catch {
    return {
      apiAvailable: true,
      adapterAvailable: false,
      status: 'unsupported',
    };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

/**
 * Probes local browser & hardware capabilities without allocating GPU devices or loading models.
 */
export async function detectCapabilities(
  env?: CapabilityProbeEnvironment
): Promise<CapabilityReport> {
  const [webgpu, webAssembly, wasmSimd, cacheApi, nativeFaceDetector, hardware] = await Promise.all([
    detectWebGpuSupport(env),
    Promise.resolve(detectWebAssemblySupport(env)),
    Promise.resolve(detectWasmSimdSupport(env)),
    Promise.resolve(detectCacheApiSupport(env)),
    Promise.resolve(detectNativeFaceDetectorSupport(env)),
    Promise.resolve(detectHardwareHints(env)),
  ]);

  const fallbackChain: PreferredComputeBackend[] = [];
  if (webgpu.status === 'supported') {
    fallbackChain.push('webgpu');
  }
  if (webAssembly !== 'unsupported') {
    // Preserve standard WASM fallback when WebAssembly is available (even if SIMD is unsupported) or unknown
    fallbackChain.push('wasm');
  }

  const recommendedBackend: PreferredComputeBackend =
    fallbackChain.length > 0 ? fallbackChain[0] : 'none';

  const limitations: string[] = [];
  if (webgpu.status !== 'supported') {
    limitations.push(
      webAssembly === 'unsupported'
        ? 'WebGPU adapter and WebAssembly are both unavailable; local model inference cannot run.'
        : 'WebGPU adapter unavailable; local inference will fall back to WASM.'
    );
  }
  if (webAssembly === 'unsupported') {
    limitations.push('WebAssembly is unavailable; WASM inference cannot run.');
  } else if (wasmSimd === 'unsupported') {
    limitations.push('WASM SIMD unsupported; standard WASM CPU fallback will be slower.');
  } else if (wasmSimd === 'unknown') {
    limitations.push('WASM SIMD support is unknown; assuming standard WASM fallback.');
  }
  if (cacheApi !== 'supported') {
    limitations.push('Cache API unavailable; model weights cannot persist across sessions.');
  }
  if (hardware.deviceMemoryStatus === 'unknown') {
    limitations.push('Device memory hint unavailable; using conservative memory defaults.');
  }
  if (hardware.hardwareConcurrencyStatus === 'unknown') {
    limitations.push('CPU core count unavailable; using conservative worker defaults.');
  }

  return {
    detectedAt: Date.now(),
    webgpu,
    webAssembly,
    wasmSimd,
    cacheApi,
    nativeFaceDetector,
    hardware,
    recommendedBackend,
    fallbackChain,
    limitations,
  };
}
