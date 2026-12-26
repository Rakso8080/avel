"use client";

import type { ArtworkId } from "@/lib/environment";

/**
 * The Meridian Tide — painted environment layer.
 *
 * One motif in two themes: a brass armillary sphere rising from a painted tide.
 * The art is a static, pre-encoded AVIF/WebP <picture> so it works in every
 * browser, paints no WebGL work and can be swapped by the environment studio.
 * A theme-aware veil keeps the left quiet zone and the headline readable.
 */

const ART: Record<
  ArtworkId,
  { base: string; width: number; height: number; alt: string; veil: string }
> = {
  tide_night: {
    base: "/art/tide-night",
    width: 1920,
    height: 1032,
    alt: "",
    veil:
      "linear-gradient(90deg, rgb(5 11 20 / 0.82) 0%, rgb(5 11 20 / 0.58) 34%, rgb(5 11 20 / 0.14) 62%, rgb(5 11 20 / 0.22) 100%)",
  },
  tide_light: {
    base: "/art/tide-light",
    width: 1920,
    height: 1032,
    alt: "",
    veil:
      "linear-gradient(90deg, rgb(242 237 227 / 0.86) 0%, rgb(242 237 227 / 0.62) 34%, rgb(242 237 227 / 0.12) 62%, rgb(242 237 227 / 0.18) 100%)",
  },
};

export function ArtScene({ artwork }: { artwork: ArtworkId }) {
  const a = ART[artwork] || ART.tide_night;
  return (
    <div className="art-scene" data-artwork={artwork} aria-hidden="true">
      <picture>
        <source media="(max-width: 767px)" type="image/avif" srcSet={`${a.base}-mobile.avif`} />
        <source media="(max-width: 767px)" type="image/webp" srcSet={`${a.base}-mobile.webp`} />
        <source
          type="image/avif"
          srcSet={`${a.base}-800.avif 800w, ${a.base}-1280.avif 1280w, ${a.base}-1920.avif 1920w`}
          sizes="100vw"
        />
        <source
          type="image/webp"
          srcSet={`${a.base}-800.webp 800w, ${a.base}-1280.webp 1280w, ${a.base}-1920.webp 1920w`}
          sizes="100vw"
        />
        <img
          src={`${a.base}-1280.webp`}
          alt={a.alt}
          width={a.width}
          height={a.height}
          decoding="async"
          fetchPriority="high"
        />
      </picture>
      <div className="art-scene-veil" style={{ backgroundImage: a.veil }} />
    </div>
  );
}
