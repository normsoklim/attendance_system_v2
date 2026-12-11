import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const SESSION_COOKIE_KEY = "ann_attendance_session";

// Header used to hand the per-request CSP nonce to the root layout so the
// inline theme-bootstrap <script> can be tagged with the same nonce.
export const CSP_NONCE_HEADER = "x-csp-nonce";

function hasSession(request: NextRequest): boolean {
  const cookie = request.cookies.get(SESSION_COOKIE_KEY);
  return Boolean(cookie && cookie.value);
}

/**
 * Build the Content-Security-Policy string for a single request.
 *
 * A fresh, cryptographically-random nonce is generated per request and used in
 * `script-src` instead of `'unsafe-inline'`. This blocks injected inline
 * scripts (the primary XSS vector) while still allowing the first-party inline
 * bootstrap script (which is tagged with the nonce in layout.tsx) and Next.js's
 * own nonce-aware bootstrap.
 *
 * `'unsafe-eval'` is kept only in development (Next.js dev + MediaPipe/face-api
 * rely on it). In production we drop it and rely on the nonce.
 */
function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV !== "production";

  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    // Next.js dev runtime + MediaPipe/face-api need eval in development only.
    ...(isDev ? ["'unsafe-eval'"] : []),
    // MediaPipe / TFLite compile WebAssembly at runtime. Modern browsers require
    // 'wasm-unsafe-eval' in script-src to allow WASM instantiation (this is NOT
    // covered by 'unsafe-eval'), so it must be present in every environment or
    // face detection / liveness breaks.
    "'wasm-unsafe-eval'",
    // Telegram login widget + Vercel Speed Insights.
    "https://oauth.telegram.org",
    "https://va.vercel-scripts.com",
  ].join(" ");

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    // MediaPipe / face-api may spawn blob: workers; without this they fall back
    // to default-src ('self') and the worker fails to load.
    "worker-src 'self' blob:",
    // The app uses inline style attributes + Google Fonts extensively; styles
    // are not the primary XSS vector so 'unsafe-inline' is retained here.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    // Staff photos may be served from external storage (e.g. Cloudinary).
    "img-src 'self' data: blob: https:",
    // Same-origin API + external services (auth, face, storage).
    // In dev, Next.js HMR uses a WebSocket (ws://localhost:3000/_next/webpack-hmr).
    // `https:` does NOT cover `ws:`/`wss:`, and Firefox reports a CSP-blocked
    // socket as "can't establish a connection to the server at ws://…", so the
    // dev websocket schemes/hosts must be listed explicitly. Production keeps
    // the strict https-only policy (no HMR there).
    isDev
      ? "connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws: wss: ws://localhost:* ws://127.0.0.1:* wss://localhost:* wss://127.0.0.1:*"
      : "connect-src 'self' https: wss:",
    // Hospital-document preview embeds an external https document.
    "frame-src 'self' https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com https://oauth.telegram.org https://telegram.org",
    "frame-ancestors 'none'",
    // Only upgrade in production: in dev (plain http://localhost) this directive
    // rewrites ws://…/webpack-hmr to wss://…, which the http dev server cannot
    // answer, breaking HMR in Firefox/Chrome.
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ];

  return directives.join("; ");
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Skip API routes and static files — they don't render HTML and don't need
  // the nonce. Static assets are already locked down by the headers in
  // next.config.ts.
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/")) {
    return NextResponse.next();
  }

  const isAuthenticated = hasSession(request);

  // Login: if already authenticated, go to dashboard
  if (pathname === "/login") {
    if (isAuthenticated) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
    return withCsp(request);
  }

  // Dashboard routes: require authentication
  if (pathname.startsWith("/dashboard")) {
    if (!isAuthenticated) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
    return withCsp(request);
  }

  return withCsp(request);
}

/**
 * Attach a nonce-based CSP header to the response and forward the nonce to the
 * app via a request header so server components can read it.
 */
function withCsp(request: NextRequest): NextResponse {
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const csp = buildCsp(nonce);

  // Forward the nonce to the rendered page via the request headers.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(CSP_NONCE_HEADER, nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder files
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\..*$).*)",
  ],
};
