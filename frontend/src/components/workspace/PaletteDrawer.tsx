"use client";

/**
 * Add-panel drawer: workspace widgets and 3D visualizations from the library.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Boxes, Plus, Search, X } from "lucide-react";
import { VIZ_CATALOG } from "@/lib/viz/catalog";
import { cn } from "@/lib/format";
import { WIDGET_META, WIDGET_ORDER, type WidgetType } from "./types";
import { DECK_INPUT, DECK_ICON_BTN, widgetIcon } from "./ui";

export function PaletteDrawer({
  open,
  onClose,
  onAddWidget,
  onAddViz,
}: {
  open: boolean;
  onClose: () => void;
  onAddWidget: (type: WidgetType) => void;
  onAddViz: (vizId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  const q = query.trim().toLowerCase();
  const widgets = useMemo(
    () =>
      WIDGET_ORDER.map((type) => WIDGET_META[type]).filter((m) => {
        if (!q) return true;
        return `${m.label} ${m.description} ${m.type}`.toLowerCase().includes(q);
      }),
    [q],
  );
  const flagship = useMemo(
    () =>
      VIZ_CATALOG.filter((v) => v.size === "flagship").filter((v) => {
        if (!q) return true;
        return `${v.title} ${v.tagline} ${v.tags.join(" ")} 3d visualization`.toLowerCase().includes(q);
      }),
    [q],
  );
  const compact = useMemo(
    () =>
      VIZ_CATALOG.filter((v) => v.size === "compact").filter((v) => {
        if (!q) return true;
        return `${v.title} ${v.tagline} ${v.tags.join(" ")} compact 3d`.toLowerCase().includes(q);
      }),
    [q],
  );

  if (!open || typeof document === "undefined") return null;
  const nothing = widgets.length === 0 && flagship.length === 0 && compact.length === 0;

  return createPortal(
    <>
      <button type="button" tabIndex={-1} aria-label="Close add panel drawer" className="fixed inset-0 z-[100] cursor-default bg-black/55 backdrop-blur-sm" onClick={onClose} />
      <aside
        className="drawer-panel fixed inset-y-0 right-0 z-[101] flex w-[min(430px,95vw)] flex-col border-l border-white/12 bg-[#0a121d] text-[#e8eff5] shadow-[0_0_80px_-10px_rgba(0,0,0,0.8)]"
        role="dialog"
        aria-modal="true"
        aria-label="Add a panel"
      >
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#7f93a8]">Command center</p>
            <h2 className="mt-0.5 text-[15px] font-medium text-[#f1f5f8]">Add a panel</h2>
          </div>
          <button type="button" onClick={onClose} className={DECK_ICON_BTN} aria-label="Close add panel drawer">
            <X size={16} />
          </button>
        </header>

        <div className="border-b border-white/[0.06] px-4 py-3">
          <label className="relative block">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6e8296]" aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search widgets and 3D visualizations"
              className={cn(DECK_INPUT, "pl-8")}
              aria-label="Search panels"
            />
          </label>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
          {nothing && <p className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-4 text-center text-[12px] text-[#8fa5b8]">No panels match “{query}”. Try a shorter search.</p>}

          {widgets.length > 0 && (
            <section>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7f93a8]">Widgets</p>
              <ul className="space-y-1.5">
                {widgets.map((m) => {
                  const Icon = widgetIcon(m.type);
                  return (
                    <li key={m.type} className="flex items-start gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-[#9fb6c9]">
                        <Icon size={13} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12.5px] font-medium text-[#e6eef5]">{m.label}</span>
                        <span className="mt-0.5 block text-[10.5px] leading-relaxed text-[#8498ab]">{m.description}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onAddWidget(m.type)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#8ea9ff]/35 bg-[#8ea9ff]/[0.08] px-2 py-1 text-[10.5px] font-medium text-[#c7d4ff] transition-colors hover:border-[#8ea9ff]/60 hover:bg-[#8ea9ff]/[0.15]"
                        aria-label={`Add ${m.label} panel`}
                      >
                        <Plus size={11} /> Add
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {[
            { label: "3D visualizations · flagship", items: flagship },
            { label: "3D visualizations · compact", items: compact },
          ].map((section) =>
            section.items.length > 0 ? (
              <section key={section.label}>
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7f93a8]">{section.label}</p>
                <ul className="space-y-1.5">
                  {section.items.map((v) => (
                    <li key={v.id} className="flex items-start gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
                      <span
                        className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10"
                        style={{ backgroundColor: `${v.accent}1f`, color: v.accent }}
                      >
                        <Boxes size={13} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12.5px] font-medium text-[#e6eef5]">{v.title}</span>
                        <span className="mt-0.5 block text-[10.5px] leading-relaxed text-[#8498ab]">{v.tagline}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onAddViz(v.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#8ea9ff]/35 bg-[#8ea9ff]/[0.08] px-2 py-1 text-[10.5px] font-medium text-[#c7d4ff] transition-colors hover:border-[#8ea9ff]/60 hover:bg-[#8ea9ff]/[0.15]"
                        aria-label={`Add ${v.title} visualization`}
                      >
                        <Plus size={11} /> Add
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}

          <p className="border-t border-white/[0.06] pt-3 text-[10.5px] leading-relaxed text-[#7f93a8]">
            Visualizations render real, data-bound scenes and follow your appearance settings. Panels with a link badge follow the workspace active asset.
          </p>
        </div>
      </aside>
    </>,
    document.body,
  );
}
