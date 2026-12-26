"use client";

// Reusable liquid-glass context menu. Render it conditionally with coordinates
// (for example from an onContextMenu handler) and close it with onClose.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";

export interface ContextMenuItem {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  header?: string;
}

const EDGE = 8;

export function ContextMenu({ x, y, items, onClose, header }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });

  // Measure once, then clamp inside the viewport so the menu is never cut off.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      setPos({ left: x, top: y, ready: true });
      return;
    }
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = x;
    let top = y;
    if (left + rect.width + EDGE > vw) left = Math.max(EDGE, x - rect.width);
    if (top + rect.height + EDGE > vh) top = Math.max(EDGE, y - rect.height);
    left = Math.max(EDGE, Math.min(left, vw - rect.width - EDGE));
    top = Math.max(EDGE, Math.min(top, vh - rect.height - EDGE));
    setPos({ left, top, ready: true });
    const first = el.querySelector<HTMLButtonElement>("button[role='menuitem']:not(:disabled)");
    first?.focus({ preventScroll: true });
  }, [x, y, items.length]);

  useEffect(() => {
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (!ref.current) return;
      const buttons = Array.from(ref.current.querySelectorAll<HTMLButtonElement>("button[role='menuitem']:not(:disabled)"));
      if (buttons.length === 0) return;
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        buttons[(current + 1 + buttons.length) % buttons.length]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        buttons[(current - 1 + buttons.length) % buttons.length]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        buttons[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        buttons[buttons.length - 1]?.focus();
      }
    };
    const close = () => onClose();
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("touchstart", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    // Capture scroll on any ancestor (menus live on dense scrolling pages).
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("touchstart", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={header ? `${header} context menu` : "Context menu"}
      className="glass-strong rise-in fixed z-[130] min-w-[190px] max-w-[260px] rounded-xl py-1.5"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {header && (
        <p className="truncate px-3 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted" title={header}>
          {header}
        </p>
      )}
      {items.map((item, i) => (
        <button
          key={`${item.label}-${i}`}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            onClose();
            item.onClick();
          }}
          className={cn(
            "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[12.5px] transition-colors",
            "hover:bg-surface-2/80 focus:bg-surface-2/80 focus:outline-none",
            item.danger ? "text-down hover:bg-down/10 focus:bg-down/10" : "text-ink/90",
            item.disabled && "cursor-not-allowed opacity-45",
          )}
        >
          {item.icon && <span className={cn("grid h-4 w-4 shrink-0 place-items-center", item.danger ? "text-down" : "text-muted")}>{item.icon}</span>}
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.hint && <span className="shrink-0 font-mono text-[10px] text-muted">{item.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export default ContextMenu;
