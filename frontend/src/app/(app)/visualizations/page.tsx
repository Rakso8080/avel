"use client";

/**
 * Visualization Library (/visualizations) — the catalogue of 3D views in this build.
 * Cards, filters and favourites are metadata only; each scene loads on demand from
 * its detail route. Roadmap items are shown honestly as "needs data feed" and have
 * no placeholder scenes.
 */
import { useMemo, useState, type ComponentType } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle2,
  Compass,
  Database,
  Gauge,
  Info,
  Layers,
  Maximize2,
  Palette,
  PauseCircle,
  Plus,
  Search,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { MastButton, Masthead, SectionHead } from "@/components/editorial";
import { AnimatedNumber, Reveal } from "@/components/motion";
import { VizGlyphArt } from "@/components/viz/library/VizGlyphArt";
import { useVizSettings } from "@/lib/viz/prefs";
import {
  VIZ_CATALOG,
  VIZ_CATEGORIES,
  VIZ_ROADMAP,
  type VizDefinition,
} from "@/lib/viz/catalog";
import type { VizCategoryId } from "@/lib/viz/types";
import { useScreenReporter } from "@/lib/screen";
import { cn } from "@/lib/format";

type CategoryFilter = VizCategoryId | "all";

const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(VIZ_CATEGORIES.map((c) => [c.id, c.label]));

const ENGINE_FACTS: { icon: ComponentType<{ size?: number | string; className?: string }>; title: string; body: string }[] = [
  {
    icon: Compass,
    title: "One camera and orbit model",
    body: "Every scene uses the same drag, wheel and pinch controls with shared limits, damping, auto-rotate and a reset view button.",
  },
  {
    icon: Palette,
    title: "Lighting, material and palette presets",
    body: "Cinematic, Ember, Studio, Daylight, Performance and Still presets, plus advanced control over materials, lighting, colour, motion and quality.",
  },
  {
    icon: Gauge,
    title: "Three quality levels",
    body: "High, Balanced and Performance change pixel density and scene detail. Presets are saved to your profile and apply across the app.",
  },
  {
    icon: Sparkles,
    title: "AI actions from structured context",
    body: "Ask AI buttons send the selected asset, country, layer, period and data label to Screen Intelligence — never screenshots. Answers are saved to Research.",
  },
  {
    icon: Maximize2,
    title: "Fullscreen and customisation",
    body: "Any visualization expands to a focused full-screen stage. The customisation drawer sits beside the scene so changes are visible at once.",
  },
  {
    icon: PauseCircle,
    title: "Quiet when off screen",
    body: "Scenes pause when they leave the viewport or the tab is hidden, and honour reduced-motion settings for both the app and the system.",
  },
];

function vizCategoryLabel(v: VizDefinition): string {
  return CATEGORY_LABEL[v.category] ?? v.category;
}

function VizCard({
  viz,
  index,
  favorite,
  onToggleFavorite,
}: {
  viz: VizDefinition;
  index: number;
  favorite: boolean;
  onToggleFavorite: (id: string) => void;
}) {
  const flagship = viz.size === "flagship";
  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line/80 bg-surface shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/35 hover:shadow-lift">
      <Link
        href={`/visualizations/${viz.id}`}
        className="relative block aspect-[16/9] overflow-hidden bg-[#060d18] focus-visible:outline-offset-[-3px]"
        aria-label={`Open ${viz.title}`}
      >
        <span
          className="absolute inset-0"
          style={{
            background: `radial-gradient(120% 95% at 80% 8%, ${viz.accent}30, transparent 56%), linear-gradient(160deg, #0a1626 0%, #060d18 56%, #040810 100%)`,
          }}
        />
        <VizGlyphArt glyph={viz.glyph} accent={viz.accent} className="absolute inset-0 h-full w-full transition-transform duration-500 ease-out group-hover:scale-[1.035]" />
        <span className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-gradient-to-b from-black/45 to-transparent p-3">
          <span className="min-w-0">
            <span className="block font-mono text-[10px] tracking-[0.16em] text-white/45">{String(index + 1).padStart(2, "0")}</span>
            <span className="mt-0.5 block truncate text-[10px] font-semibold uppercase tracking-[0.16em] text-white/75">{vizCategoryLabel(viz)}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/15 bg-black/35 px-2 py-0.5 text-[9.5px] font-medium uppercase tracking-[0.12em] text-white/80 backdrop-blur-sm">
            {flagship ? "Flagship" : "Compact 3D"}
          </span>
        </span>
        <span
          className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/55 to-transparent p-3 pt-8"
        >
          <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-white/70">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: viz.accent }} aria-hidden="true" />
            Data-bound 3D view
          </span>
          <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
            Open <ArrowUpRight size={11} />
          </span>
        </span>
      </Link>

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <h3 className="font-display text-[1.18rem] leading-[1.18] tracking-[-0.01em] text-ink">
          <Link href={`/visualizations/${viz.id}`} className="hover:text-accent">
            {viz.title}
          </Link>
        </h3>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{viz.tagline}</p>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {viz.tags.slice(0, 3).map((tag) => (
            <span key={tag} className="rounded-full border border-line/80 bg-surface-2/50 px-2 py-0.5 text-[10px] font-medium text-muted">
              {tag}
            </span>
          ))}
        </div>

        <p className="mt-3 line-clamp-2 text-[11.5px] leading-relaxed text-muted" title={viz.dataNeeds}>
          <span className="font-medium text-ink/75">Data · </span>
          {viz.dataNeeds}
        </p>

        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-4">
          <Link href={`/visualizations/${viz.id}`} className="btn btn-primary btn-sm">
            Open <ArrowUpRight size={12} />
          </Link>
          <Link
            href={`/workspaces?add=${viz.id}`}
            className="btn btn-sm"
            title="Add this visualization to a workspace in the Command Center"
            aria-label={`Add ${viz.title} to a workspace`}
          >
            <Plus size={12} /> Workspace
          </Link>
          <button
            type="button"
            onClick={() => onToggleFavorite(viz.id)}
            aria-pressed={favorite}
            aria-label={favorite ? `Remove ${viz.title} from favorites` : `Save ${viz.title} to favorites`}
            title={favorite ? "Saved to favorites" : "Save to favorites"}
            className={cn(
              "ml-auto grid h-[30px] w-[30px] place-items-center rounded-md border transition-colors",
              favorite ? "border-accent-2/55 bg-accent-2/10 text-accent-2" : "border-line/80 text-muted hover:border-accent/40 hover:text-ink",
            )}
          >
            <Star size={13} fill={favorite ? "currentColor" : "none"} />
          </button>
        </div>
      </div>
    </article>
  );
}

export default function VisualizationsLibraryPage() {
  const { favorites, toggleFavorite } = useVizSettings();
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [favOnly, setFavOnly] = useState(false);

  const flagshipCount = VIZ_CATALOG.filter((v) => v.size === "flagship").length;
  const compactCount = VIZ_CATALOG.filter((v) => v.size === "compact").length;
  const favCount = favorites.filter((id) => VIZ_CATALOG.some((v) => v.id === id)).length;

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: VIZ_CATALOG.length };
    for (const v of VIZ_CATALOG) map[v.category] = (map[v.category] ?? 0) + 1;
    return map;
  }, []);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return VIZ_CATALOG.filter((v) => {
      if (category !== "all" && v.category !== category) return false;
      if (favOnly && !favorites.includes(v.id)) return false;
      if (q) {
        const hay = `${v.title} ${v.tagline} ${v.tags.join(" ")} ${v.dataNeeds} ${v.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [category, favOnly, favorites, q]);

  const hasFilters = category !== "all" || favOnly || q.length > 0;
  const clearFilters = () => {
    setCategory("all");
    setFavOnly(false);
    setQuery("");
  };

  const categoryLabel = CATEGORY_LABEL[category] ?? category;
  useScreenReporter(
    "visualizations",
    useMemo(
      () => ({
        visualization: "Visualization Library",
        filters: [categoryLabel, ...(favOnly ? ["Favorites only"] : []), ...(q ? [`Search: ${query.trim()}`] : [])],
        note: `${filtered.length} of ${VIZ_CATALOG.length} visualizations shown`,
        data_source: "Catalog metadata; live/demo labels appear inside each visualization",
      }),
      [categoryLabel, favOnly, q, query, filtered.length],
    ),
  );

  return (
    <div className="mx-auto max-w-[1320px] space-y-8 pb-6">
      <Masthead
        kicker="Visualization Library · 3D market intelligence"
        title="Visualization Library"
        subtitle="Real 3D views bound to the same market-data layer as every table and chart. Open a view, switch its layers, ask the AI desk what you are looking at, then place it in your own workspace. Nothing here is decoration: every marker, surface and arc is computed from data or labelled as illustrative."
        meta={
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[#b8f24a]" />
              <AnimatedNumber value={VIZ_CATALOG.length} className="num" /> views in this build
            </span>
            <span className="hidden sm:inline" aria-hidden="true">·</span>
            <span><AnimatedNumber value={flagshipCount} className="num" /> flagship · <AnimatedNumber value={compactCount} className="num" /> compact</span>
            <span className="hidden md:inline" aria-hidden="true">·</span>
            <span className="hidden md:inline">Shared engine</span>
          </>
        }
        actions={
          <>
            <MastButton primary href="/workspaces">
              Open Command Center <ArrowUpRight size={12} />
            </MastButton>
            <MastButton href="/world">World Monitor</MastButton>
            <MastButton href="/research">Research</MastButton>
          </>
        }
      />

      {/* 01 — Catalog */}
      <section id="catalog" className="space-y-4">
        <div className="card overflow-hidden">
          <div className="flex flex-col gap-3 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search visualizations, assets, data needs…"
                  aria-label="Search visualizations"
                  className="input h-9 pl-9 pr-9 text-[13px]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-ink"
                    aria-label="Clear search"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setFavOnly((v) => !v)}
                aria-pressed={favOnly}
                className={cn(
                  "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[12px] font-medium transition-colors",
                  favOnly ? "border-accent-2/55 bg-accent-2/10 text-accent-2" : "border-line/80 bg-surface text-muted hover:border-accent/40 hover:text-ink",
                )}
                title="Show saved visualizations only"
              >
                <Star size={13} fill={favOnly ? "currentColor" : "none"} />
                Favorites only
                <span className="num rounded-full border border-current/25 px-1.5 py-0.5 text-[10px] leading-none">{favCount}</span>
              </button>
              {hasFilters && (
                <button type="button" onClick={clearFilters} className="btn btn-ghost btn-sm h-9">
                  <X size={12} /> Clear filters
                </button>
              )}
            </div>

            <div className="hide-scrollbar flex items-center gap-1 overflow-x-auto border-t border-line/60 pt-3" role="tablist" aria-label="Visualization categories">
              {VIZ_CATEGORIES.map((c) => {
                const active = category === c.id;
                const count = c.id === "all" ? counts.all : counts[c.id] ?? 0;
                if (count === 0 && c.id !== "all") return null;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={c.hint}
                    onClick={() => setCategory(c.id as CategoryFilter)}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors",
                      active ? "border-accent/55 bg-accent/[0.09] text-accent" : "border-line/75 bg-surface/60 text-muted hover:border-accent/35 hover:text-ink",
                    )}
                  >
                    {c.label}
                    <span className="num text-[10.5px] opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-0.5">
          <p className="text-[11.5px] text-muted">
            Showing <span className="num font-medium text-ink">{filtered.length}</span> of <span className="num">{VIZ_CATALOG.length}</span> visualizations
            {category !== "all" && <> · {categoryLabel}</>}
            {favOnly && <> · favorites</>}
            {q && <> · “{query.trim()}”</>}
          </p>
          <p className="inline-flex items-start gap-1.5 text-[11px] leading-relaxed text-muted">
            <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            Same data layer as the tables. Live or delayed data is labelled; otherwise values show as simulated demo.
          </p>
        </div>

        {filtered.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl border border-line bg-surface-2/60 text-muted">
              <Search size={18} />
            </span>
            <div>
              <h2 className="font-display text-[1.3rem] leading-tight">No visualizations match</h2>
              <p className="mx-auto mt-1 max-w-sm text-[12.5px] leading-relaxed text-muted">
                {favOnly && favCount === 0
                  ? "You have not saved any favorites yet. Use the star on a card or inside a visualization to keep it here."
                  : "Try a different search, another category or clear the filters."}
              </p>
            </div>
            <button type="button" className="btn btn-sm" onClick={clearFilters}>
              Clear filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((v) => (
              <Reveal key={v.id} delay={Math.min(6, VIZ_CATALOG.indexOf(v)) * 0.03} className="h-full">
                <VizCard
                  viz={v}
                  index={VIZ_CATALOG.indexOf(v)}
                  favorite={favorites.includes(v.id)}
                  onToggleFavorite={toggleFavorite}
                />
              </Reveal>
            ))}
          </div>
        )}
      </section>

      {/* 02 — Engine */}
      <section id="engine" className="ed-section space-y-4">
        <SectionHead
          index="02"
          kicker="One engine"
          title="Built on one engine"
          description="Every visualization shares the same interaction rules, appearance presets, AI context bridge and performance guards. That is what keeps fourteen scenes consistent."
        />
        <div className="grid gap-px overflow-hidden rounded-2xl border border-line/75 bg-line/70 sm:grid-cols-2 lg:grid-cols-3">
          {ENGINE_FACTS.map((f) => {
            const Icon = f.icon;
            return (
              <div key={f.title} className="bg-surface p-4 sm:p-5">
                <span className="grid h-8 w-8 place-items-center rounded-lg border border-line/80 bg-surface-2/50 text-accent">
                  <Icon size={15} />
                </span>
                <h3 className="mt-3 font-display text-[1.05rem] leading-snug text-ink">{f.title}</h3>
                <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{f.body}</p>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line/70 bg-surface/60 px-3.5 py-3 text-[11.5px] leading-relaxed text-muted">
          <Layers size={13} className="shrink-0 text-accent" aria-hidden="true" />
          <span>
            Layers and filters stay with each visualization so only real data is offered. Appearance, camera and motion settings live in the customisation drawer and are saved with your profile.
          </span>
        </div>
      </section>

      {/* 03 — Roadmap */}
      <section id="roadmap" className="ed-section space-y-4">
        <SectionHead
          index="03"
          kicker="Roadmap"
          title="Not in this build yet"
          description="A complete visualization catalogue needs data feeds this platform does not have yet. These views are listed with what they need so the library stays honest about what is real."
          action={
            <span className="chip">
              <Database size={11} /> {VIZ_ROADMAP.length} awaiting data
            </span>
          }
        />
        <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface">
          <ul className="divide-y divide-line/60">
            {VIZ_ROADMAP.map((r) => (
              <li key={r.title} className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[minmax(0,240px)_minmax(0,1fr)_auto] sm:items-start sm:gap-5 sm:px-5">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">{r.category}</p>
                  <p className="mt-0.5 font-display text-[1.02rem] leading-snug text-ink">{r.title}</p>
                </div>
                <p className="text-[12px] leading-relaxed text-muted">{r.needs}</p>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-line/80 bg-surface-2/50 px-2.5 py-1 text-[10px] font-medium text-muted sm:justify-self-end">
                  <Database size={10} /> Needs data feed
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="flex items-start gap-2 text-[11.5px] leading-relaxed text-muted">
          <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          No placeholder scenes were built for roadmap items. Each entry will appear in the library only when its real data source is connected and tested.
        </p>
      </section>
    </div>
  );
}
