"use client";

import { useEffect, useRef } from "react";

/**
 * Calming interactive starfield.
 *
 * Renders a full-bleed canvas of slowly drifting, twinkling stars that gently
 * parallax with the pointer. Designed to sit behind content as an ambient
 * background layer:
 *
 *   - Pointer / touch movement nudges the field with eased parallax.
 *   - A soft "breathing" glow follows the cursor like a distant nebula.
 *   - Respects `prefers-reduced-motion` (renders a single static frame).
 *   - Purely decorative: `pointer-events: none` + `aria-hidden`.
 *
 * The component owns no state and re-renders never — all animation happens in
 * an isolated `requestAnimationFrame` loop for smooth, low-overhead motion.
 */

type Star = {
  /** Normalized base position (0..1) so resizing keeps the layout stable. */
  x: number;
  y: number;
  /** Depth in [0, 1] — closer stars are bigger, brighter and parallax more. */
  depth: number;
  /** Base radius in CSS pixels. */
  radius: number;
  /** Twinkle phase offset. */
  phase: number;
  /** Twinkle speed multiplier. */
  speed: number;
  /** Slight per-star hue tint (0..1) blended between two soft colors. */
  tint: number;
};

const STAR_COUNT = 220;
const TAU = Math.PI * 2;

function createStars(): Star[] {
  const stars: Star[] = [];
  for (let i = 0; i < STAR_COUNT; i++) {
    const depth = Math.random();
    stars.push({
      x: Math.random(),
      y: Math.random(),
      depth,
      radius: 0.4 + depth * 1.6,
      phase: Math.random() * TAU,
      speed: 0.4 + Math.random() * 0.9,
      tint: Math.random(),
    });
  }
  return stars;
}

export default function Starfield({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const stars = createStars();

    // Viewport size in CSS pixels.
    let width = 0;
    let height = 0;
    let dpr = 1;

    // Eased pointer parallax state (target vs. current).
    const pointer = { x: 0, y: 0 };
    const eased = { x: 0, y: 0 };
    // Smoothed cursor position for the nebula glow (normalized 0..1).
    const glow = { x: 0.5, y: 0.5 };
    const glowTarget = { x: 0.5, y: 0.5 };

    function resize() {
      if (!canvas || !ctx) return;
      const rect = canvas.getBoundingClientRect();
      width = rect.width || window.innerWidth;
      height = rect.height || window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function handlePointerMove(event: PointerEvent) {
      // Normalize to -0.5..0.5 around the viewport centre.
      pointer.x = event.clientX / window.innerWidth - 0.5;
      pointer.y = event.clientY / window.innerHeight - 0.5;
      glowTarget.x = event.clientX / window.innerWidth;
      glowTarget.y = event.clientY / window.innerHeight;
    }

    function handlePointerLeave() {
      pointer.x = 0;
      pointer.y = 0;
      glowTarget.x = 0.5;
      glowTarget.y = 0.5;
    }

    function drawFrame(time: number) {
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);

      // Ease current parallax toward the pointer target.
      eased.x += (pointer.x - eased.x) * 0.05;
      eased.y += (pointer.y - eased.y) * 0.05;
      glow.x += (glowTarget.x - glow.x) * 0.06;
      glow.y += (glowTarget.y - glow.y) * 0.06;

      // Soft nebula glow that trails the cursor.
      const gx = glow.x * width;
      const gy = glow.y * height;
      const glowRadius = Math.max(width, height) * 0.35;
      const nebula = ctx.createRadialGradient(gx, gy, 0, gx, gy, glowRadius);
      nebula.addColorStop(0, "rgba(120, 170, 255, 0.10)");
      nebula.addColorStop(0.5, "rgba(90, 200, 170, 0.05)");
      nebula.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = nebula;
      ctx.fillRect(0, 0, width, height);

      const t = time * 0.001;

      for (const star of stars) {
        // Gentle autonomous drift so the field feels alive even without input.
        const driftX = Math.sin(t * 0.05 + star.phase) * 6 * star.depth;
        const driftY = Math.cos(t * 0.04 + star.phase) * 6 * star.depth;

        // Parallax: closer stars (higher depth) move more with the pointer.
        const parallaxX = eased.x * 40 * star.depth;
        const parallaxY = eased.y * 40 * star.depth;

        const x = star.x * width + driftX + parallaxX;
        const y = star.y * height + driftY + parallaxY;

        // Twinkle: oscillate opacity with a per-star phase/speed.
        const twinkle = 0.55 + 0.45 * Math.sin(t * star.speed + star.phase);
        const alpha = Math.min(1, 0.25 + twinkle * (0.4 + star.depth * 0.6));

        // Blend between a cool blue-white and a warm white by tint.
        const r = Math.round(200 + star.tint * 55);
        const g = Math.round(215 + star.tint * 30);
        const b = 255;

        ctx.beginPath();
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
        ctx.arc(x, y, star.radius, 0, TAU);
        ctx.fill();

        // A faint halo for the brightest, closest stars.
        if (star.depth > 0.75) {
          ctx.beginPath();
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha * 0.12})`;
          ctx.arc(x, y, star.radius * 3, 0, TAU);
          ctx.fill();
        }
      }
    }

    let rafId = 0;
    function loop(time: number) {
      drawFrame(time);
      rafId = window.requestAnimationFrame(loop);
    }

    resize();

    if (prefersReduced) {
      // Single static frame — no animation loop, no listeners.
      drawFrame(0);
    } else {
      rafId = window.requestAnimationFrame(loop);
      window.addEventListener("resize", resize);
      window.addEventListener("pointermove", handlePointerMove, { passive: true });
      window.addEventListener("pointerleave", handlePointerLeave);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerleave", handlePointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={className ? `starfield ${className}` : "starfield"}
      aria-hidden="true"
    />
  );
}