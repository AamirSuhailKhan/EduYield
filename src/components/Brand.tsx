import React from 'react';

/**
 * EduYield brand emblem with hover-triggered pointer follow motion (--emblem-x/y)
 * and pinkish-peach highlight transition under CSS Motion Edition rules.
 */
export function Brand({ light = false }: { light?: boolean }) {
  const handlePointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = ((e.clientX - (rect.left + rect.width / 2)) / Math.max(1, rect.width / 2)) * 5;
    const dy = ((e.clientY - (rect.top + rect.height / 2)) / Math.max(1, rect.height / 2)) * 5;
    e.currentTarget.style.setProperty('--emblem-x', `${dx.toFixed(1)}px`);
    e.currentTarget.style.setProperty('--emblem-y', `${dy.toFixed(1)}px`);
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLSpanElement>) => {
    e.currentTarget.style.removeProperty('--emblem-x');
    e.currentTarget.style.removeProperty('--emblem-y');
  };

  return (
    <span
      className={`ey-brand ${light ? 'ey-brand-light' : ''}`}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <span className="ey-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none">
          <path d="M7 23V15L14 19V11L21 15V7L26 10V21L16 27L7 23Z" fill="currentColor" />
          <path d="M7 15L14 19L21 15L26 10" stroke="#fff3ef" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      </span>
      <span>
        edu<span className="ey-brand-accent">yield.</span>
      </span>
    </span>
  );
}
