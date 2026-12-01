"use client";

import Script from "next/script";
import { useEffect } from "react";
import { useLanguage } from "@/app/lib/language-context";

declare global {
  interface Window {
    /** Receives the signed auth payload from the Telegram login widget. */
    onTelegramAuth?: (data: Record<string, unknown>) => void;
  }
}

type AuthMode = "login" | "register";

/**
 * "Sign In with Telegram" button using the current Telegram Login widget
 * (`https://oauth.telegram.org/js/telegram-login.js`).
 *
 * The widget binds to any element with the `tg-auth-button` class. When the user
 * authorises, it evaluates `data-onauth` with the signed `data` payload in scope;
 * we forward that payload to our callback route, which verifies it (id_token or
 * legacy hash) and signs the user in.
 *
 * Config (public env vars, read by the browser):
 *   NEXT_PUBLIC_TELEGRAM_CLIENT_ID  – the bot id (numeric) from @BotFather.
 *   NEXT_PUBLIC_APP_URL             – base URL used to build the callback URL.
 */
export default function TelegramLoginButton({
  className,
  mode = "login",
  role = "",
}: { className?: string; mode?: AuthMode; role?: "" | "staff" | "intern" }) {
  const { t } = useLanguage();
  const clientId = process.env.NEXT_PUBLIC_TELEGRAM_CLIENT_ID;
  const configuredAppUrl = process.env.NEXT_PUBLIC_APP_URL || "";

  // Resolve the callback URL at click time. Prefer the host the page is actually
  // served from (window.location.origin) so the callback always matches the
  // current deployment and never a stale build-time value baked into the bundle.
  // Fall back to NEXT_PUBLIC_APP_URL when running server-side / origin missing.
  const resolveAuthUrl = () => {
    const origin =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : configuredAppUrl.replace(/\/$/, "");
    return origin ? `${origin}/api/v1/auth/telegram/callback` : "";
  };

  // Expose the global handler the widget calls via data-onauth. Defined on mount
  // so it exists before the user can click the button.
  useEffect(() => {
    window.onTelegramAuth = (data) => {
      // The current widget returns a signed `id_token` (JWT) plus a `user`
      // object. Forward only the token; the callback verifies it. Fall back to
      // forwarding primitive fields for the legacy widget format.
      const idToken = data?.id_token;
      const params = new URLSearchParams();
      if (typeof idToken === "string" && idToken) {
        params.set("id_token", idToken);
      } else {
        Object.entries(data || {}).forEach(([key, value]) => {
          if (value !== null && value !== undefined && typeof value !== "object") {
            params.set(key, String(value));
          }
        });
      }
      // Carry the chosen self-registration role (if any) so a brand-new Telegram
      // user is created with that role.
      if (role) {
        params.set("role", role);
      }
      const authUrl = resolveAuthUrl();
      if (authUrl) {
        window.location.href = `${authUrl}?${params.toString()}`;
      }
    };
    return () => {
      delete window.onTelegramAuth;
    };
  }, [configuredAppUrl, role]);

  // If configuration is missing, render nothing (feature disabled).
  if (!clientId || (!configuredAppUrl && typeof window === "undefined")) return null;

  const buttonText = mode === "register" ? t("login.signUpWithTelegram") : t("login.signInWithTelegram");

  return (
    <div style={{ width: "100%", display: "flex", justifyContent: "center" }}>
      <Script
        src="https://oauth.telegram.org/js/telegram-login.js?6"
        strategy="afterInteractive"
        data-client-id={clientId}
        data-onauth="onTelegramAuth(data)"
        data-request-access="write"
      />
      <button
        type="button"
        className={`tg-auth-button${className ? ` ${className}` : ""}`}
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
    </div>
  );
}