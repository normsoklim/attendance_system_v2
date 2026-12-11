// Shared background for the "Download both QR codes" poster (1400x1000).
// Uses the woven-triangle pattern in public/qr-pattern.svg (a clean, light
// recreation of the reference image) softened with a white wash so the
// poster stays modern/clean and the QR cards remain crisp when printed.

export const QR_PATTERN_SRC = "/qr-pattern.svg";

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
/** Paint the clean modern poster background: white base, the woven-triangle
 *  pattern, a radial white wash (strongest in the centre, so text/cards sit
 *  on a calm surface while the pattern shows at the edges), and a thin
 *  inset frame. Falls back to a plain soft gradient if the image is missing. */
export function drawQrPosterBackground(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  pattern: HTMLImageElement | null,
) {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  if (pattern) {
    ctx.drawImage(pattern, 0, 0, W, H);
  } else {
    const fallback = ctx.createLinearGradient(0, 0, W, H);
    fallback.addColorStop(0, "#ffffff");
    fallback.addColorStop(1, "#f1f5f9");
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, W, H);
  }
  const wash = ctx.createRadialGradient(W / 2, H / 2, H * 0.18, W / 2, H / 2, H * 0.85);
  wash.addColorStop(0, "rgba(255,255,255,0.92)");
  wash.addColorStop(0.55, "rgba(255,255,255,0.78)");
  wash.addColorStop(1, "rgba(255,255,255,0.42)");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(15, 23, 42, 0.10)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(24, 24, W - 48, H - 48, 28);
  ctx.stroke();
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