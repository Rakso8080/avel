"use client";

/**
 * Visualization detail route (/visualizations/[slug]).
 * Shows a compact editorial header and hosts the flagship scene through VizHost.
 * The scene renders its own VizSurface (toolbar, fullscreen, customisation, AI actions,
 * supporting panels); this page only frames it.
 */
import { useEffect, useMemo } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Database, Layers, Sparkles } from "lucide-react";
import { VizHost, VIZ_BY_ID, VIZ_CATEGORIES, VIZ_CATALOG } from "@/lib/viz/catalog";
import type { VizId } from "@/lib/viz/types";
import { cn } from "@/lib/format";

function isVizId(value: string): value is VizId {
  return Object.prototype.hasOwnProperty.call(VIZ_BY_ID, value);
}

export default function VisualizationDetailPage() {
  const params = useParams<{ slug: string | string[] }>();
  const slug = Array.isArray(params?.slug) ? params.slug[0] : params?.slug ?? "";
  const def = slug && isVizId(slug) ? VIZ_BY_ID[slug as VizId] : null;

  useEffect(() => {
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "auto" });
  }, [slug]);

  const related = useMemo(() => {
    if (!def) return [];
    const same = VIZ_CATALOG.filter((v) => v.id !== def.id && v.category === def.category && v.size === "flagship");
    const others = VIZ_CATALOG.filter((v) => v.id !== def.id && v.size === "flagship" && v.category !== def.category);
    return [...same, ...others].slice(0, 3);
  }, [def]);

  if (!def) {
    return (
      <div className="mx-auto max-w-[860px] py-10">
        <div className="card flex flex-col items-center gap-4 px-6 py-14 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl border border-line bg-surface-2/60 text-muted">
            <Layers size={20} />
          </span>
          <div>
            <p className="kicker">Visualization Library</p>
            <h1 className="mt-1 font-display text-[1.8rem] leading-tight">Visualization not found</h1>
            <p className="mx-auto mt-2 max-w-md text-[13px] leading-relaxed text-muted">
              “{slug || "unknown"}” is not part of this build. Browse the library to see the 3D views that are implemented and data-bound.
            </p>
          </div>
          <Link href="/visualizations" className="btn btn-primary">
            <ArrowLeft size={14} /> Back to the library
          </Link>
        </div>
      </div>
    );
  }

  const categoryLabel = VIZ_CATEGORIES.find((c) => c.id === def.category)?.label ?? def.category;

  return (
    <div className="mx-auto max-w-[1320px] space-y-5 pb-6">
      {/* Slim top bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/visualizations"
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft size={13} /> Visualization Library
        </Link>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1.5 text-[11px] text-muted sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: def.accent }} aria-hidden="true" />
            {categoryLabel} · {def.size === "flagship" ? "Flagship" : "Compact 3D"}
          </span>
          <Link href="/workspaces" className="btn btn-sm">
            Add to a workspace <ArrowUpRight size={12} />
          </Link>
        </div>
      </div>

      {/* Editorial header */}
      <header className="relative overflow-hidden rounded-2xl border border-line/75 bg-surface/80 px-5 py-5 sm:px-7 sm:py-6">
        <span
          className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full opacity-70 blur-2xl"
          style={{ background: `radial-gradient(circle, ${def.accent}26, transparent 68%)` }}
          aria-hidden="true"
        />
        <div className="relative">
          <p className="kicker flex flex-wrap items-center gap-x-2 gap-y-1">
            <span style={{ color: def.accent }}>{categoryLabel}</span>
            <span aria-hidden="true" className="text-muted/50">·</span>
            <span>{def.size === "flagship" ? "Flagship 3D visualization" : "Compact 3D widget"}</span>
          </p>
          <h1 className="mt-1.5 max-w-3xl font-display text-[1.95rem] leading-[1.06] tracking-[-0.02em] text-ink sm:text-[2.45rem]">{def.title}</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-ink/80">{def.tagline}.</p>
          <p className="mt-2 max-w-3xl text-[12.5px] leading-relaxed text-muted">{def.description}</p>

          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            {def.tags.map((tag) => (
              <span key={tag} className="rounded-full border border-line/80 bg-surface-2/45 px-2.5 py-0.5 text-[10.5px] font-medium text-muted">
                {tag}
              </span>
            ))}
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-xl border border-line/70 bg-surface-2/35 px-3 py-2.5 text-[11.5px] leading-relaxed text-muted">
            <Database size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
            <p>
              <span className="font-medium text-ink/80">Data · </span>
              {def.dataNeeds} Values keep their source and freshness; simulated demo data is always labelled.
            </p>
          </div>
        </div>
      </header>

      {/* The scene */}
      <VizHost vizId={def.id} />

      {/* Small honesty strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-1 text-[11px] leading-relaxed text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Sparkles size={12} className="text-accent" /> Ask AI uses this view's structured data, layers and selections — never screenshots.
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Layers size={12} /> Camera, materials, lighting, colour, motion and quality live in the customisation drawer.
        </span>
      </div>

      {/* Related */}
      {related.length > 0 && (
        <section className="border-t border-line/75 pt-5">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <p className="kicker">Keep exploring</p>
              <h2 className="mt-0.5 font-display text-[1.3rem] leading-tight">More from the library</h2>
            </div>
            <Link href="/visualizations" className="text-[12px] font-medium text-accent hover:underline">
              All visualizations
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {related.map((r) => (
              <Link
                key={r.id}
                href={`/visualizations/${r.id}`}
                className={cn(
                  "group flex h-full flex-col rounded-xl border border-line/75 bg-surface/75 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-soft",
                )}
              >
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: r.accent }} aria-hidden="true" />
                  {VIZ_CATEGORIES.find((c) => c.id === r.category)?.label ?? r.category}
                </span>
                <span className="mt-1.5 font-display text-[1.12rem] leading-snug text-ink group-hover:text-accent">{r.title}</span>
                <span className="mt-1 text-[12px] leading-relaxed text-muted">{r.tagline}</span>
                <span className="mt-auto inline-flex items-center gap-1 pt-3 text-[11.5px] font-medium text-accent">
                  Open <ArrowUpRight size={12} className="transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

