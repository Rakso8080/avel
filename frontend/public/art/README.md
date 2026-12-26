# The Meridian Tide — environment artwork

Painted scenes used by the default **Tide Night** (dark) and **Tide Light**
(light) environments. One motif in two lights: a brass armillary sphere rising
from an impasto tide.

## Files

| File | Size | Use |
| --- | --- | --- |
| `tide-night-1920.avif` / `.webp` | 1920 × 1032 | Desktop wide (dark) |
| `tide-night-1280.avif` / `.webp` | 1280 × 688 | Desktop mid (preloaded AVIF) |
| `tide-night-800.avif` / `.webp` | 800 × 430 | Small desktop / studio previews |
| `tide-night-mobile.avif` / `.webp` | 720 × 1280 | Portrait crop below 768px |
| `tide-light-*.{avif,webp}` | same set | Light theme ("Morning Chalk") |

AVIF is encoded with SVT-AV1 (CRF 36); WebP is the fallback. `ArtScene` serves
them with `<picture>`, `srcset` and `sizes`, so a phone downloads only the
portrait crop and a desktop picks the smallest sufficient width.

## How they were made

The two master paintings were generated for this project with an image model
(prompt: *thick impasto oil painting, night/tide response, a large brass
armillary sphere rising from a painted sea, calm dark/warm sky on the left for
type, no text, no frame, 16:9*). The originals are kept outside the repo. The
light master had painted pseudo-text on the left, so the left band was patched
from clean sky before export. Sizes were produced with ffmpeg/SVT-AV1 and
Pillow; the mobile crop is centred on the sphere.

## Licence and credits

Created for Avel Trading Pannel during the Atelier redesign (December 2026)
from an AI-generated master. No third-party stock photography, fonts or
textures are included. The display and interface faces (Fraunces, Manrope)
are open-source Google Fonts under the SIL Open Font License.

## Swapping the art

Put new files in this folder and edit `ART` in
`frontend/src/components/art/ArtScene.tsx` (base name, dimensions, veil) and
`ARTWORKS` in `frontend/src/lib/environment.ts` (name, blurb, theme, base
colour, swatches). The Environment Studio picks the entries up automatically.
