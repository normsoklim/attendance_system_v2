"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { QrCode, ScanLine, AlertCircle, Radio, Infinity as InfinityIcon, Download, ArrowRight, ArrowLeft } from "lucide-react";
import QRCode from "qrcode";
import { buildAttendanceScanUrl } from "@/features/attendance/utils/scan-url";
import { canvasToPngBlob, drawQrPoster, QR_POSTER_H, QR_POSTER_W, sharePngFile } from "@/features/attendance/utils/qrPosterBackground";
import { QrPosterPreview } from "@/features/attendance/components/qr-poster-preview";

export interface QrTokenData {
  token: string;
  category: "check-in" | "check-out";
  eventType: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export interface QrUser {
  id: string;
  name: string;
  role: string;
  department: string;
  photoUrl?: string;
  email?: string;
  phone?: string;
}

export interface QrCodeDisplayProps {
  /** Optional initial data to avoid a fetch on mount */
  initialData?: { checkIn: QrTokenData; checkOut: QrTokenData };
  /**
   * Preferred origin (scheme + host) to embed inside the QR codes, e.g.
   * "https://attendancesystemv2.vercel.app". When set, the QR always points
   * at this host instead of the display station's live origin — so a QR
   * downloaded on a localhost dev machine still scans against production.
   */
  preferredOrigin?: string;
  /** All registered staff users to display on the QR display station. */
  users?: QrUser[];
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

/** Single staff member card shown in the "All users" list on the QR display. */
function QrUserCard({ user }: { user: QrUser }) {
  const initials = user.name
    .split(" ")
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="qrd-user-card">
      <div className="qrd-user-avatar">
        {user.photoUrl ? (
          <img src={user.photoUrl} alt={user.name} className="qrd-user-avatar-img" />
        ) : (
          <span className="qrd-user-avatar-initials">{initials}</span>
        )}
      </div>
      <div className="qrd-user-info">
        <p className="qrd-user-name">{user.name}</p>
        <p className="qrd-user-meta">
          {user.department} · {user.role}
        </p>
      </div>
    </div>
  );
}

export function QrCodeDisplay({ initialData, preferredOrigin, users: usersProp }: QrCodeDisplayProps) {
  const [tokens, setTokens] = useState<{
    checkIn: QrTokenData | null;
    checkOut: QrTokenData | null;
  }>({ checkIn: null, checkOut: null });
  const [qrDataUrls, setQrDataUrls] = useState<{
    checkIn: string | null;
    checkOut: string | null;
  }>({ checkIn: null, checkOut: null });
  const [users, setUsers] = useState<QrUser[]>(usersProp ?? []);
  const [error, setError] = useState<string | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  // Mobile fallback: poster blob shown in a preview with a real download link
  // (programmatic anchor clicks after async work are blocked on mobile).
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null);

  const refreshingRef = useRef(false);
  const initializedRef = useRef(false);

  const buildScanUrl = useCallback(
    (token: string, category: Category): string => {
      // Prefer the configured public origin (e.g. production URL) so a QR
      // downloaded on a localhost dev machine still scans against production.
      const origin =
        preferredOrigin?.trim() ||
        (typeof window !== "undefined" ? window.location.origin : undefined);
      return buildAttendanceScanUrl(token, category, origin);
    },
    [preferredOrigin],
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

    // Load users from the API when not provided via props (client-side refresh).
    if (!usersProp || usersProp.length === 0) {
      void fetch("/api/v1/attendance/qr/display", { cache: "no-store" })
        .then(async (res) => {
          if (!res.ok) throw new Error("Failed to fetch users.");
          return res.json();
        })
        .then((data) => {
          if (data?.users) setUsers(data.users);
        })
        .catch((err) => {
          console.error("[qr-code-display] Could not load users:", err);
        });
    }
  }, [generateQR, initialData, loadTokens, usersProp]);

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

    const canvas = document.createElement("canvas");
    canvas.width = QR_POSTER_W;
    canvas.height = QR_POSTER_H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawQrPoster(ctx, QR_POSTER_W, QR_POSTER_H, images[0], images[1]);

    // Mobile-safe save: try the native share sheet first; if that is not
    // available (or was blocked after the async generation), show a preview
    // with a real download link the user taps themselves. A programmatic
    // anchor click here is ignored by iOS Safari / in-app webviews.
    const blob = await canvasToPngBlob(canvas);
    if (await sharePngFile(blob, "attendance-qr-codes.png")) {
      setDownloadSuccess(true);
    } else {
      setPosterBlob(blob);
    }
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

      {users.length > 0 && (
        <section className="qrd-users">
          <h2 className="qrd-users-title">All Users</h2>
          <div className="qrd-user-list">
            {users.map((user) => (
              <QrUserCard key={user.id} user={user} />
            ))}
          </div>
        </section>
      )}

      <footer className="qrd-footer">
        <p className="qrd-note">
          <InfinityIcon size={13} />
          These two QR codes are permanent and never expire
        </p>
      </footer>

      {/* Mobile fallback preview with a real download link */}
      {posterBlob && (
        <QrPosterPreview
          blob={posterBlob}
          filename="attendance-qr-codes.png"
          onClose={() => setPosterBlob(null)}
        />
      )}

      {/* Download success dialog — designed background matching the reference */}
      {downloadSuccess && (
        <div className="qrd-download-success">
          <div className="qrd-download-backdrop" onClick={() => setDownloadSuccess(false)} />
          <div className="qrd-download-card">
            <button
              type="button"
              onClick={() => setDownloadSuccess(false)}
              className="qrd-download-close"
              title="Close"
            >
              ✕
            </button>
            <div className="qrd-download-company">
              <span className="qrd-download-dot" aria-hidden="true" />
              ANN &amp; ASSOCIATES
            </div>
            <h2 className="qrd-download-title">Scan Attendance</h2>
            <p className="qrd-download-sub">Scan the QR code that matches your action</p>
            <div className="qrd-download-qrs">
              <div className="qrd-download-qr qrd-download-qr--in">
                <div className="qrd-download-qr-head">
                  <span className="qrd-download-qr-icon" aria-hidden="true">
                    <ArrowRight size={16} />
                  </span>
                  <span className="qrd-download-qr-title">Check In</span>
                  <span className="qrd-download-qr-pill">ARRIVING</span>
                </div>
                <div className="qrd-download-qr-panel">
                  <div className="qrd-download-qr-frame">
                    <Image
                      src={qrDataUrls.checkIn!}
                      alt="Check In QR Code"
                      width={260}
                      height={260}
                      unoptimized
                    />
                  </div>
                </div>
                <p className="qrd-download-caption">Scan when you arrive</p>
              </div>
              <div className="qrd-download-qr qrd-download-qr--out">
                <div className="qrd-download-qr-head">
                  <span className="qrd-download-qr-icon" aria-hidden="true">
                    <ArrowLeft size={16} />
                  </span>
                  <span className="qrd-download-qr-title">Check Out</span>
                  <span className="qrd-download-qr-pill">LEAVING</span>
                </div>
                <div className="qrd-download-qr-panel">
                  <div className="qrd-download-qr-frame">
                    <Image
                      src={qrDataUrls.checkOut!}
                      alt="Check Out QR Code"
                      width={260}
                      height={260}
                      unoptimized
                    />
                  </div>
                </div>
                <p className="qrd-download-caption">Scan when you leave</p>
              </div>
            </div>
            <p className="qrd-download-footer">
              <InfinityIcon size={13} />
              Permanent QR codes · Never expire
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

