// src/features/report-backup/utils/save-to-device.ts
// Saves a backup file onto the user's own device.
//
//  - Laptop / desktop (Windows, macOS, Linux): a normal browser download, which
//    puts the file in the computer's Downloads folder.
//  - Phone / tablet: the native share sheet ("Save to Files" on iPhone/iPad,
//    "Save to device" / Files on Android) so the file lands in the device's
//    Files app. If the browser cannot share files, it falls back to a download,
//    which phones also place in the Downloads folder of the Files app.

export type DeviceKind = "desktop" | "mobile";

export function detectDeviceKind(): DeviceKind {
  if (typeof navigator === "undefined") return "desktop";

  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData?.mobile) return "mobile";

  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return "mobile";

  // iPadOS reports itself as a Mac but has a touch screen.
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return "mobile";

  return "desktop";
}

/** Normal browser download -> the computer's Downloads folder. */
export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before releasing the blob.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function canShare(file: File): boolean {
  try {
    return typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export type SaveOutcome = "shared" | "downloaded" | "cancelled";

/**
 * Opens the share sheet so the user can pick "Save to Files". Must be called
 * from a tap/click handler. Falls back to a download when sharing is not
 * available for this file type.
 */
export async function saveToDeviceFiles(file: File): Promise<SaveOutcome> {
  // Some mobile browsers only accept "plain" types for shared files, so retry
  // with text/plain (the file name and extension are kept).
  const candidates = canShare(file)
    ? [file]
    : [new File([file], file.name, { type: "text/plain" })].filter(canShare);

  const shareable = candidates[0];
  if (shareable && typeof navigator.share === "function") {
    try {
      await navigator.share({ files: [shareable], title: file.name });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Any other failure: fall through to a normal download.
    }
  }

  downloadFile(file);
  return "downloaded";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
