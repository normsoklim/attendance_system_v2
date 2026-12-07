// src/features/profile/components/TeamsConnectCard.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  MessagesSquare,
  Unplug,
} from "lucide-react";
import { formatDateDisplay } from "@/lib/format/dates";
import { isSafeDeepLink } from "@/shared/security/safe-url";

type ConnectionStatus = {
  connected: boolean;
  configured: boolean;
  enabled?: boolean;
  conversationId?: string | null;
  linkedAt?: string | null;
  reviewNeeded?: boolean;
  remindersEnabled?: boolean;
  botChatLink?: string | null;
};

/**
 * Microsoft Teams Notifications card shown on the profile page.
 *
 * Lets an employee connect their Teams account with a one-time deep link so the
 * reminder scheduler can send them private attendance reminders and one-tap
 * check-in / check-out cards.
 */
export default function TeamsConnectCard() {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deepLink, setDeepLink] = useState("");
  const [connectCommand, setConnectCommand] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/teams/connect", { cache: "no-store" });
      const data = await res.json();
      if (res.ok) setStatus(data);
      else setError(data.message || "Could not load Microsoft Teams status.");
    } catch {
      setError("Could not load Microsoft Teams status.");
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
    setConnectCommand("");
    setCopied(false);
    try {
      const res = await fetch("/api/v1/teams/connect", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Could not generate the Microsoft Teams link.");
        return;
      }
      setDeepLink(data.deepLink || "");
      setConnectCommand(data.token ? `/start ${data.token}` : "");
    } catch {
      setError("Could not generate the Microsoft Teams link.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/v1/teams/connect", { method: "DELETE" });
      if (res.ok) {
        setDeepLink("");
        setConnectCommand("");
        await loadStatus();
      } else {
        setError("Could not disconnect Microsoft Teams.");
      }
    } catch {
      setError("Could not disconnect Microsoft Teams.");
    } finally {
      setBusy(false);
    }
  }

  async function copyCommand() {
    if (!connectCommand) return;
    try {
      await navigator.clipboard.writeText(connectCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy. Select the command and copy it manually.");
    }
  }

  // Poll for the connection to complete while a deep link is showing.
  useEffect(() => {
    if (!deepLink) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch("/api/v1/teams/connect", { cache: "no-store" });
        const data = await res.json();
        if (res.ok && data.connected) {
          setStatus(data);
          setDeepLink("");
          setConnectCommand("");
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
            background: "linear-gradient(135deg, #6264A7, #7B83EB)",
            color: "#fff",
            flexShrink: 0,
          }}
        >
          <MessagesSquare size={20} />
        </span>
        <div style={{ minWidth: 0, flex: "1 1 10rem" }}>
          <p className="item-title" style={{ fontSize: "1.05rem" }}>
            Microsoft Teams Notifications
          </p>
          <p className="muted" style={{ fontSize: "0.85rem" }}>
            Receive private reminders and one-tap attendance cards in Teams.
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
          Linked {status.linkedAt ? formatDateDisplay(status.linkedAt) : "recently"}.
        </p>
      )}

      {status?.reviewNeeded && (
        <div
          className="alert-box"
          style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
        >
          <AlertTriangle size={16} /> Your Teams connection needs review. Please reconnect.
        </div>
      )}

      {!status?.configured && !loading ? (
        <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
          Microsoft Teams is not configured on this server yet. An administrator must add
          the bot credentials and enable TEAMS_ENABLED.
        </p>
      ) : status?.enabled === false && !loading ? (
        <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
          Microsoft Teams notifications are currently disabled by an administrator.
        </p>
      ) : isSafeDeepLink(deepLink) ? (
        <div style={{ display: "grid", gap: "0.5rem" }}>
          <p style={{ margin: 0, fontSize: "0.9rem" }}>
            1. Open this link in Microsoft Teams. 2. Press <b>Send</b> to connect:
          </p>
          <a
            href={deepLink}
            target="_blank"
            rel="noopener noreferrer"
            className="btn"
            style={{ justifyContent: "center" }}
          >
            <MessagesSquare size={16} /> Open Teams &amp; Connect
          </a>

          {connectCommand && (
            <div style={{ display: "grid", gap: "0.35rem" }}>
              <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
                If the command is not pre-filled, send this to the bot:
              </p>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  padding: "0.55rem 0.7rem",
                  borderRadius: 10,
                  background: "var(--surface-2)",
                  border: "1px solid var(--border)",
                  fontFamily: "monospace",
                  fontSize: "0.78rem",
                  overflowWrap: "anywhere",
                }}
              >
                <span style={{ flex: 1 }}>{connectCommand}</span>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={copyCommand}
                  style={{ padding: "0.3rem 0.55rem" }}
                  aria-label="Copy connect command"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
            </div>
          )}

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
          <Unplug size={16} /> Disconnect Microsoft Teams
        </button>
      ) : (
        <button
          className="btn"
          type="button"
          onClick={connect}
          disabled={busy || !status?.configured}
          style={{ justifyContent: "center" }}
        >
          {busy ? <Loader2 size={16} className="spin" /> : <MessagesSquare size={16} />}
          Connect Microsoft Teams
        </button>
      )}

      {error && <div className="alert-box">{error}</div>}
    </div>
  );
}
