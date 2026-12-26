"use client";

import { useEffect } from "react";

/**
 * Progressive SVG refraction for Clear glass controls.
 *
 * `backdrop-filter: url(#filter)` with an SVG displacement map only renders
 * in Chromium. CSS.supports can report false positives, so we gate it on the
 * Chromium brand (User-Agent Client Hints) and let `.lg-refract` fall back to
 * plain frosted glass everywhere else. The filter is applied to at most a few
 * small elements (brand pill, mobile dock).
 */
export function RefractionDefs() {
  useEffect(() => {
    try {
      const ua = (navigator as Navigator & { userAgentData?: { brands?: Array<{ brand: string }> } }).userAgentData;
      const chromium = Boolean(ua?.brands?.some((b) => /chromium|chrome|edge|opera/i.test(b.brand)));
      if (!chromium || typeof CSS === "undefined" || !CSS.supports || !CSS.supports("backdrop-filter", "blur(1px)")) return;
      if (window.matchMedia("(prefers-reduced-transparency: reduce)").matches) return;
      document.documentElement.dataset.refract = "on";
    } catch {
      /* keep frosted fallback */
    }
  }, []);

  return (
    <svg className="lg-refract-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <filter id="lg-refract-edge" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.014 0.03" numOctaves="1" seed="4" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="11" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  );
}
