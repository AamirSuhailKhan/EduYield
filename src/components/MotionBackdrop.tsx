import React, { useEffect, useRef } from 'react';

interface MotionBackdropProps {
  /** Freezes hover/scroll reactive motion while keeping static isometric coordinates visible. */
  paused?: boolean;
  /** Uses quieter stroke/fill alpha suitable for workspace & demo margins. */
  subtle?: boolean;
}

/**
 * Interactive isometric diamond & constellation lattice backdrop reacting to
 * cursor hover movement (magnetic displacement + warm coral/lime/violet links)
 * and scroll parallax ripples, without square grid lines or layout overhead.
 */
export function MotionBackdrop({ paused = false, subtle = false }: MotionBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const mediaQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let reducedMotion = Boolean(mediaQuery?.matches);
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;

    // Smoothed interactive state
    let pointerX = -9999;
    let pointerY = -9999;
    let smoothX = -9999;
    let smoothY = -9999;
    let pointerActive = 0;
    let smoothActive = 0;
    let lastScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
    let scrollEnergy = 0;
    let scrollPhase = 0;
    let hoverDrift = 0;

    const STEP_X = 48;
    const STEP_Y = 40;
    const INFLUENCE_R = subtle ? 175 : 225;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    const drawDiamond = (x: number, y: number, r: number, rot: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.88, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.88, 0);
      ctx.closePath();
      ctx.restore();
    };

    const renderFrame = () => {
      rafId = 0;
      const animate = !paused && !reducedMotion;

      if (animate) {
        smoothActive += (pointerActive - smoothActive) * 0.14;
        if (pointerActive > 0.01) {
          if (smoothX < -5000) {
            smoothX = pointerX;
            smoothY = pointerY;
          } else {
            smoothX += (pointerX - smoothX) * 0.18;
            smoothY += (pointerY - smoothY) * 0.18;
          }
          hoverDrift += 0.035;
        }
        scrollEnergy *= 0.91;
      } else {
        smoothActive = 0;
        scrollEnergy = 0;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const parallaxOffset = animate
        ? ((window.scrollY * 0.24) % (STEP_Y * 2))
        : 0;
      const cols = Math.ceil(width / STEP_X) + 3;
      const rows = Math.ceil(height / STEP_Y) + 4;

      const baseNodeAlpha = subtle ? 0.18 : 0.28;
      const baseDiamondAlpha = subtle ? 0.13 : 0.22;
      const linkAlphaScale = subtle ? 0.32 : 0.56;
      const maxPush = subtle ? 5.5 : 11;

      const pts: Array<{
        x: number;
        y: number;
        boost: number;
        row: number;
        col: number;
        huePhase: number;
      }> = new Array(rows * cols);

      // Compute staggered isometric nodes with magnetic hover + scroll ripple
      for (let r = 0; r < rows; r++) {
        const shiftX = (r & 1) === 1 ? STEP_X * 0.5 : 0;
        const baseY = (r - 1) * STEP_Y - parallaxOffset;

        for (let c = 0; c < cols; c++) {
          const baseX = (c - 1) * STEP_X + shiftX;
          let x = baseX;
          let y = baseY;
          let boost = 0;

          if (animate && smoothActive > 0.015) {
            const dx = baseX - smoothX;
            const dy = baseY - smoothY;
            const distSq = dx * dx + dy * dy;
            if (distSq < INFLUENCE_R * INFLUENCE_R) {
              const dist = Math.sqrt(distSq) || 0.001;
              const falloff = 1 - dist / INFLUENCE_R;
              const ease = falloff * falloff;
              boost = ease * smoothActive;
              const push = ease * maxPush * smoothActive;
              // Radial ripple plus gentle orbital curl for non-linear motion
              const nx = dx / dist;
              const ny = dy / dist;
              x += nx * push - ny * push * 0.34;
              y += ny * push + nx * push * 0.34;
            }
          }

          if (animate && scrollEnergy > 0.05) {
            const wave = Math.sin(r * 0.55 + c * 0.28 - scrollPhase);
            const ripple = wave * Math.min(5, scrollEnergy * 0.35);
            y += ripple;
            x += Math.cos(r * 0.4 - scrollPhase) * ripple * 0.35;
            boost = Math.max(boost, Math.min(0.42, (scrollEnergy / 26) * (0.5 + 0.5 * wave)));
          }

          pts[r * cols + c] = {
            x,
            y,
            boost,
            row: r,
            col: c,
            huePhase: (c * 0.38 + r * 0.52 + hoverDrift) % 3,
          };
        }
      }

      // Draw diagonal triangular/isometric facets ONLY in illuminated hover/scroll zones
      ctx.lineWidth = subtle ? 0.9 : 1.15;
      for (let r = 0; r < rows - 1; r++) {
        const odd = (r & 1) === 1;
        for (let c = 0; c < cols - 1; c++) {
          const p = pts[r * cols + c];
          const right = pts[r * cols + c + 1];
          const downA = pts[(r + 1) * cols + c];
          const downB = odd
            ? c + 1 < cols
              ? pts[(r + 1) * cols + c + 1]
              : null
            : c - 1 >= 0
              ? pts[(r + 1) * cols + c - 1]
              : null;

          const edges: Array<typeof p | null> = [downA, downB, right];
          for (const target of edges) {
            if (!target) continue;
            const edgeBoost = Math.min(1, (p.boost + target.boost) * 0.6);
            if (edgeBoost < 0.04) continue;

            const bucket = Math.floor(p.huePhase) % 3;
            const strokeColor =
              bucket === 0
                ? `rgba(222, 102, 74, ${(edgeBoost * linkAlphaScale).toFixed(3)})`
                : bucket === 1
                  ? `rgba(94, 152, 34, ${(edgeBoost * linkAlphaScale).toFixed(3)})`
                  : `rgba(116, 92, 218, ${(edgeBoost * (linkAlphaScale * 0.85)).toFixed(3)})`;

            ctx.strokeStyle = strokeColor;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(target.x, target.y);
            ctx.stroke();
          }
        }
      }

      // Draw alternating dots and micro-compass diamonds at lattice intersections
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const isDiamond = ((p.row + p.col) & 1) === 0;
        const boost = p.boost;

        if (boost > 0.04) {
          const bucket = Math.floor(p.huePhase) % 3;
          ctx.fillStyle =
            bucket === 0
              ? `rgba(222, 102, 74, ${(0.28 + boost * 0.56).toFixed(3)})`
              : bucket === 1
                ? `rgba(116, 174, 34, ${(0.3 + boost * 0.58).toFixed(3)})`
                : `rgba(116, 92, 218, ${(0.26 + boost * 0.52).toFixed(3)})`;
        } else {
          ctx.fillStyle = isDiamond
            ? `rgba(136, 148, 125, ${baseDiamondAlpha})`
            : `rgba(136, 148, 125, ${baseNodeAlpha})`;
        }

        if (isDiamond) {
          const size = (subtle ? 2.1 : 2.6) + boost * (subtle ? 1.8 : 3.2);
          const rot = boost > 0.04 ? boost * 0.78 + p.row * 0.1 : 0;
          drawDiamond(p.x, p.y, size, rot);
          if (boost > 0.25) {
            ctx.fill();
            ctx.strokeStyle = `rgba(30, 34, 32, ${(boost * 0.45).toFixed(3)})`;
            ctx.lineWidth = 0.8;
            ctx.stroke();
          } else {
            ctx.strokeStyle = ctx.fillStyle;
            ctx.lineWidth = 0.9;
            ctx.stroke();
          }
        } else {
          const radius = (subtle ? 1.15 : 1.45) + boost * (subtle ? 1.2 : 2.1);
          ctx.beginPath();
          ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Keep running only while active easing or scroll energy remains
      const deltaPos =
        Math.abs(pointerX - smoothX) + Math.abs(pointerY - smoothY);
      const stillSettling =
        animate &&
        (smoothActive > 0.02 ||
          scrollEnergy > 0.08 ||
          (pointerActive > 0.01 && deltaPos > 0.35));
      if (stillSettling) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const scheduleRender = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (paused || reducedMotion) return;
      pointerX = e.clientX;
      pointerY = e.clientY;
      pointerActive = 1;
      scheduleRender();
    };

    const handlePointerLeave = () => {
      pointerActive = 0;
      scheduleRender();
    };

    const handleScroll = () => {
      if (paused || reducedMotion) return;
      const curY = window.scrollY;
      const delta = Math.abs(curY - lastScrollY);
      lastScrollY = curY;
      scrollEnergy = Math.min(28, scrollEnergy + Math.max(2.5, delta * 0.35));
      scrollPhase += Math.max(0.18, Math.min(0.95, delta * 0.012));
      scheduleRender();
    };

    const handleResize = () => {
      resize();
      scheduleRender();
    };

    const handleMediaChange = () => {
      reducedMotion = Boolean(mediaQuery?.matches);
      scheduleRender();
    };

    resize();
    renderFrame();

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    mediaQuery?.addEventListener('change', handleMediaChange);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      mediaQuery?.removeEventListener('change', handleMediaChange);
    };
  }, [paused, subtle]);

  return <canvas ref={canvasRef} className="motion-backdrop" aria-hidden="true" />;
}
