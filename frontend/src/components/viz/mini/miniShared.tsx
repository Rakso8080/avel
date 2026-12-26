"use client";

/** Small shared UI pieces for the compact 3D widgets. */
import type { CSSProperties, ReactNode } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/format";

export const MINI_SELECT =
  "h-7 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] text-[#dfe8ee] outline-none transition-colors hover:border-white/25 focus:border-[#c6f75a]/60";
export const MINI_LABEL = "text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]";

export function MiniSeg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label?: string;
  value: T;
  options: { id: T; name: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      {label && <span className={MINI_LABEL}>{label}</span>}
      <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label={label ?? "Options"}>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={value === o.id}
            onClick={() => onChange(o.id)}
            className={cn(
              "rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors",
              value === o.id ? "bg-[#c6f75a]/85 text-[#061019]" : "text-[#93a6ba] hover:text-white",
            )}
          >
            {o.name}
          </button>
        ))}
      </div>
    </div>
  );
}

export function OverlayCard({
  children,
  className = "",
  style,
  interactive = false,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  interactive?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border border-white/10 bg-[#060d18]/84 px-2.5 py-1.5 text-[11px] leading-snug text-[#e4ecf2] shadow-lg backdrop-blur-md",
        interactive ? "pointer-events-auto" : "pointer-events-none",
        className,
      )}
      style={style}
    >
      {children}
    </div>
  );
}

export function MiniLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex h-full items-center justify-center gap-2 text-[11.5px] text-[#93a6ba]" role="status">
      <Loader2 size={14} className="animate-spin" /> {label}
    </div>
  );
}

export function MiniError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-5 text-center">
      <TriangleAlert size={18} className="text-[#ffb056]" />
      <p className="text-[12px] font-medium text-[#eef4f8]">Data unavailable</p>
      <p className="max-w-xs text-[11px] leading-relaxed text-[#93a6ba]">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-[#dfe8ee] transition-colors hover:bg-white/[0.08]">
          Try again
        </button>
      )}
    </div>
  );
}

export function MiniEmpty({ title, body, href, cta }: { title: string; body: string; href?: string; cta?: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <p className="text-[12.5px] font-medium text-[#eef4f8]">{title}</p>
      <p className="max-w-xs text-[11px] leading-relaxed text-[#93a6ba]">{body}</p>
      {href && cta && (
        <a href={href} className="pointer-events-auto mt-1 rounded-lg border border-[#c6f75a]/35 bg-[#c6f75a]/10 px-2.5 py-1 text-[11px] font-medium text-[#d6f7a0] transition-colors hover:bg-[#c6f75a]/20">
          {cta}
        </a>
      )}
    </div>
  );
}

export function LegendDots({ items }: { items: { color: string; label: string }[] }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1 text-[9.5px] text-[#a9bac9]">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: it.color }} aria-hidden="true" />
          {it.label}
        </span>
      ))}
    </span>
  );
}
