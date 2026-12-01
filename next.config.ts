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

const nextConfig: NextConfig = {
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
