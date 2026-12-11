// Shared poster for the "Download both QR codes" image (1400x1000).
// Layout matches the reference design: pale grey-blue dot-grid background,
// small white company pill, "Scan Attendance" title/subtitle, two white
// cards (tinted icon chip + title left, ARRIVING/LEAVING pill right, QR on
// a tinted panel with a white inner frame, caption below), footer note.
// Both download entry points render through drawQrPoster().

export const QR_PATTERN_SRC = "/qr-pattern.svg";

/** Poster canvas size shared by every "download both" entry point. */
export const QR_POSTER_W = 1400;
export const QR_POSTER_H = 1000;

const POSTER_FONT =
  "'Inter', 'Noto Sans Khmer', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

let cached: Promise<HTMLImageElement | null> | null = null;

/** Load (once, cached) the pattern image. Resolves null on failure so a
 *  download never fails just because the decorative background is missing. */
export function loadQrPatternImage(): Promise<HTMLImageElement | null> {
  if (!cached) {
    cached = new Promise((resolve) => {
      const img = new window.Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = QR_PATTERN_SRC;
    });
  }
  return cached;
}
/** Paint the reference background: pale grey-blue base with a faint dot
 *  grid. The pattern argument is kept for backward compatibility and is
 *  no longer drawn (the dot grid replaces the woven-triangle pattern). */
export function drawQrPosterBackground(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  _pattern?: HTMLImageElement | null,
) {
  void _pattern;
  ctx.fillStyle = "#f3f5f8";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "rgba(15, 23, 42, 0.055)";
  const gap = 34;
  for (let x = gap / 2; x < W; x += gap) {
    for (let y = gap / 2; y < H; y += gap) {
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Horizontal arrow centred at (cx, cy); direction +1 = right, -1 = left. */
function drawArrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  direction: 1 | -1,
  color: string,
) {
  const len = 11;
  const head = 7;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - direction * len, cy);
  ctx.lineTo(cx + direction * len, cy);
  ctx.moveTo(cx + direction * (len - head), cy - head * 0.85);
  ctx.lineTo(cx + direction * len, cy);
  ctx.lineTo(cx + direction * (len - head), cy + head * 0.85);
  ctx.stroke();
  ctx.restore();
}

interface PosterCardSpec {
  img: HTMLImageElement | null;
  title: string;
  pill: string;
  caption: string;
  accent: string;
  iconTint: string;
  panelTint: string;
  direction: 1 | -1;
}

/** Draw the full "download both QR codes" poster onto ctx (1400x1000). */
export function drawQrPoster(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  checkInImg: HTMLImageElement | null,
  checkOutImg: HTMLImageElement | null,
) {
  drawQrPosterBackground(ctx, W, H, null);
  const cx = W / 2;
  ctx.textBaseline = "middle";

  // Company pill: white, green dot + dark text.
  const company = "ANN & ASSOCIATES";
  ctx.font = `700 21px ${POSTER_FONT}`;
  const companyW = ctx.measureText(company).width;
  const badgeH = 44;
  const badgeW = 40 + 11 + 10 + companyW;
  const badgeX = cx - badgeW / 2;
  const badgeY = 44;
  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.08)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = "#ffffff";
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2);
  ctx.stroke();
  ctx.fillStyle = "#059669";
  ctx.beginPath();
  ctx.arc(badgeX + 20 + 5.5, badgeY + badgeH / 2, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1e293b";
  ctx.textAlign = "left";
  ctx.fillText(company, badgeX + 20 + 11 + 10, badgeY + badgeH / 2 + 1);

  // Title + subtitle.
  ctx.textAlign = "center";
  ctx.fillStyle = "#0f172a";
  ctx.font = `800 74px ${POSTER_FONT}`;
  ctx.fillText("Scan Attendance", cx, 158);
  ctx.fillStyle = "#64748b";
  ctx.font = `500 26px ${POSTER_FONT}`;
  ctx.fillText("Scan the QR code that matches your action", cx, 208);

  const cards: PosterCardSpec[] = [
    {
      img: checkInImg,
      title: "Check In",
      pill: "ARRIVING",
      caption: "Scan when you arrive",
      accent: "#059669",
      iconTint: "#dcf5e7",
      panelTint: "#e7f6ee",
      direction: 1,
    },
    {
      img: checkOutImg,
      title: "Check Out",
      pill: "LEAVING",
      caption: "Scan when you leave",
      accent: "#e11d48",
      iconTint: "#fde3e9",
      panelTint: "#fdeef1",
      direction: -1,
    },
  ];

  const cardW = 540;
  const cardH = 640;
  const cardGap = 56;
  const cardY = 252;
  const cardStartX = cx - (cardW * 2 + cardGap) / 2;
  const pad = 34;

  cards.forEach((card, i) => {
    const cardX = cardStartX + i * (cardW + cardGap);

    // White card with soft shadow + hairline border.
    ctx.save();
    ctx.shadowColor = "rgba(15, 23, 42, 0.09)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = "#ffffff";
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 28);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = "rgba(15, 23, 42, 0.07)";
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 28);
    ctx.stroke();

    // Header: tinted arrow chip + title (left), status pill (right).
    const headY = cardY + 32;
    ctx.fillStyle = card.iconTint;
    roundRectPath(ctx, cardX + pad, headY, 46, 46, 13);
    ctx.fill();
    drawArrow(ctx, cardX + pad + 23, headY + 23, card.direction, card.accent);

    ctx.fillStyle = "#111827";
    ctx.font = `700 31px ${POSTER_FONT}`;
    ctx.textAlign = "left";
    ctx.fillText(card.title, cardX + pad + 46 + 16, headY + 24);

    ctx.font = `800 18px ${POSTER_FONT}`;
    const pillW = ctx.measureText(card.pill).width + 34;
    const pillH = 34;
    const pillX = cardX + cardW - pad - pillW;
    const pillY = headY + (46 - pillH) / 2;
    ctx.fillStyle = card.accent;
    roundRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText(card.pill, pillX + pillW / 2, pillY + pillH / 2 + 1);

    // Tinted QR panel with a white inner frame.
    const panelX = cardX + pad;
    const panelY = cardY + 98;
    const panelSize = cardW - pad * 2;
    ctx.fillStyle = card.panelTint;
    roundRectPath(ctx, panelX, panelY, panelSize, panelSize, 24);
    ctx.fill();

    const inner = 16;
    const qrSize = panelSize - inner * 2;
    ctx.fillStyle = "#ffffff";
    roundRectPath(ctx, panelX + inner, panelY + inner, qrSize, qrSize, 14);
    ctx.fill();
    if (card.img) {
      ctx.drawImage(card.img, panelX + inner, panelY + inner, qrSize, qrSize);
    } else {
      ctx.fillStyle = "#f1f5f9";
      roundRectPath(ctx, panelX + inner, panelY + inner, qrSize, qrSize, 14);
      ctx.fill();
    }

    // Caption under the QR panel.
    ctx.fillStyle = "#64748b";
    ctx.font = `500 22px ${POSTER_FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(card.caption, cardX + cardW / 2, panelY + panelSize + 42);
  });

  // Footer: infinity mark + permanent-codes note.
  const footerText = "Permanent QR codes  ·  Never expire";
  ctx.font = `500 21px ${POSTER_FONT}`;
  const footerW = ctx.measureText(footerText).width;
  const footerY = H - 52;
  ctx.fillStyle = "#64748b";
  ctx.textAlign = "left";
  const footerTotalW = 24 + 10 + footerW;
  ctx.fillText(footerText, cx - footerTotalW / 2 + 34, footerY);
  ctx.font = `500 26px ${POSTER_FONT}`;
  ctx.fillText("∞", cx - footerTotalW / 2, footerY + 1);
}

/** Canvas -> PNG Blob. Blob URLs (unlike big data: URLs) are honoured by
 *  mobile browsers for downloads and for the Web Share API. */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not create image"))),
      "image/png",
    );
  });
}

/** Data URL -> Blob (for the single-QR download, which starts as a data URL). */
export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}
/** True when the Web Share API can share files (mobile Safari/Chrome). */
export function canSharePngFile(blob: Blob, filename: string): boolean {
  if (typeof navigator === "undefined" || !("canShare" in navigator)) return false;
  try {
    const file = new File([blob], filename, { type: "image/png" });
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/** Share/save via the native share sheet (the reliable mobile path: users
 *  can save to Photos/Files). Returns true only if the sheet completed.
 *  Any failure (unsupported, no user gesture left after async work, user
 *  cancelled) returns false so callers can fall back to the preview dialog
 *  with a real download link the user taps themselves. */
export async function sharePngFile(blob: Blob, filename: string): Promise<boolean> {
  if (!canSharePngFile(blob, filename)) return false;
  try {
    const file = new File([blob], filename, { type: "image/png" });
    await navigator.share({ files: [file], title: filename });
    return true;
  } catch {
    return false;
  }
}