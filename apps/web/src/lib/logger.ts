import pino, { type Logger } from "pino";
import { getEnv } from "./env";

const REDACT_PATHS = [
  "password",
  "*.password",
  "token",
  "*.token",
  "authorization",
  "*.authorization",
  "headers.authorization",
  "headers.cookie",
  "secret",
  "*.secret",
];

let root: Logger | undefined;

/** Structured JSON logger with secret redaction. Created lazily so env is validated on first use. */
export function getLogger(module?: string): Logger {
  root ??= pino({
    level: getEnv().GR_LOG_LEVEL,
    base: { service: getEnv().GR_SERVICE_NAME, profile: getEnv().GR_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  });
  return module ? root.child({ module }) : root;
}
