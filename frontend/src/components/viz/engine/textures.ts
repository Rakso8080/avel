"use client";

/**
 * Procedural PBR textures painted at runtime on a 2D canvas. No external files.
 *  - makeDeckTextures: machined command-deck surface (concentric grooves, radial
 *    seams, service ticks, panel plate) as an albedo map plus a matching bump map.
 *  - makeBrushedTextures: fine linear brushed-metal streaks for housings and rails.
 */
import * as THREE from "three";
import { seededRandom } from "./glow";

export type TextureSet = {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  dispose: () => void;
};

type DeckOpts = { accent: string; cool: string };

export function makeDeckTextures(palette: DeckOpts, size = 1024): TextureSet | null {
  if (typeof document === "undefined") return null;
  try {
    const albedo = document.createElement("canvas");
    const bump = document.createElement("canvas");
    albedo.width = albedo.height = size;
    bump.width = bump.height = size;
    const a = albedo.getContext("2d");
    const b = bump.getContext("2d");
    if (!a || !b) return null;

    const cx = size / 2;
    const cy = size / 2;
    const R = size * 0.49;
    const rand = seededRandom(4411);

    /* base plate */
    const g = a.createRadialGradient(cx, cy, R * 0.04, cx, cy, R);
    g.addColorStop(0, "#0c1a29");
    g.addColorStop(0.42, "#081321");
    g.addColorStop(0.84, "#040b13");
    g.addColorStop(1, "#02070c");
    a.fillStyle = g;
    a.beginPath();
    a.arc(cx, cy, R, 0, Math.PI * 2);
    a.fill();
    b.fillStyle = "#6e6e6e";
    b.beginPath();
    b.arc(cx, cy, R, 0, Math.PI * 2);
    b.fill();

    /* brushed circular micro-streaks */
    for (let i = 0; i < 1400; i += 1) {
      const rr = R * (0.06 + rand() * 0.93);
      const a0 = rand() * Math.PI * 2;
      const span = 0.25 + rand() * 1.4;
      a.globalAlpha = 0.035 + rand() * 0.04;
      a.strokeStyle = rand() > 0.45 ? "#a9cdf0" : "#000000";
      a.lineWidth = 1;
      a.beginPath();
      a.arc(cx, cy, rr, a0, a0 + span);
      a.stroke();
    }
    a.globalAlpha = 1;

    const ring = (frac: number, w: number, alpha = 0.5) => {
      // groove: dark trough + light machined lip
      a.strokeStyle = `rgba(0,0,0,${alpha})`;
      a.lineWidth = w;
      a.beginPath();
      a.arc(cx, cy, R * frac, 0, Math.PI * 2);
      a.stroke();
      a.strokeStyle = `rgba(150,190,230,${alpha * 0.32})`;
      a.lineWidth = Math.max(1, w * 0.45);
      a.beginPath();
      a.arc(cx, cy, R * frac + w * 0.7, 0, Math.PI * 2);
      a.stroke();
      b.strokeStyle = "rgba(20,20,20,0.85)";
      b.lineWidth = w;
      b.beginPath();
      b.arc(cx, cy, R * frac, 0, Math.PI * 2);
      b.stroke();
      b.strokeStyle = "rgba(225,225,225,0.7)";
      b.lineWidth = Math.max(1, w * 0.45);
      b.beginPath();
      b.arc(cx, cy, R * frac + w * 0.7, 0, Math.PI * 2);
      b.stroke();
    };

    // machined concentric grooves
    [0.16, 0.29, 0.43, 0.55, 0.68, 0.82, 0.93].forEach((f, i) => ring(f, i % 2 ? 5 : 3, 0.55));
    ring(0.975, 3, 0.8);

    // plate segments between two groove rings: slightly brighter alternating panels
    const segA = 0.56;
    const segB = 0.81;
    for (let i = 0; i < 24; i += 1) {
      if (i % 3 !== 0) continue;
      const a0 = (i / 24) * Math.PI * 2 + 0.02;
      const a1 = ((i + 1) / 24) * Math.PI * 2 - 0.02;
      a.strokeStyle = "rgba(70,104,140,0.16)";
      a.lineWidth = R * (segB - segA);
      a.beginPath();
      a.arc(cx, cy, R * (segA + segB) * 0.5, a0, a1);
      a.stroke();
      b.strokeStyle = "rgba(150,150,150,0.32)";
      b.lineWidth = R * (segB - segA) * 0.94;
      b.beginPath();
      b.arc(cx, cy, R * (segA + segB) * 0.5, a0, a1);
      b.stroke();
    }

    // radial seams
    for (let i = 0; i < 24; i += 1) {
      const ang = (i / 24) * Math.PI * 2;
      const major = i % 6 === 0;
      const r0 = R * (major ? 0.16 : 0.3);
      const r1 = R * 0.975;
      a.strokeStyle = major ? "rgba(0,0,0,0.62)" : "rgba(0,0,0,0.42)";
      a.lineWidth = major ? 4 : 2;
      a.beginPath();
      a.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      a.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      a.stroke();
      a.strokeStyle = "rgba(150,190,230,0.16)";
      a.lineWidth = 1;
      a.beginPath();
      a.moveTo(cx + Math.cos(ang + 0.004) * r0, cy + Math.sin(ang + 0.004) * r0);
      a.lineTo(cx + Math.cos(ang + 0.004) * r1, cy + Math.sin(ang + 0.004) * r1);
      a.stroke();
      b.strokeStyle = major ? "rgba(15,15,15,0.9)" : "rgba(30,30,30,0.7)";
      b.lineWidth = major ? 5 : 3;
      b.beginPath();
      b.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      b.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      b.stroke();
    }

    // service graduations near the rim
    for (let i = 0; i < 168; i += 1) {
      const ang = (i / 168) * Math.PI * 2;
      const long = i % 7 === 0;
      const r0 = R * 0.885;
      const r1 = R * (long ? 0.955 : 0.925);
      a.strokeStyle = long ? "rgba(178,212,242,0.62)" : "rgba(140,175,210,0.32)";
      a.lineWidth = long ? 3 : 1.6;
      a.beginPath();
      a.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      a.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      a.stroke();
      b.strokeStyle = long ? "rgba(235,235,235,0.9)" : "rgba(190,190,190,0.55)";
      b.lineWidth = long ? 3 : 2;
      b.beginPath();
      b.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      b.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      b.stroke();
    }

    // palette-lit service channels (subtle, low alpha so bloom controls them)
    const channel = (frac: number, start: number, span: number, color: string, alpha: number, w: number) => {
      a.strokeStyle = color;
      a.globalAlpha = alpha;
      a.lineWidth = w;
      a.lineCap = "round";
      a.beginPath();
      a.arc(cx, cy, R * frac, start, start + span);
      a.stroke();
      a.globalAlpha = 1;
    };
    channel(0.51, -0.55, 0.7, palette.cool, 0.5, 2.5);
    channel(0.51, Math.PI - 0.15, 0.7, palette.cool, 0.42, 2.5);
    channel(0.725, 0.35, 0.5, palette.accent, 0.5, 2.2);
    channel(0.725, Math.PI + 0.55, 0.42, palette.accent, 0.42, 2.2);
    channel(0.36, 1.2, 0.45, palette.accent, 0.36, 2.0);

    // hub recess
    const hub = a.createRadialGradient(cx, cy, 0, cx, cy, R * 0.155);
    hub.addColorStop(0, "#02060b");
    hub.addColorStop(0.8, "#07121e");
    hub.addColorStop(1, "#0e2133");
    a.fillStyle = hub;
    a.beginPath();
    a.arc(cx, cy, R * 0.155, 0, Math.PI * 2);
    a.fill();

    const map = new THREE.CanvasTexture(albedo);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const bumpTex = new THREE.CanvasTexture(bump);
    bumpTex.anisotropy = 4;
    return {
      map,
      bump: bumpTex,
      dispose: () => {
        map.dispose();
        bumpTex.dispose();
      },
    };
  } catch {
    return null;
  }
}

/** Linear brushed-metal streaks (tileable enough for small housings). */
export function makeBrushedTextures(size = 256): TextureSet | null {
  if (typeof document === "undefined") return null;
  try {
    const albedo = document.createElement("canvas");
    const bump = document.createElement("canvas");
    albedo.width = albedo.height = size;
    bump.width = bump.height = size;
    const a = albedo.getContext("2d");
    const b = bump.getContext("2d");
    if (!a || !b) return null;
    a.fillStyle = "#8f9cab";
    a.fillRect(0, 0, size, size);
    b.fillStyle = "#6a6a6a";
    b.fillRect(0, 0, size, size);
    const rand = seededRandom(9127);
    for (let i = 0; i < size * 2.2; i += 1) {
      const y = rand() * size;
      const x = rand() * size;
      const len = 20 + rand() * 140;
      const bright = rand() > 0.5;
      a.strokeStyle = bright ? `rgba(255,255,255,${0.04 + rand() * 0.08})` : `rgba(0,0,0,${0.05 + rand() * 0.09})`;
      a.lineWidth = 0.6 + rand();
      a.beginPath();
      a.moveTo(x, y);
      a.lineTo(x + len, y + (rand() - 0.5) * 1.2);
      a.stroke();
      b.strokeStyle = bright ? `rgba(235,235,235,${0.1 + rand() * 0.2})` : `rgba(20,20,20,${0.12 + rand() * 0.2})`;
      b.lineWidth = 1;
      b.beginPath();
      b.moveTo(x, y);
      b.lineTo(x + len, y);
      b.stroke();
    }
    const map = new THREE.CanvasTexture(albedo);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    const bumpTex = new THREE.CanvasTexture(bump);
    bumpTex.wrapS = bumpTex.wrapT = THREE.RepeatWrapping;
    return {
      map,
      bump: bumpTex,
      dispose: () => {
        map.dispose();
        bumpTex.dispose();
      },
    };
  } catch {
    return null;
  }
}
