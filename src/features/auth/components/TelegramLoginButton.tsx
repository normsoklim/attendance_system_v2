"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/app/lib/language-context";

type TelegramAuthResult = {
  id_token?: string;
  error?: string;
  user?: Record<string, unknown>;
  [key: string]: unknown;
};

declare global {
  interface Window {
    Telegram?: {
      Login?: {
        init: (
          options: { client_id: string; request_access?: string[]; lang?: string },
          callback?: (result: TelegramAuthResult) => void,
        ) => void;
        open: (callback?: (result: TelegramAuthResult) => void) => void;
      };
    };
  }
}

type AuthMode = "login" | "register";

/**
 * "Sign In with Telegram" button using the current Telegram Login widget
 * (`https://oauth.telegram.org/js/telegram-login.js`).
 *
 * IMPORTANT — why we initialise programmatically instead of using the
 * `data-onauth="onTelegramAuth(data)"` attribute:
 *
 * The widget's `data-onauth` path evaluates that string with
 * `new Function('data', onauth)(result)`. `new Function` is blocked by our
 * production Content-Security-Policy (`script-src` in `src/proxy.ts` has no
 * `'unsafe-eval'` outside development), so after the user confirmed the login
 * in Telegram the widget threw, swallowed the error, and nothing happened —
 * the popup closed and the page stayed on /login with no feedback.
 *
 * Calling `Telegram.Login.init(options, callback)` with a real function
 * avoids eval entirely: the widget stores the callback and invokes it
 * directly when the popup (or the in-app WebView flow) returns a result.
 * For the same reason the <Script> tag carries NO `data-client-id` /
 * `data-onauth` attributes — otherwise the widget's auto-init would run on
 * DOMContentLoaded and could overwrite our callback with `null`.
 *
 * Config (public env vars, read by the browser):
 *   NEXT_PUBLIC_TELEGRAM_CLIENT_ID  – the bot id (numeric) from @BotFather.
 *   NEXT_PUBLIC_APP_URL             – fallback base URL for the callback URL.
 */
export default function TelegramLoginButton({
  className,
  mode = "login",
  role = "",
}: { className?: string; mode?: AuthMode; role?: "" | "staff" | "intern" }) {
  const { t } = useLanguage();
  const clientId = process.env.NEXT_PUBLIC_TELEGRAM_CLIENT_ID;
  const configuredAppUrl = process.env.NEXT_PUBLIC_APP_URL || "";
  const [failed, setFailed] = useState(false);

  // Latest self-registration role, read by the (stable) auth callback so we
  // never have to re-initialise the widget when the role select changes.
  const roleRef = useRef(role);
  useEffect(() => {
    roleRef.current = role;
  }, [role]);
  const initializedRef = useRef(false);

  // Resolve the callback URL at auth time. Prefer the host the page is
  // actually served from (window.location.origin) so the callback always
  // matches the current deployment and never a stale build-time value baked
  // into the bundle. Fall back to NEXT_PUBLIC_APP_URL when origin is missing.
  const resolveAuthUrl = useCallback(() => {
    const origin =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : configuredAppUrl.replace(/\/$/, "");
    return origin ? `${origin}/api/v1/auth/telegram/callback` : "";
  }, [configuredAppUrl]);

  // Receives the signed auth payload from the Telegram widget. The current
  // widget returns `{ id_token, user }`, or `{ error }` (e.g. "popup_closed"
  // when the user dismisses the popup — that one is not a failure worth
  // surfacing). Forward the token to our callback route, which verifies it
  // (id_token or legacy hash) and signs the user in.
  const handleAuthResult = useCallback(
    (data: TelegramAuthResult) => {
      if (!data || data.error) {
        if (data?.error && data.error !== "popup_closed") {
          console.error("[telegram] sign-in failed:", data.error);
          setFailed(true);
        }
        return;
      }
      setFailed(false);
      const idToken = data.id_token;
      const params = new URLSearchParams();
      if (typeof idToken === "string" && idToken) {
        params.set("id_token", idToken);
      } else {
        Object.entries(data).forEach(([key, value]) => {
          if (value !== null && value !== undefined && typeof value !== "object") {
            params.set(key, String(value));
          }
        });
      }
      // Carry the chosen self-registration role (if any) so a brand-new
      // Telegram user is created with that role. The callback excludes this
      // param from the legacy hash check-string.
      if (roleRef.current) {
        params.set("role", roleRef.current);
      }
      const authUrl = resolveAuthUrl();
      if (authUrl) {
        window.location.href = `${authUrl}?${params.toString()}`;
      } else {
        setFailed(true);
      }
    },
    [resolveAuthUrl],
  );

  // Initialise the widget with a real function callback (no eval — see the
  // component docblock). Safe to call repeatedly: `init` just stores the
  // options/callback and styles any `.tg-auth-button` elements present.
  const initWidget = useCallback(() => {
    if (!clientId || typeof window === "undefined") return;
    const login = window.Telegram?.Login;
    if (!login?.init) return;
    try {
      login.init(
        { client_id: clientId, request_access: ["write"] },
        handleAuthResult,
      );
      initializedRef.current = true;
    } catch (error) {
      console.error("[telegram] Telegram.Login.init failed:", error);
    }
  }, [clientId, handleAuthResult]);

  // If the script was already loaded (cached / remount), initialise now
  // instead of waiting for onLoad/onReady.
  useEffect(() => {
    initWidget();
  }, [initWidget]);

  // If configuration is missing, render nothing (feature disabled).
  if (!clientId || (!configuredAppUrl && typeof window === "undefined")) return null;

  const buttonText = mode === "register" ? t("login.signUpWithTelegram") : t("login.signInWithTelegram");

  return (
    <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center" }}>
      <Script
        src="https://oauth.telegram.org/js/telegram-login.js?6"
        strategy="afterInteractive"
        onLoad={initWidget}
        onReady={initWidget}
      />
      <button
        type="button"
        className={`tg-auth-button${className ? ` ${className}` : ""}`}
        // The widget opens the popup from a document-level click handler for
        // `.tg-auth-button` elements. If the user somehow clicks before the
        // script finished initialising, initialise here — the widget's
        // handler runs right after this one (bubbling) and opens the popup.
        onClick={() => {
          if (!initializedRef.current) initWidget();
        }}
        style={{
          minHeight: "2.75rem",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "0.5rem",
          width: "100%",
          borderRadius: "12px",
          border: "none",
          background: "linear-gradient(135deg, #1d93d2, #229ED9)",
          color: "#ffffff",
          fontSize: "0.95rem",
          fontWeight: 700,
          cursor: "pointer",
          transition: "all 150ms ease",
          boxShadow: "0 4px 12px rgba(34, 158, 217, 0.3)",
        }}
      >
        {buttonText}
      </button>
      {failed && (
        <p
          role="alert"
          style={{
            margin: "0.5rem 0 0",
            color: "var(--academy)",
            fontSize: "0.82rem",
            textAlign: "center",
          }}
        >
          {t("login.telegramFailed")}
        </p>
      )}
    </div>
  );
}
