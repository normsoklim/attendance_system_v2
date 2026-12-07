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

    // ── Canvas: modern glassmorphism design ──
    const W = 1400;
    const H = 1000;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // ── Background: premium modern mesh gradient (drawn directly) ──
    // Base diagonal gradient
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#f0fdf4");
    bg.addColorStop(0.45, "#ecfeff");
    bg.addColorStop(1, "#eef2ff");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Layered radial mesh blobs (modern aurora look)
    const blob = (x: number, y: number, r: number, color: string) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    blob(W * 0.15, H * 0.12, 420, "rgba(16, 185, 129, 0.28)");
    blob(W * 0.88, H * 0.10, 380, "rgba(56, 189, 248, 0.22)");
    blob(W * 0.92, H * 0.85, 460, "rgba(99, 102, 241, 0.20)");
    blob(W * 0.10, H * 0.90, 400, "rgba(16, 185, 129, 0.20)");
    blob(W * 0.50, H * 0.50, 520, "rgba(255, 255, 255, 0.55)");

    // Subtle dot-grid texture (premium SaaS feel)
    ctx.save();
    ctx.fillStyle = "rgba(15, 23, 42, 0.045)";
    const gridGap = 44;
    for (let y = gridGap; y < H; y += gridGap) {
      for (let x = gridGap; x < W; x += gridGap) {
        ctx.beginPath();
        ctx.arc(x, y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // Soft vignette to focus the center
    const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, H * 0.75);
    vignette.addColorStop(0, "rgba(255,255,255,0)");
    vignette.addColorStop(1, "rgba(15, 23, 42, 0.06)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);

    // ── Header ──
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const cx = W / 2;

    // Company badge (glass pill)
    ctx.save();
    ctx.shadowColor = "rgba(16, 185, 129, 0.25)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 6;
    const badgeGrad = ctx.createLinearGradient(cx - 160, 0, cx + 160, 0);
    badgeGrad.addColorStop(0, "#059669");
    badgeGrad.addColorStop(1, "#10b981");
    ctx.fillStyle = badgeGrad;
    ctx.beginPath();
    ctx.roundRect(cx - 160, 60, 320, 56, 28);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 26px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
    ctx.fillText("ANN & ASSOCIATES", cx, 89);

    // Title
    ctx.fillStyle = "#0f172a";
    ctx.font = "800 72px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
    ctx.fillText("Scan Attendance", cx, 200);

    // Subtitle
    ctx.fillStyle = "#64748b";
    ctx.font = "500 26px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
    ctx.fillText("Scan the QR code that matches your action", cx, 252);

    // ── Glass cards ──
    const cardW = 520;
    const cardH = 600;
    const cardGap = 80;
    const totalCardW = cardW * 2 + cardGap;
    const cardStartX = cx - totalCardW / 2;
    const cardY = 320;

    const labels = ["Check In", "Check Out"];
    const accents = ["#059669", "#e11d48"];
    const accentSoft = ["rgba(16, 185, 129, 0.12)", "rgba(244, 63, 94, 0.12)"];

    images.forEach((img, i) => {
      const cardX = cardStartX + i * (cardW + cardGap);

      // Glass card (translucent white + blur illusion via layered fills)
      ctx.save();
      ctx.shadowColor = "rgba(15, 23, 42, 0.10)";
      ctx.shadowBlur = 40;
      ctx.shadowOffsetY = 16;
      ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 32);
      ctx.fill();
      ctx.restore();

      // Card top accent glow
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 32);
      ctx.clip();
      const glow = ctx.createRadialGradient(
        cardX + cardW / 2, cardY, 0,
        cardX + cardW / 2, cardY, 260,
      );
      glow.addColorStop(0, accentSoft[i]);
      glow.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(cardX, cardY, cardW, 260);
      ctx.restore();

      // Card border
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 32);
      ctx.stroke();

      // QR white container with soft shadow
      const qrSize = 360;
      const qrX = cardX + (cardW - qrSize) / 2;
      const qrY = cardY + 70;
      ctx.save();
      ctx.shadowColor = "rgba(15, 23, 42, 0.12)";
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(qrX - 20, qrY - 20, qrSize + 40, qrSize + 40, 24);
      ctx.fill();
      ctx.restore();

      // QR image
      if (img) {
        ctx.drawImage(img, qrX, qrY, qrSize, qrSize);
      } else {
        ctx.fillStyle = "#f1f5f9";
        ctx.fillRect(qrX, qrY, qrSize, qrSize);
      }

      // Pill badge label
      const pillW = 220;
      const pillH = 56;
      const pillX = cardX + (cardW - pillW) / 2;
      const pillY = qrY + qrSize + 60;
      ctx.save();
      ctx.shadowColor = accentSoft[i];
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = accents[i];
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = "#ffffff";
      ctx.font = "700 28px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
      ctx.fillText(labels[i], cardX + cardW / 2, pillY + pillH / 2 + 1);
    });

    // ── Footer ──
    ctx.fillStyle = "#94a3b8";
    ctx.font = "500 22px 'Inter', 'Noto Sans Khmer', -apple-system, sans-serif";
    ctx.fillText("Permanent QR codes  ·  Never expire", cx, H - 40);

    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = "attendance-qr-codes.png";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setDownloadSuccess(true);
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
            <div className="qrd-download-company">ANN &amp; ASSOCIATES</div>
            <div className="qrd-download-company-sub">LAW FIRM</div>
            <h2 className="qrd-download-title">Scan Attendance</h2>
            <div className="qrd-download-qrs">
              <div className="qrd-download-qr">
                <Image
                  src={qrDataUrls.checkIn!}
                  alt="Check In QR Code"
                  width={260}
                  height={260}
                  unoptimized
                />
                <p className="qrd-download-label">Check In</p>
              </div>
              <div className="qrd-download-qr">
                <Image
                  src={qrDataUrls.checkOut!}
                  alt="Check Out QR Code"
                  width={260}
                  height={260}
                  unoptimized
                />
                <p className="qrd-download-label">Check Out</p>
              </div>
            </div>
            <div className="qrd-download-bar" />
          </div>
        </div>
      )}
    </div>
  );
}

