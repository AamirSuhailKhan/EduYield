import React from 'react';

export function Brand({ light = false }: { light?: boolean }) {
  return (
    <span className={`ey-brand ${light ? 'ey-brand-light' : ''}`}>
      <span className="ey-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none">
          <path d="M7 23V15L14 19V11L21 15V7L26 10V21L16 27L7 23Z" fill="currentColor" />
          <path d="M7 15L14 19L21 15L26 10" stroke="#baff8a" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      </span>
      <span>
        edu<span className="ey-brand-accent">yield.</span>
      </span>
    </span>
  );
}
