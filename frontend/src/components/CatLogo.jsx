import React, { useEffect, useId, useRef } from 'react';

/**
 * TOM.AI "Peek" cat logo — a cat peeking over a ledge.
 *
 * Drawn in `currentColor`, with the eyes cut out as real holes (SVG mask),
 * so it works on dark and light themes without any colour props.
 *
 * When the cursor comes near, the pupils follow it.
 *
 * Props:
 *  - size:   px width/height (default 32)
 *  - track:  follow the cursor (default true; off for prefers-reduced-motion)
 *  - title:  accessible name; omit for a decorative logo next to the word "tom.ai"
 */

// Geometry (100×100 viewBox)
const HEAD = 'M18 70 L18 46 Q18 34 26 30 L24 14 L40 26 Q50 23 60 26 L76 14 L74 30 Q82 34 82 46 L82 70 Z';
const EYES = [{ cx: 39, cy: 52 }, { cx: 61, cy: 52 }];
const EYE_R = 6;
const PUPIL_R = 2.2;
const MAX_SHIFT = EYE_R - PUPIL_R - 0.6; // keep the pupil inside the eye
const REST = { x: 2, y: -2 };            // idle pose: glancing up and to the right

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function CatLogo({ size = 32, track = true, title, className = '', style, ...rest }) {
  const svgRef = useRef(null);
  const pupilsRef = useRef(null);
  const maskId = `tomcat-eyes-${useId().replace(/:/g, '')}`;

  useEffect(() => {
    if (!track || prefersReducedMotion()) return undefined;
    const svg = svgRef.current;
    const pupils = pupilsRef.current;
    if (!svg || !pupils) return undefined;

    let frame = 0;
    let last = null;

    const apply = () => {
      frame = 0;
      if (!last) return;
      const r = svg.getBoundingClientRect();
      if (!r.width) return;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height * 0.52; // eye line
      const dx = last.x - cx;
      const dy = last.y - cy;
      const dist = Math.hypot(dx, dy);

      // "Near" scales with the logo, but small logos still notice you from a bit away.
      const nearRadius = Math.max(220, r.width * 4);
      let x = REST.x;
      let y = REST.y;
      if (dist < nearRadius && dist > 0.5) {
        // Ease in: pupils reach the edge of the eye once the cursor is ~half a logo away.
        const reach = Math.min(1, dist / (r.width * 0.5));
        x = (dx / dist) * MAX_SHIFT * reach;
        y = (dy / dist) * MAX_SHIFT * reach;
      }
      // CSS px on an SVG child are viewBox units, so this is resolution-independent.
      pupils.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
    };

    const onMove = (e) => {
      last = { x: e.clientX, y: e.clientY };
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onLeave = () => {
      last = null;
      pupils.style.transform = `translate(${REST.x}px, ${REST.y}px)`;
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [track]);

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={`cat-logo ${className}`.trim()}
      style={{ display: 'inline-block', flexShrink: 0, overflow: 'visible', ...style }}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
      {...rest}
    >
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <rect width="100" height="100" fill="#fff" />
          {EYES.map((e) => <circle key={e.cx} cx={e.cx} cy={e.cy} r={EYE_R} fill="#000" />)}
        </mask>
      </defs>
      <g fill="currentColor">
        <path d={HEAD} stroke="currentColor" strokeWidth="4" strokeLinejoin="round" mask={`url(#${maskId})`} />
        <g
          ref={pupilsRef}
          style={{ transform: `translate(${REST.x}px, ${REST.y}px)`, transition: 'transform 0.18s ease-out' }}
        >
          {EYES.map((e) => <circle key={e.cx} cx={e.cx} cy={e.cy} r={PUPIL_R} />)}
        </g>
        <rect x="8" y="70" width="84" height="8" rx="4" />
      </g>
    </svg>
  );
}
