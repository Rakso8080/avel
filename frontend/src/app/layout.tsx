import type { Metadata, Viewport } from "next";
import { Fraunces, Manrope } from "next/font/google";
import "./globals.css";
import "./atelier.css";
import { AuthProvider } from "@/lib/auth";
import { ToastProvider } from "@/lib/toast";
import { PwaRegister } from "@/components/system/PwaRegister";

/* Atelier type system (two families): Fraunces for display headlines and
   Manrope for interface, body text and tabular numerals. Labels use tracked
   uppercase Manrope, so the old mono variable now aliases Manrope. */
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope", display: "swap" });
const fraunces = Fraunces({ subsets: ["latin"], variable: "--font-unbounded", display: "swap" });

export const metadata: Metadata = {
  title: "Avel Trading Pannel — Global Market Intelligence",
  description: "Calm, source-stamped market intelligence, multi-agent AI research, professional charting, portfolio and risk tools.",
  applicationName: "Avel Trading Pannel",
  appleWebApp: {
    capable: true,
    title: "Avel",
    statusBarStyle: "black",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: "/favicon.ico",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F2EDE3" },
    { media: "(prefers-color-scheme: dark)", color: "#050B14" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const modeBootstrap = `(function(){try{var d=document.documentElement;var m=localStorage.getItem('avel.mode');if(m==='research'||m==='trading'||m==='ai'){d.dataset.mode=m;}var r=localStorage.getItem('avel.reduced_motion');if(r==='1'){d.classList.add('reduce-motion');}var p=localStorage.getItem('avel.personalization');if(p){var o=JSON.parse(p)||{};if(o.density==='compact'){d.classList.add('density-compact');}d.dataset.anim=(o.animation==='subtle'||o.animation==='off')?o.animation:'full';if(typeof o.accent==='string'&&/^#[0-9a-fA-F]{6}$/.test(o.accent)){var n=parseInt(o.accent.slice(1),16);var rgb=((n>>16)&255)+' '+((n>>8)&255)+' '+(n&255);d.style.setProperty('--accent',rgb);d.style.setProperty('--ring',rgb);}}else{d.dataset.anim='full';}var e=localStorage.getItem('avel.environment.v1');if(e){var env=JSON.parse(e)||{};var cfg=env.config||{};var bg=cfg.background||{};if(bg.type==='gradient'&&bg.gradient&&bg.gradient.stops&&bg.gradient.stops.length>1){var raw=bg.gradient;var stops=raw.stops.slice().sort(function(a,b){return a.position-b.position;}).map(function(s){return s.color+' '+s.position+'%';}).join(',');d.style.background=raw.kind==='radial'?'radial-gradient(120% 110% at 50% 40%,'+stops+')':'linear-gradient('+Math.round(Number(raw.angle)||150)+'deg,'+stops+')';}else if(/^#[0-9a-fA-F]{6}$/.test(bg.color||'')){d.style.backgroundColor=bg.color;}}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-mode="trading" suppressHydrationWarning className={`${manrope.variable} ${fraunces.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: modeBootstrap }} />
        {/* iOS opens the installed app without Safari chrome only with this tag. */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        {/* Preload only the default (dark, desktop) hero scene. Light and mobile art load with high priority from the <picture>. */}
        <link rel="preload" as="image" href="/art/tide-night-1280.avif" type="image/avif" media="(min-width: 768px)" />
      </head>
      <body className="antialiased">
        <PwaRegister />
        <AuthProvider>
          <ToastProvider>{children}</ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
