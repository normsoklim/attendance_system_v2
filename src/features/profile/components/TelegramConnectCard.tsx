// src/features/profile/components/TelegramConnectCard.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { Send, CheckCircle2, AlertTriangle, Loader2, Unplug } from "lucide-react";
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
      else setError(data.message || "Could not load Telegram status.");
    } catch {
      setError("Could not load Telegram status.");
    } finally {
      setLoading(false);
    }
  }, []);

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
        setError(data.message || "Could not generate the connection link.");
        return;
      }
      setDeepLink(data.deepLink);
    } catch {
      setError("Could not generate the connection link.");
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
        setError("Could not disconnect Telegram.");
      }
    } catch {
      setError("Could not disconnect Telegram.");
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
            Telegram Notifications
          </p>
          <p className="muted" style={{ fontSize: "0.85rem" }}>
            Receive private reminders when you miss a check-in or check-out.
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
              <CheckCircle2 size={14} /> Connected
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
              Not connected
            </span>
          )}
        </div>
      </div>

      {status?.connected && (
        <p className="muted" style={{ fontSize: "0.85rem", margin: 0 }}>
          {status.username ? `@${status.username} · ` : ""}
          Linked {status.linkedAt ? formatDateDisplay(status.linkedAt) : "recently"}.
        </p>
      )}

      {status?.reviewNeeded && (
        <div
          className="alert-box"
          style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
        >
          <AlertTriangle size={16} /> Your connection needs review. Please reconnect.
        </div>
      )}

      {isSafeDeepLink(deepLink) ? (
        <div style={{ display: "grid", gap: "0.5rem" }}>
          <p style={{ margin: 0, fontSize: "0.9rem" }}>
            1. Open this link in Telegram and press <b>Start</b>:
          </p>
          <a
            href={deepLink}
            target="_blank"
            rel="noopener noreferrer"
            className="btn"
            style={{ justifyContent: "center" }}
          >
            <Send size={16} /> Open Telegram & Connect
          </a>
          <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
            Waiting for confirmation… this page updates automatically once connected.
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
          <Unplug size={16} /> Disconnect Telegram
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
          Connect Telegram
        </button>
      )}

      {error && <div className="alert-box">{error}</div>}
    </div>
  );
}