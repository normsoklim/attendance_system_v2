"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { QrCode, ScanLine, AlertCircle, Radio, Infinity as InfinityIcon, Download } from "lucide-react";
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

const EVENT_LABELS: Record<string, string> = {
  MORNING_IN: "Morning Check-In",
  LUNCH_OUT: "Lunch Check-Out",
  AFTERNOON_IN: "Afternoon Check-In",
  END_OF_DAY_OUT: "End-of-Day Check-Out",
};

function QrCard({
  variant,
  data,
  qrDataUrl,
}: {
  variant: Category;
  data: QrTokenData;
  qrDataUrl: string | null;
}) {
  const isCheckIn = variant === "check-in";
  const label = isCheckIn ? "Check-In" : "Check-Out";
  const scanHint = isCheckIn ? "Scan to check in" : "Scan to check out";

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

      <div className="qrd-countdown">
        <InfinityIcon size={15} />
        <span>Permanent · never expires</span>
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

  // Load the (permanent) tokens once. The QR codes never change, so there is
  // no auto-refresh / countdown — the same two codes are shown forever.
  const loadTokens = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;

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
      setError(null);
    } catch (err) {
      console.error("[qr-code-display] Load failed:", err);
      setError(
        err instanceof Error ? err.message : "Failed to load attendance QR codes.",
      );
    } finally {
      refreshingRef.current = false;
    }
  }, [generateQR]);

  // Initial load: use server-rendered tokens when available, otherwise fetch.
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    if (!initialData) {
      void loadTokens();
      return;
    }

    setTokens(initialData);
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
  }, [generateQR, initialData, loadTokens]);

  const handleDownload = useCallback(async () => {
    const checkInUrl = qrDataUrls.checkIn;
    const checkOutUrl = qrDataUrls.checkOut;
    if (!checkInUrl && !checkOutUrl) return;

    // Load both QR images
    const loadImage = (src: string): Promise<HTMLImageElement> =>
      new Promise((resolve, reject) => {
        const img = new window.Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
      });

    const images = await Promise.all(
      [
        checkInUrl ? loadImage(checkInUrl) : Promise.resolve(null),
        checkOutUrl ? loadImage(checkOutUrl) : Promise.resolve(null),
      ],
    );

    // Draw both QR codes side-by-side onto one canvas so a single
    // download always contains BOTH codes (browsers block multi-downloads).
    const size = 512;
    const gap = 48;
    const padding = 48;
    const count = images.filter(Boolean).length;
    const canvas = document.createElement("canvas");
    canvas.width = padding * 2 + size * count + gap * (count - 1);
    canvas.height = padding * 2 + size;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;

    let x = padding;
    images.forEach((img) => {
      if (!img) return;
      ctx.drawImage(img, x, padding, size, size);
      x += size + gap;
    });

    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = "attendance-qr-codes.png";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, [qrDataUrls]);

  if (error && (!tokens.checkIn || !tokens.checkOut)) {
    return (
      <div className="qrd-page">
        <div className="qrd-error">
          <AlertCircle size={18} />
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadTokens()}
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
          Live · permanent QR codes
        </span>
        <button
          type="button"
          onClick={handleDownload}
          className="qrd-print-btn"
          title="Download QR codes"
        >
          <span className="qrd-print-btn-icon">
            <Download size={16} />
          </span>
          <span className="qrd-print-btn-label">Download QR</span>
        </button>
      </header>

      {error && (
        <div className="qrd-error">
          <AlertCircle size={18} />
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadTokens()}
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
        />
        <QrCard
          variant="check-out"
          data={tokens.checkOut}
          qrDataUrl={qrDataUrls.checkOut}
        />
      </div>

      <footer className="qrd-footer">
        <p className="qrd-note">
          <InfinityIcon size={13} />
          These two QR codes are permanent and never expire
        </p>
      </footer>
    </div>
  );
}
