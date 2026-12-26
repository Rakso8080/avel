"use client";

/**
 * Shared R3F canvas for every 3D visualization.
 *
 *  - quality preset controls pixel ratio and anti-aliasing
 *  - lighting rig follows the appearance preset
 *  - one OrbitControls setup for consistent camera feel (drag, wheel, touch)
 *  - frame loop pauses when the stage is off screen or the tab is hidden
 *  - resetSignal snaps the camera back to its starting view
 */
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import * as THREE from "three";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { qualitySpec, VIZ_PALETTES } from "@/lib/viz/presets";
import type { VizQuality, VizSettings } from "@/lib/viz/types";
import { VizLighting } from "./Lighting";
import { VizEnvironment } from "./SceneEnvironment";
import { Backdrop, PostFX, type PostFXOptions } from "./PostFX";

export type VizCanvasFx = PostFXOptions & { backdrop?: boolean };

export type VizOrbitConfig = {
  enabled?: boolean;
  enablePan?: boolean;
  rotateSpeed?: number;
  zoomSpeed?: number;
  minDistance?: number;
  maxDistance?: number;
  minPolarAngle?: number;
  maxPolarAngle?: number;
  target?: [number, number, number];
  autoRotateSpeed?: number;
};

export type VizCanvasProps = {
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  cameraPosition?: [number, number, number];
  fov?: number;
  near?: number;
  far?: number;
  orbit?: VizOrbitConfig | false;
  resetSignal?: number;
  /** Cinematic finishing layer. Enabled by default; pass `false` to disable. */
  fx?: boolean | VizCanvasFx;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onPointerMissed?: () => void;
};

/** Cap 3D quality on low-power hardware or touch devices. Explicit "performance" always wins. */
function adaptiveQuality(id: VizQuality): VizQuality {
  if (typeof navigator === "undefined") return id;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  const coarse = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const lowPower = cores <= 4 || memory <= 4;
  if (id === "high" && (lowPower || coarse)) return "balanced";
  if (id === "balanced" && lowPower && coarse) return "performance";
  return id;
}

function ControlsRig({
  orbit,
  settings,
  reducedMotion,
  resetSignal,
}: {
  orbit: VizOrbitConfig;
  settings: VizSettings;
  reducedMotion: boolean;
  resetSignal: number;
}) {
  const controlsRef = useRef<any>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    try {
      controlsRef.current?.reset?.();
    } catch {
      /* ignore */
    }
  }, [resetSignal]);
  const autoRotate = Boolean(settings.autoRotate) && !reducedMotion && settings.motion > 0;
  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={orbit.enabled !== false}
      enablePan={orbit.enablePan ?? false}
      enableDamping
      dampingFactor={0.08}
      rotateSpeed={orbit.rotateSpeed ?? 0.6}
      zoomSpeed={orbit.zoomSpeed ?? 0.7}
      minDistance={orbit.minDistance ?? 1.6}
      maxDistance={orbit.maxDistance ?? 12}
      minPolarAngle={orbit.minPolarAngle ?? 0.2}
      maxPolarAngle={orbit.maxPolarAngle ?? Math.PI - 0.2}
      target={orbit.target ?? [0, 0, 0]}
      autoRotate={autoRotate}
      autoRotateSpeed={(orbit.autoRotateSpeed ?? 0.55) * Math.max(0.25, settings.speed)}
    />
  );
}

export function VizCanvas({
  settings,
  reducedMotion,
  active,
  cameraPosition = [0, 1.2, 5.2],
  fov = 40,
  near = 0.05,
  far = 300,
  orbit = {},
  resetSignal = 0,
  fx = {},
  children,
  className,
  style,
  onPointerMissed,
}: VizCanvasProps) {
  const q = qualitySpec(adaptiveQuality(settings.quality));
  const orbitCfg: VizOrbitConfig = orbit === false ? { enabled: false } : orbit;
  const fxOn = fx !== false;
  const fxOpts: VizCanvasFx = typeof fx === "object" ? fx : {};
  const palette = VIZ_PALETTES[settings.palette] ?? VIZ_PALETTES.aurora;
  const { backdrop: withBackdrop = true, ...postOpts } = fxOpts;
  return (
    <div className={className ?? "h-full w-full"} style={style}>
      <Canvas
        frameloop={active ? "always" : "never"}
        dpr={q.dpr}
        gl={{ antialias: q.antialias, alpha: true, powerPreference: "high-performance" }}
        camera={{ fov, near, far, position: cameraPosition }}
        onPointerMissed={onPointerMissed}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.1;
          gl.domElement.style.touchAction = "pan-y";
        }}
      >
        <VizLighting preset={settings.lighting} />
        <VizEnvironment preset={settings.lighting} />
        {fxOn && withBackdrop && <Backdrop palette={palette} />}
        {children}
        {fxOn && (
          <PostFX
            bloom={postOpts.bloom ?? 0.5}
            threshold={postOpts.threshold ?? 0.72}
            radius={postOpts.radius ?? 0.62}
            vignette={postOpts.vignette ?? 0.5}
            grain={postOpts.grain ?? 0.026}
            dof={postOpts.dof ?? false}
            focus={postOpts.focus ?? 6}
          />
        )}
        {orbit !== false && (
          <ControlsRig orbit={orbitCfg} settings={settings} reducedMotion={reducedMotion} resetSignal={resetSignal} />
        )}
      </Canvas>
    </div>
  );
}

export default VizCanvas;
