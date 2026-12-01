// src/lib/face/draw-landmarks.ts
// Draws MediaPipe FaceLandmarker points on a canvas overlay.
//
// Landmarks are returned in normalized coordinates (0–1) by MediaPipe, so they
// are scaled to the canvas dimensions before drawing.

type FaceLandmark = { x: number; y: number; z?: number };

export function drawFaceLandmarks(
  canvas: HTMLCanvasElement,
  landmarks: FaceLandmark[] | undefined,
  isReady: boolean,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Clear the canvas.
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (!landmarks || landmarks.length === 0) return;

  const color = isReady ? "#10b981" : "#ef4444";
  const radius = 2;

  ctx.fillStyle = color;

  for (const point of landmarks) {
    const x = point.x * canvas.width;
    const y = point.y * canvas.height;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}
