"use client";

/**
 * Keeps the designed camera framing on narrow (portrait) canvases.
 * On wide stages the camera stays exactly at `position`; on narrow stages it
 * pulls back along the same view line so the whole instrument stays in frame.
 */
import { useEffect } from "react";
import { useThree } from "@react-three/fiber";

export function ResponsiveCamera({
  position,
  target = [0, 0, 0],
  threshold = 1.15,
  maxScale = 1.7,
}: {
  position: [number, number, number];
  target?: [number, number, number];
  threshold?: number;
  maxScale?: number;
}) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const [px, py, pz] = position;
  const [tx, ty, tz] = target;

  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    const k = aspect < threshold ? Math.min(maxScale, threshold / aspect) : 1;
    camera.position.set(tx + (px - tx) * k, ty + (py - ty) * k, tz + (pz - tz) * k);
    camera.lookAt(tx, ty, tz);
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height, px, py, pz, tx, ty, tz, threshold, maxScale]);

  return null;
}

export default ResponsiveCamera;
