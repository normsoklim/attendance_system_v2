"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Share2, X } from "lucide-react";
import { canSharePngFile, sharePngFile } from "@/features/attendance/utils/qrPosterBackground";

/**
 * Mobile-safe QR poster preview.
 *
 * Why this exists: mobile browsers (especially iOS Safari) ignore a
 * programmatic `download` click that happens after async work, and some
 * in-app webviews block downloads entirely. So instead of auto-clicking a
 * hidden anchor, we show the generated poster here with:
 *  - a real download link the user taps themselves (a genuine gesture), and
 *  - a Share button (native sheet -> Save to Photos/Files) when supported.
 * On iOS the link may open the image full-screen; the hint below tells the
 * user to long-press -> Save Image in that case.
 */
export function QrPosterPreview({
  blob,
  filename,
  onClose,
}: {
  blob: Blob;
  filename: string;
  onClose: () => void;
}) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  const [shared, setShared] = useState(false);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const canShare = canSharePngFile(blob, filename);

  const handleShare = async () => {
    if (await sharePngFile(blob, filename)) setShared(true);
  };

  return (
    <div className="qrp-preview-overlay" role="dialog" aria-modal="true" aria-label="QR code image">
      <button type="button" className="qrp-preview-backdrop" onClick={onClose} aria-label="Close" />
      <div className="qrp-preview-card">
        <button type="button" className="qrp-preview-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
        <p className="qrp-preview-title">Your QR code is ready</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- blob URL preview */}
        <img src={url} alt="Attendance QR code" className="qrp-preview-img" />
        <div className="qrp-preview-actions">
          <a className="qrp-preview-download" href={url} download={filename}>
            <Download size={16} /> Download image
          </a>
          {canShare && (
            <button type="button" className="qrp-preview-share" onClick={handleShare}>
              <Share2 size={16} /> {shared ? "Shared" : "Share / Save"}
            </button>
          )}
        </div>
        <p className="qrp-preview-hint">
          On iPhone/iPad, if the image opens full-screen instead of downloading,
          long-press it and choose “Save Image”.
        </p>
      </div>
    </div>
  );
}