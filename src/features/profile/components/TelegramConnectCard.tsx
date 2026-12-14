// src/features/profile/components/TelegramConnectCard.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { Send, CheckCircle2, AlertTriangle, Loader2, Unplug } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import { formatDateDisplay } from "@/lib/format/dates";
import { isSafeDeepLink } from "@/shared/security/safe-url";

type ConnectionStatus = {
  connected: boolean;
  chatId?: string | null;
  username?: string | null;
  linkedAt?: string | null;
  reviewNeeded?: boolean;
  botUsername?: string | null;
};

/**
 * Phase 1 — Telegram Notifications card shown on the profile page.
 *
 * Lets an employee connect their Telegram account with a one-time deep link so
 * the reminder scheduler can send them private attendance reminders.
 */
export default function TelegramConnectCard() {
  const { t } = useLanguage();
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deepLink, setDeepLink] = useState("");
  const [error, setError] = useState("");

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/telegram/connect", { cache: "no-store" });
      const data = await res.json();
      if (res.ok) setStatus(data);
      else setError(data.message || t("notif.errLoadTelegram"));
    } catch {
      setError(t("notif.errLoadTelegram"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function connect() {
    setBusy(true);
    setError("");
    setDeepLink("");
    try {
      const res = await fetch("/api/v1/telegram/connect", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || t("notif.errGenerateTelegram"));
        return;
      }
      setDeepLink(data.deepLink);
    } catch {
      setError(t("notif.errGenerateTelegram"));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/v1/telegram/connect", { method: "DELETE" });
      if (res.ok) {
        setDeepLink("");
        await loadStatus();
      } else {
        setError(t("notif.errDisconnectTelegram"));
      }
    } catch {
      setError(t("notif.errDisconnectTelegram"));
    } finally {
      setBusy(false);
    }
  }

  // Poll for the connection to complete while a deep link is showing.
  useEffect(() => {
    if (!deepLink) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch("/api/v1/telegram/connect", { cache: "no-store" });
        const data = await res.json();
        if (res.ok && data.connected) {
          setStatus(data);
          setDeepLink("");
        }
      } catch {
        // ignore transient polling errors
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [deepLink]);

  return (
    <div className="card profile-card" style={{ display: "grid", gap: "0.75rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
        <span
          style={{
            display: "grid",
            placeItems: "center",
            width: 40,
            height: 40,
            borderRadius: 12,
            background: "linear-gradient(135deg, #1d93d2, #229ED9)",
            color: "#fff",
            flexShrink: 0,
          }}
        >
          <Send size={20} />
        </span>
        <div style={{ minWidth: 0, flex: "1 1 10rem" }}>
          <p className="item-title" style={{ fontSize: "1.05rem" }}>
            {t("notif.telegramTitle")}
          </p>
          <p className="muted" style={{ fontSize: "0.85rem" }}>
            {t("notif.telegramSubtitle")}
          </p>
        </div>
        <div style={{ marginLeft: "auto" }}>
          {loading ? (
            <Loader2 size={18} className="spin" />
          ) : status?.connected ? (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                padding: "0.3rem 0.7rem",
                borderRadius: 999,
                fontSize: "0.78rem",
                fontWeight: 700,
                color: "#228822",
                background: "var(--surface-2)",
                border: "1px solid #228822",
              }}
            >
              <CheckCircle2 size={14} /> {t("notif.connected")}
            </span>
          ) : (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                padding: "0.3rem 0.7rem",
                borderRadius: 999,
                fontSize: "0.78rem",
                fontWeight: 700,
                color: "#9ca3af",
                background: "var(--surface-2)",
                border: "1px solid #9ca3af",
              }}
            >
              {t("notif.notConnected")}
            </span>
          )}
        </div>
      </div>

      {status?.connected && (
        <p className="muted" style={{ fontSize: "0.85rem", margin: 0 }}>
          {status.username ? `@${status.username} · ` : ""}
          {t("notif.linked")}{" "}
          {status.linkedAt ? formatDateDisplay(status.linkedAt) : t("notif.recently")}.
        </p>
      )}

      {status?.reviewNeeded && (
        <div
          className="alert-box"
          style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
        >
          <AlertTriangle size={16} /> {t("notif.telegramReviewNeeded")}
        </div>
      )}

      {isSafeDeepLink(deepLink) ? (
        <div style={{ display: "grid", gap: "0.5rem" }}>
          <p style={{ margin: 0, fontSize: "0.9rem" }}>
            {t("notif.telegramStep")} <b>{t("notif.start")}</b>:
          </p>
          <a
            href={deepLink}
            target="_blank"
            rel="noopener noreferrer"
            className="btn"
            style={{ justifyContent: "center" }}
          >
            <Send size={16} /> {t("notif.openTelegramConnect")}
          </a>
          <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
            {t("notif.waitingConfirmation")}
          </p>
        </div>
      ) : status?.connected ? (
        <button
          className="btn secondary"
          type="button"
          onClick={disconnect}
          disabled={busy}
          style={{ justifyContent: "center" }}
        >
          <Unplug size={16} /> {t("notif.disconnectTelegram")}
        </button>
      ) : (
        <button
          className="btn"
          type="button"
          onClick={connect}
          disabled={busy}
          style={{ justifyContent: "center" }}
        >
          {busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
          {t("notif.connectTelegram")}
        </button>
      )}

      {error && <div className="alert-box">{error}</div>}
    </div>
  );
}
