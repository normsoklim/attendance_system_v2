// src/server/logging/logger.ts
//
// Centralized structured application logger (Phase 9).
//
// - Uses Pino for structured JSON logs on the server.
// - Level is controlled by LOG_LEVEL (default "info").
// - Emits JSON so Vercel/Neon log drains can parse it.
// - Never log secrets: callers must pass safe fields only (the security logger
//   in ./security-logger.ts adds redaction for security events).
import "server-only";
import pino from "pino";

const level = process.env.LOG_LEVEL || "info";

export const logger = pino({
  level,
  // Do not let Pino's default serializers emit error stacks with secrets.
  serializers: {
    err: (e: unknown) => {
      if (e instanceof Error) return { type: e.name, message: e.message };
      return e;
    },
  },
});

export type Logger = typeof logger;