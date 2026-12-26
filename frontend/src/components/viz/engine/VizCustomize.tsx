"use client";

/**
 * Consistent customisation drawer for every visualization.
 * Simple presets first; camera, material, lighting, colour, animation and
 * quality controls sit under "Advanced controls". Data layers stay with each
 * visualization's own controls so only real layers are offered.
 */
import { useEffect } from "react";
import { RotateCcw, X } from "lucide-react";
import { useVizSettings } from "@/lib/viz/prefs";
import {
  VIZ_BACKGROUNDS,
  VIZ_LIGHTING,
  VIZ_MATERIALS,
  VIZ_PALETTES,
  VIZ_PRESET_NAMES,
  VIZ_QUALITY,
} from "@/lib/viz/presets";
import type { VizSettings } from "@/lib/viz/types";
import { cn } from "@/lib/format";

const PANEL_BTN =
  "rounded-lg border px-2 py-1.5 text-[11.5px] font-medium transition-colors disabled:opacity-40";
const PANEL_BTN_ON = "border-[#c6f75a]/60 bg-[#c6f75a]/15 text-[#c9f5ec]";
const PANEL_BTN_OFF = "border-white/10 bg-white/[0.03] text-[#a9bac9] hover:border-white/25 hover:text-white";

function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: { id: T; name: string; hint?: string }[];
  onChange: (value: T) => void;
  hint?: string;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <p className="text-[11px] font-medium text-[#c3d2df]">{label}</p>
        {hint && <p className="text-[10px] text-[#7f93a8]">{hint}</p>}
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            title={o.hint}
            aria-pressed={value === o.id}
            onClick={() => onChange(o.id)}
            className={cn(PANEL_BTN, value === o.id ? PANEL_BTN_ON : PANEL_BTN_OFF)}
          >
            {o.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-[11.5px] text-[#c3d2df]">{label}</span>
        <span className="num text-[11px] text-[#8fa5b8]">{display}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-[#c6f75a]"
        style={{ accentColor: "#c6f75a" }}
      />
    </label>
  );
}

export function VizCustomize({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, update, applyPreset, reset } = useVizSettings();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const palette = VIZ_PALETTES[settings.palette];
  const lighting = VIZ_LIGHTING.find((l) => l.id === settings.lighting)?.name ?? settings.lighting;
  const material = VIZ_MATERIALS.find((m) => m.id === settings.material)?.name ?? settings.material;
  const background = VIZ_BACKGROUNDS.find((b) => b.id === settings.background)?.name ?? settings.background;
  const quality = VIZ_QUALITY.find((q) => q.id === settings.quality)?.name ?? settings.quality;

  return (
    <>
      <button type="button" className="fixed inset-0 z-[92] cursor-default bg-black/45" aria-label="Close customisation" onClick={onClose} tabIndex={-1} />
      <aside
        className="fixed inset-y-0 right-0 z-[93] flex w-[min(400px,95vw)] flex-col border-l border-white/10 bg-[#0a111c]/97 text-[#e6eef5] shadow-2xl backdrop-blur-xl"
        role="dialog"
        aria-modal="true"
        aria-label="Customise visualization"
      >
        <header className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#7f93a8]">Visualization appearance</p>
            <h2 className="mt-0.5 text-[15px] font-medium">Customise visualization</h2>
          </div>
          <button type="button" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 text-[#b9c9d7] hover:bg-white/10 hover:text-white" aria-label="Close customisation">
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <section>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Presets</p>
            <div className="grid grid-cols-2 gap-2">
              {VIZ_PRESET_NAMES.map((p) => {
                const active = settings.preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    title={p.hint}
                    aria-pressed={active}
                    onClick={() => applyPreset(p.id)}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-left transition-colors",
                      active ? "border-[#c6f75a]/55 bg-[#c6f75a]/10" : "border-white/10 bg-white/[0.025] hover:border-white/25",
                    )}
                  >
                    <span className={cn("block text-[12.5px] font-medium", active ? "text-[#d6f7f1]" : "text-[#dbe5ed]")}>{p.name}</span>
                    <span className="mt-0.5 block text-[10.5px] leading-snug text-[#8498ab]">{p.hint}</span>
                  </button>
                );
              })}
            </div>
            {settings.preset === "custom" && <p className="mt-2 text-[10.5px] text-[#8fa5b8]">Your own mix of settings. Pick a preset above to start again.</p>}
          </section>

          <section className="rounded-xl border border-white/10 bg-white/[0.025] px-3.5 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Current look</p>
            <p className="mt-1 text-[12px] text-[#dbe5ed]">
              {lighting} light · {material} · {palette.name} palette · {background} · {quality} quality
            </p>
            <div className="mt-2 flex items-center gap-1.5" aria-hidden="true">
              {[palette.accent, palette.accent2, palette.up, palette.down, palette.cool, palette.hot, palette.neutral].map((c) => (
                <span key={c} className="h-4 w-4 rounded-full border border-white/20" style={{ backgroundColor: c }} />
              ))}
            </div>
          </section>

          <details className="group rounded-xl border border-white/10 bg-white/[0.02] px-3.5 py-3">
            <summary className="cursor-pointer list-none text-[12px] font-medium text-[#dbe5ed] marker:hidden">
              <span className="inline-flex items-center justify-between gap-3">
                Advanced controls
                <span className="text-[10.5px] font-normal text-[#7f93a8] group-open:hidden">Camera, materials, lighting, colour, motion</span>
              </span>
            </summary>
            <div className="mt-4 space-y-5">
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Camera</p>
                <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[12px] text-[#c3d2df]">
                  <span>Auto-rotate when idle</span>
                  <input
                    type="checkbox"
                    checked={settings.autoRotate}
                    onChange={(e) => update({ autoRotate: e.target.checked })}
                    className="h-4 w-4 accent-[#c6f75a]"
                  />
                </label>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-[#7f93a8]">Drag to rotate and scroll or pinch to zoom. Use "Reset view" above the stage to return to the starting camera.</p>
              </div>

              <Seg label="Material" value={settings.material} options={VIZ_MATERIALS} onChange={(v) => update({ material: v })} />
              <Seg label="Lighting" value={settings.lighting} options={VIZ_LIGHTING} onChange={(v) => update({ lighting: v })} />

              <div>
                <p className="mb-1.5 text-[11px] font-medium text-[#c3d2df]">Colour palette</p>
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Colour palette">
                  {Object.values(VIZ_PALETTES).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={settings.palette === p.id}
                      onClick={() => update({ palette: p.id as VizSettings["palette"] })}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11.5px] transition-colors",
                        settings.palette === p.id ? PANEL_BTN_ON : PANEL_BTN_OFF,
                      )}
                    >
                      <span>{p.name}</span>
                      <span className="flex -space-x-1" aria-hidden="true">
                        <span className="h-3 w-3 rounded-full border border-black/30" style={{ backgroundColor: p.accent }} />
                        <span className="h-3 w-3 rounded-full border border-black/30" style={{ backgroundColor: p.up }} />
                        <span className="h-3 w-3 rounded-full border border-black/30" style={{ backgroundColor: p.down }} />
                      </span>
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-[#7f93a8]">Positive values stay green-leaning, negative values stay red-leaning, so colour never hides direction.</p>
              </div>

              <Seg label="Background" value={settings.background} options={VIZ_BACKGROUNDS} onChange={(v) => update({ background: v })} />
              <Seg label="Render quality" value={settings.quality} options={VIZ_QUALITY} onChange={(v) => update({ quality: v })} hint={qualitySpecHint(settings.quality)} />

              <div className="space-y-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Animation</p>
                <Slider label="Motion intensity" value={settings.motion} min={0} max={1.5} step={0.05} display={settings.motion === 0 ? "Still" : `${Math.round(settings.motion * 100)}%`} onChange={(v) => update({ motion: v })} />
                <Slider label="Speed" value={settings.speed} min={0.5} max={2} step={0.05} display={`${settings.speed.toFixed(2)}×`} onChange={(v) => update({ speed: v })} />
                <Slider label="Particle density" value={settings.particleDensity} min={0.25} max={1.5} step={0.05} display={`${Math.round(settings.particleDensity * 100)}%`} onChange={(v) => update({ particleDensity: v })} />
                <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[12px] text-[#c3d2df]">
                  <span>Show labels and annotations</span>
                  <input
                    type="checkbox"
                    checked={settings.showLabels}
                    onChange={(e) => update({ showLabels: e.target.checked })}
                    className="h-4 w-4 accent-[#c6f75a]"
                  />
                </label>
              </div>

              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Data</p>
                <p className="text-[11px] leading-relaxed text-[#8fa5b8]">
                  Data layers, periods and filters are specific to each view. Use the controls directly above the stage; only layers backed by real or clearly labelled demo data are offered.
                </p>
              </div>
            </div>
          </details>

          <div className="flex items-center justify-between gap-3 pb-2">
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-[11.5px] text-[#b9c9d7] transition-colors hover:border-white/25 hover:text-white"
            >
              <RotateCcw size={12} /> Reset all settings
            </button>
            <span className="text-[10.5px] text-[#7f93a8]">Saved to your profile</span>
          </div>
        </div>
      </aside>
    </>
  );
}

function qualitySpecHint(id: VizSettings["quality"]): string {
  if (id === "high") return "Sharpest";
  if (id === "performance") return "Fastest";
  return "Default";
}
