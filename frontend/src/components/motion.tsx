"use client";

/**
 * Shared motion primitives: animated numbers and scroll reveals.
 * Both respect the user's reduced-motion preference and the app's reduce-motion class.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";

function prefersStill(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
      window.localStorage.getItem("avel.reduced_motion") === "1" ||
      document.documentElement.classList.contains("reduce-motion")
    );
  } catch {
    return false;
  }
}

/** Smoothly tweens from the previous value to the new value. Renders instantly when still. */
export function AnimatedNumber({
  value,
  format,
  duration = 0.65,
  className = "",
  fallback = "—",
}: {
  value: number | null | undefined;
  format?: (value: number) => string;
  duration?: number;
  className?: string;
  fallback?: string;
}) {
  const reduced = useReducedMotion();
  const formatRef = useRef(format);
  formatRef.current = format;
  const prevRef = useRef<number | null>(typeof value === "number" && Number.isFinite(value) ? value : null);
  const [display, setDisplay] = useState<number | null>(prevRef.current);

  useEffect(() => {
    if (value === null || value === undefined || !Number.isFinite(value)) {
      prevRef.current = null;
      setDisplay(null);
      return;
    }
    const from = prevRef.current;
    if (from === null || from === value || reduced || prefersStill()) {
      prevRef.current = value;
      setDisplay(value);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const ms = Math.max(120, duration * 1000);
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = from + (value - from) * eased;
      setDisplay(current);
      if (t < 1) raf = requestAnimationFrame(step);
      else prevRef.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, reduced]);

  const fmt = formatRef.current || ((n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
  return (
    <span className={className} aria-label={value !== null && value !== undefined && Number.isFinite(value) ? fmt(value) : fallback}>
      {display === null ? fallback : fmt(display)}
    </span>
  );
}

/** Fade-and-rise on first view. Use sparingly for section groups, not dense tables. */
export function Reveal({
  children,
  delay = 0,
  y = 12,
  className = "",
  once = true,
}: {
  children: ReactNode;
  delay?: number;
  y?: number;
  className?: string;
  once?: boolean;
}) {
  const reduced = useReducedMotion();
  if (reduced) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once, margin: "0px 0px -60px 0px" }}
      transition={{ duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

/** Spring press feedback for primary tiles and cards. */
export function Pressable({
  children,
  className = "",
  onClick,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const reduced = useReducedMotion();
  if (reduced) {
    return (
      <button type="button" className={className} onClick={onClick}>
        {children}
      </button>
    );
  }
  return (
    <motion.button type="button" className={className} onClick={onClick} whileHover={{ y: -2 }} whileTap={{ scale: 0.985 }} transition={{ type: "spring", stiffness: 420, damping: 30 }}>
      {children}
    </motion.button>
  );
}
