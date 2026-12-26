import type { MetadataRoute } from "next";

/* Web app manifest: lets phones and desktops install Avel as a standalone app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Avel Trading Pannel — Global Market Intelligence",
    short_name: "Avel",
    description:
      "Calm, source-stamped market intelligence, multi-agent AI research, professional charting, portfolio and risk tools.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#050B14",
    theme_color: "#050B14",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
