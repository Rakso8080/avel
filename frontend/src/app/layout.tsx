import type { Metadata, Viewport } from "next";
import { Manrope, Space_Mono, Unbounded } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { ToastProvider } from "@/lib/toast";

/* Orbit type system: Unbounded for display headlines, Manrope for interface and
   body text, Space Mono for small technical labels. */
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope", display: "swap" });
const unbounded = Unbounded({ subsets: ["latin"], variable: "--font-unbounded", display: "swap", weight: ["500", "600", "700", "800"] });
const mono = Space_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap", weight: ["400", "700"] });

export const metadata: Metadata = {
  title: "Avel Trading Pannel — Global Market Intelligence",
  description: "Calm, source-stamped market intelligence, multi-agent AI research, professional charting, portfolio and risk tools.",
  applicationName: "Avel Trading Pannel",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#EEF1F6" },
    { media: "(prefers-color-scheme: dark)", color: "#04050B" },
  ],
  width: "device-width",
  initialScale: 1,
};

const modeBootstrap = `(function(){try{var d=document.documentElement;var m=localStorage.getItem('avel.mode');if(m==='research'||m==='trading'||m==='ai'){d.dataset.mode=m;}var r=localStorage.getItem('avel.reduced_motion');if(r==='1'){d.classList.add('reduce-motion');}var p=localStorage.getItem('avel.personalization');if(p){var o=JSON.parse(p)||{};if(o.density==='compact'){d.classList.add('density-compact');}d.dataset.anim=(o.animation==='subtle'||o.animation==='off')?o.animation:'full';if(typeof o.accent==='string'&&/^#[0-9a-fA-F]{6}$/.test(o.accent)){var n=parseInt(o.accent.slice(1),16);var rgb=((n>>16)&255)+' '+((n>>8)&255)+' '+(n&255);d.style.setProperty('--accent',rgb);d.style.setProperty('--ring',rgb);}}else{d.dataset.anim='full';}var e=localStorage.getItem('avel.environment.v1');if(e){var env=JSON.parse(e)||{};var cfg=env.config||{};var bg=cfg.background||{};if(bg.type==='gradient'&&bg.gradient&&bg.gradient.stops&&bg.gradient.stops.length>1){var raw=bg.gradient;var stops=raw.stops.slice().sort(function(a,b){return a.position-b.position;}).map(function(s){return s.color+' '+s.position+'%';}).join(',');d.style.background=raw.kind==='radial'?'radial-gradient(120% 110% at 50% 40%,'+stops+')':'linear-gradient('+Math.round(Number(raw.angle)||150)+'deg,'+stops+')';}else if(/^#[0-9a-fA-F]{6}$/.test(bg.color||'')){d.style.backgroundColor=bg.color;}}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-mode="trading" suppressHydrationWarning className={`${manrope.variable} ${unbounded.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: modeBootstrap }} />
      </head>
      <body className="antialiased">
        <AuthProvider>
          <ToastProvider>{children}</ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
