"use client";

/**
 * Entry point for the six compact 3D widgets. The catalog wrapper in
 * lib/viz/catalog.tsx passes the requested `vizId` plus the standard VizPageProps.
 */
import type { MiniVizId, VizPageProps } from "@/lib/viz/types";
import MiniGlobe from "./MiniGlobe";
import MiniCorrelation from "./MiniCorrelation";
import MiniAllocation from "./MiniAllocation";
import MiniTerrain from "./MiniTerrain";
import MiniSectors from "./MiniSectors";
import MiniAi from "./MiniAi";

export default function MiniPages({
  vizId,
  compact,
  initialSymbol,
  onSymbolChange,
  className,
  portfolioId,
}: VizPageProps & { vizId: MiniVizId }) {
  switch (vizId) {
    case "mini-globe":
      return <MiniGlobe compact={compact} initialSymbol={initialSymbol} onSymbolChange={onSymbolChange} className={className} />;
    case "mini-correlation":
      return <MiniCorrelation compact={compact} initialSymbol={initialSymbol} onSymbolChange={onSymbolChange} className={className} />;
    case "mini-allocation":
      return <MiniAllocation compact={compact} initialSymbol={initialSymbol} onSymbolChange={onSymbolChange} className={className} portfolioId={portfolioId} />;
    case "mini-terrain":
      return <MiniTerrain compact={compact} initialSymbol={initialSymbol} onSymbolChange={onSymbolChange} className={className} />;
    case "mini-sectors":
      return <MiniSectors compact={compact} initialSymbol={initialSymbol} onSymbolChange={onSymbolChange} className={className} />;
    case "mini-ai":
      return <MiniAi compact={compact} initialSymbol={initialSymbol} onSymbolChange={onSymbolChange} className={className} />;
    default:
      return null;
  }
}
