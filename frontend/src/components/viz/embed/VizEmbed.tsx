"use client";

/**
 * VizEmbed — places a compact 3D visualization inside an existing product page
 * (dashboards, portfolio, research). It reuses the same VizHost/catalog and
 * VizSurface engine as the Visualization Library and workspace panels, so the
 * scene, data and customisation settings stay identical everywhere.
 */
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { VizHost } from "@/lib/viz/catalog";
import type { MiniVizId } from "@/lib/viz/types";
import { cn } from "@/lib/format";

export function VizEmbed({
  vizId,
  label,
  href,
  linkLabel = "Open full 3D view",
  note,
  className,
  bodyClassName = "h-[340px]",
  initialSymbol,
  portfolioId,
}: {
  vizId: MiniVizId;
  label: string;
  href: string;
  linkLabel?: string;
  note?: string;
  className?: string;
  bodyClassName?: string;
  initialSymbol?: string;
  portfolioId?: number;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="kicker flex items-center gap-1.5">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
          {label}
        </p>
        <Link
          href={href}
          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted transition-colors hover:text-accent"
        >
          {linkLabel} <ArrowUpRight size={12} />
        </Link>
      </div>
      <div className={cn("overflow-hidden rounded-[18px]", bodyClassName)}>
        <VizHost vizId={vizId} compact initialSymbol={initialSymbol} portfolioId={portfolioId} className="h-full" />
      </div>
      {note && <p className="mt-2 text-[11px] leading-relaxed text-muted">{note}</p>}
    </div>
  );
}

export default VizEmbed;
