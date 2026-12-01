/** Typed TimeMachine errors. Nothing is swallowed: callers see the code and decide. */
export type TimeMachineErrorCode =
  | "UnknownEvent"
  | "InvalidCut"
  | "InvalidOverride"
  | "InvalidWorkspace"
  | "LedgerWriteAttempt"
  | "StoreFailure";

export class TimeMachineError extends Error {
  override readonly name = "TimeMachineError";
  constructor(
    readonly code: TimeMachineErrorCode,
    message: string,
  ) {
    super(message);
  }
}
