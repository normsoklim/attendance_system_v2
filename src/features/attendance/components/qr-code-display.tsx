"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { QrCode, RefreshCw, Clock, ScanLine, AlertCircle, Radio } from "lucide-react";
import QRCode from "qrcode";
import { buildAttendanceScanUrl } from "@/features/attendance/utils/scan-url";

export interface QrTokenData {
  token: string;
  category: "check-in" | "check-out";
  eventType: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export interface QrCodeDisplayProps {
  /** Optional initial data to avoid a fetch on mount */
  initialData?: { checkIn: QrTokenData; checkOut: QrTokenData };
}

type Category = "check-in" | "check-out";

const REFRESH_BEFORE_SECONDS = 30;
const TICK_INTERVAL_MS = 1000;

const EVENT_LABELS: Record<string, string> = {
  MORNING_IN: "Morning Check-In",
  LUNCH_OUT: "Lunch Check-Out",
  AFTERNOON_IN: "Afternoon Check-In",
  END_OF_DAY_OUT: "End-of-Day Check-Out",
};

function secondsUntil(expiresAt: string | undefined, now: number): number | null {
  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
}

function formatTime(seconds: number | null) {
  if (seconds === null || seconds === undefined) return "--:--";
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

function QrCard({
  variant,
  data,
  qrDataUrl,
  remaining,
}: {
  variant: Category;
  data: QrTokenData;
  qrDataUrl: string | null;
  remaining: number | null;
}) {
  const isCheckIn = variant === "check-in";
  const label = isCheckIn ? "Check-In" : "Check-Out";
  const scanHint = isCheckIn ? "Scan to check in" : "Scan to check out";
  const total = data.expiresInSeconds || 60;
  const progress =
    remaining === null ? 100 : Math.max(0, Math.min(100, (remaining / total) * 100));
  const isExpiring = remaining !== null && remaining <= REFRESH_BEFORE_SECONDS;

  return (
    <div className={`qrd-card qrd-card--${variant}`}>
      <span className="qrd-card-badge">
        {isCheckIn ? <ScanLine size={14} /> : <LogOutIcon />}
        {label}
      </span>
      <p className="qrd-card-event">
        {EVENT_LABELS[data.eventType] || data.eventType}
      </p>

      <div className="qrd-qr-frame">
        {qrDataUrl ? (
          <Image
            src={qrDataUrl}
            alt={`${label} QR Code`}
            width={240}
            height={240}
            unoptimized
          />
        ) : (
          <div className="qrd-qr-skeleton" aria-hidden="true" />
        )}
      </div>

      <span className="qrd-scan-hint">
        <QrCode size={14} />
        {scanHint}
      </span>

      <div className={`qrd-countdown${isExpiring ? " is-expiring" : ""}`}>
        <Clock size={15} />
        <span>Refreshes in</span>
        <span className="qrd-countdown-time">{formatTime(remaining)}</span>
      </div>
      <div className="qrd-progress" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}

// Small inline icon to avoid importing the whole icon set twice.
function LogOutIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

export function QrCodeDisplay({ initialData }: QrCodeDisplayProps) {
  const [tokens, setTokens] = useState<{
    checkIn: QrTokenData | null;
    checkOut: QrTokenData | null;
  }>({ checkIn: null, checkOut: null });
  const [qrDataUrls, setQrDataUrls] = useState<{
    checkIn: string | null;
    checkOut: string | null;
  }>({ checkIn: null, checkOut: null });
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);

  const refreshingRef = useRef(false);
  const initializedRef = useRef(false);

  const buildScanUrl = useCallback(
    (token: string, category: Category): string =>
      buildAttendanceScanUrl(token, category, window.location.origin),
    [],
  );

  const generateQR = useCallback(
    async (token: string, category: Category): Promise<string> => {
      return QRCode.toDataURL(buildScanUrl(token, category), {
        width: 400,
        margin: 2,
        color: {
          dark: "#0f1e1a",
          light: "#FFFFFF",
        },
      });
    },
    [buildScanUrl],
  );

  const refreshTokens = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);

    try {
      const response = await fetch("/api/v1/attendance/qr/display", {
        cache: "no-store",
      });
      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.checkIn || !data?.checkOut) {
        throw new Error(
          data?.error || data?.message || "Failed to fetch attendance QR codes.",
        );
      }

      const [checkInUrl, checkOutUrl] = await Promise.all([
        generateQR(data.checkIn.token, data.checkIn.category),
        generateQR(data.checkOut.token, data.checkOut.category),
      ]);

      setTokens({ checkIn: data.checkIn, checkOut: data.checkOut });
      setQrDataUrls({ checkIn: checkInUrl, checkOut: checkOutUrl });
      setNow(Date.now());
      setError(null);
    } catch (err) {
      console.error("[qr-code-display] Refresh failed:", err);
      setError(
        err instanceof Error ? err.message : "Failed to refresh attendance QR codes.",
      );
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [generateQR]);

  // Keep the countdowns moving.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Initial load: use server-rendered tokens when available, otherwise fetch.
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    if (!initialData) {
      void refreshTokens();
      return;
    }

    setTokens(initialData);
    setNow(Date.now());
    Promise.all([
      generateQR(initialData.checkIn.token, initialData.checkIn.category),
      generateQR(initialData.checkOut.token, initialData.checkOut.category),
    ])
      .then(([checkInUrl, checkOutUrl]) => {
        setQrDataUrls({ checkIn: checkInUrl, checkOut: checkOutUrl });
      })
      .catch((err) => {
        console.error("[qr-code-display] Could not render initial QR codes:", err);
        setError("Could not render the attendance QR codes.");
      });
  }, [generateQR, initialData, refreshTokens]);

  const remainingCheckIn = secondsUntil(tokens.checkIn?.expiresAt, now);
  const remainingCheckOut = secondsUntil(tokens.checkOut?.expiresAt, now);

  // Refresh shortly before the tokens expire so the displayed QR never dies.
  useEffect(() => {
    if (!tokens.checkIn || !tokens.checkOut) return;
    const soonest = Math.min(
      remainingCheckIn ?? Number.POSITIVE_INFINITY,
      remainingCheckOut ?? Number.POSITIVE_INFINITY,
    );

    if (soonest <= REFRESH_BEFORE_SECONDS) {
      void refreshTokens();
    }
  }, [
    remainingCheckIn,
    remainingCheckOut,
    refreshTokens,
    tokens.checkIn,
    tokens.checkOut,
  ]);

  if (error && (!tokens.checkIn || !tokens.checkOut)) {
    return (
      <div className="qrd-page">
        <div className="qrd-error">
          <AlertCircle size={18} />
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void refreshTokens()}
            className="qrd-error-retry"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!tokens.checkIn || !tokens.checkOut) {
    return (
      <div className="qrd-page">
        <div className="qrd-loading">
          <div className="qrd-loading-spinner" />
          <p>Loading QR codes…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="qrd-page">
      <header className="qrd-header">
        <span className="qrd-badge">
          <QrCode size={14} />
          Attendance Station
        </span>
        <h1 className="qrd-title">Scan to Record Attendance</h1>
        <p className="qrd-sub">
          Display this screen at the scanning station. Employees scan the QR code
          that matches their attendance action.
        </p>
        <span className="qrd-live">
          <Radio size={14} />
          Live · codes refresh automatically
        </span>
      </header>

      {error && (
        <div className="qrd-error">
          <AlertCircle size={18} />
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void refreshTokens()}
            className="qrd-error-retry"
          >
            Retry
          </button>
        </div>
      )}

      <div className="qrd-cards">
        <QrCard
          variant="check-in"
          data={tokens.checkIn}
          qrDataUrl={qrDataUrls.checkIn}
          remaining={remainingCheckIn}
        />
        <QrCard
          variant="check-out"
          data={tokens.checkOut}
          qrDataUrl={qrDataUrls.checkOut}
          remaining={remainingCheckOut}
        />
      </div>

      <footer className="qrd-footer">
        <button
          type="button"
          onClick={() => void refreshTokens()}
          className="qrd-refresh-btn"
          disabled={refreshing}
        >
          <RefreshCw size={16} className={refreshing ? "qrd-refresh-spin" : undefined} />
          {refreshing ? "Refreshing…" : "Refresh QR codes"}
        </button>
        <p className="qrd-note">
          <Clock size={13} />
          QR codes auto-refresh {REFRESH_BEFORE_SECONDS} seconds before expiry
        </p>
      </footer>
    </div>
  );
}
