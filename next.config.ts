import type { NextConfig } from "next";

const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://attendancesystemv2.vercel.app";
const appOrigin = new URL(appUrl);
const appHost = appOrigin.host;
const appHostname = appOrigin.hostname;

/**
 * Extra dev origins (comma separated) that should be allowed to hit the dev
 * server, e.g. an ngrok / cloudflared tunnel URL that changes on every run.
 * Set `ALLOWED_DEV_ORIGINS` in `.env.local` instead of editing this file.
 */
const extraDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const allowedDevOrigins = [
  appHost,
  appHostname,
  "127.0.0.1",
  // Tunnel providers used for testing on a phone / remote device.
  "*.ngrok-free.app",
  "*.ngrok-free.dev",
  "*.ngrok.app",
  "*.ngrok.dev",
  "*.trycloudflare.com",
  ...extraDevOrigins,
];

// ── Phase 4: Content Security Policy + security headers ───────────────────────
//
// Report-Only by default so we can watch the browser console for violations and
// tune the policy WITHOUT breaking Google login, Telegram login, face
// recognition (MediaPipe WASM), or the document-preview iframe.
//
// Flip to enforcement by setting `CSP_ENFORCE=1` in the environment once the
// console is clean. When enforcing, the inline allowances ('unsafe-inline' /
// 'unsafe-eval') should ideally be replaced with a per-request nonce.
const cspEnforce = process.env.CSP_ENFORCE === "1";

const cspDirectives = [
  "default-src 'self'",
  // Next.js bootstrap + MediaPipe/face-api need inline + eval in dev; the
  // Telegram login widget loads from oauth.telegram.org; Vercel Speed Insights
  // loads its script from va.vercel-scripts.com.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://oauth.telegram.org https://va.vercel-scripts.com",
  // The app uses inline style attributes extensively + Google Fonts.
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  // Staff photos may be served from external storage (e.g. Cloudinary).
  "img-src 'self' data: blob: https:",
  // Same-origin API + external services (auth, face, storage).
  "connect-src 'self' https:",
  // The hospital-document preview embeds an external https document.
  "frame-src 'self' https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com https://oauth.telegram.org https://telegram.org",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  {
    key: cspEnforce ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only",
    value: cspDirectives,
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  // HSTS only makes sense once the production domain is served over HTTPS.
  ...(process.env.NODE_ENV === "production"
    ? [{
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      }]
    : []),
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
  async redirects() {
    return [{
      source: "/:path*",
      has: [{ type: "host", value: "attendance-tracking-dkar.vercel.app" }],
      destination: "https://attendancesystemv2.vercel.app/:path*",
      permanent: false,
    },
    {
      source: "/:path*",
      has: [{ type: "host", value: "aa-attendance.vercel.app" }],
      destination: "https://attendancesystemv2.vercel.app/:path*",
      permanent: false,
    }];
  },
  allowedDevOrigins,
  experimental: {
    serverActions: {
      allowedOrigins: [appHost, appHostname, ...extraDevOrigins],
    },
  },
  images: {
    unoptimized: true,
  },
  webpack: (config) => {
    // @vladmandic/face-api's ESM bundle calls require() for optional Node built-ins
    // (fs, crypto, ...) inside try/catch blocks the browser never reaches. Webpack
    // warns it "cannot statically extract" those requires; it is harmless for the
    // browser build, so silence only that specific warning and keep everything else.
    config.ignoreWarnings = [
      ...(config.ignoreWarnings || []),
      { module: /face-api\.esm\.js/, message: /Critical dependency: require function/ },
    ];
    return config;
  },
};

export default nextConfig;
