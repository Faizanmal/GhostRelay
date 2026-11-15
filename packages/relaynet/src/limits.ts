/** Resource limits (ADR 0022 §9). Enforced before expensive work. */
export interface Limits {
  /** Largest frame accepted or sent, bytes (raw transport message). */
  maxFrameBytes: number;
  maxBatchEvents: number;
  maxWantIds: number;
  maxProofEvents: number;
  /** Unacknowledged EVENTS batches per session (backpressure window). */
  maxInFlight: number;
  /** Bytes of unacknowledged batches per session (memory bound). */
  maxInFlightBytes: number;
  handshakeTimeoutMs: number;
  idleTimeoutMs: number;
  pingIntervalMs: number;
  ackTimeoutMs: number;
  maxRetries: number;
  violationsBeforeClose: number;
  violationWindowMs: number;
  peerQuarantineMs: number;
  /** Replay/duplication window for sealed frame sequence numbers. */
  replayWindow: number;
  maxBundleBytes: number;
  maxDecompressedBytes: number;
  maxCompressionRatio: number;
  maxTransferMs: number;
  maxQrFrames: number;
  /** Largest evidence file accepted over a session. */
  maxBlobBytes: number;
  /** Concurrent incoming blob assemblies per session (memory bound). */
  maxIncomingBlobs: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxFrameBytes: 1024 * 1024,
  maxBatchEvents: 256,
  maxWantIds: 256,
  maxProofEvents: 512,
  maxInFlight: 4,
  maxInFlightBytes: 8 * 1024 * 1024,
  handshakeTimeoutMs: 10_000,
  idleTimeoutMs: 120_000,
  pingIntervalMs: 30_000,
  ackTimeoutMs: 8_000,
  maxRetries: 5,
  violationsBeforeClose: 5,
  violationWindowMs: 60_000,
  peerQuarantineMs: 5 * 60_000,
  replayWindow: 4096,
  maxBundleBytes: 64 * 1024 * 1024,
  maxDecompressedBytes: 256 * 1024 * 1024,
  maxCompressionRatio: 50,
  maxTransferMs: 10 * 60_000,
  maxQrFrames: 2000,
  maxBlobBytes: 25 * 1024 * 1024,
  maxIncomingBlobs: 4,
};

/** WebRTC SCTP messages above ~256 KiB are not portable across browsers. */
export const WEBRTC_MAX_FRAME_BYTES = 256 * 1024;

export function limits(overrides: Partial<Limits> = {}): Limits {
  return { ...DEFAULT_LIMITS, ...overrides };
}
