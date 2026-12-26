// Human-readable descriptions of REAL backend AI events (kind === "ai").
// Event names and payload keys mirror backend/app/ai/orchestrator.py emits.

import type { WsEvent } from "@/lib/realtime";

export type EventTone = "accent" | "up" | "down" | "warn" | "info" | "muted";

export interface AiEventLine {
  event: string;
  tone: EventTone;
  title: string;
  detail?: string;
}

function fmtMs(v: unknown): string {
  return typeof v === "number" && Number.isFinite(v) ? `${Math.round(v)} ms` : "";
}

function stanceLabel(v: unknown): string {
  return String(v || "").replace(/_/g, " ");
}

export function describeAiEvent(evt: Pick<WsEvent, "event" | "payload">): AiEventLine {
  const p = evt.payload || {};
  switch (evt.event) {
    case "run_started":
      return {
        event: evt.event,
        tone: "accent",
        title: "Run started",
        detail: `${p.depth ? `Depth: ${p.depth} · ` : ""}“${String(p.query || "").slice(0, 180)}”`,
      };
    case "plan_ready": {
      const agents: string[] = Array.isArray(p.agents)
        ? p.agents.map((a: any) => (a && typeof a === "object" ? a.name || a.id : String(a))).filter(Boolean)
        : [];
      return {
        event: evt.event,
        tone: "info",
        title: "Plan ready",
        detail: `${agents.length} agent${agents.length === 1 ? "" : "s"} selected${agents.length ? `: ${agents.join(", ")}` : ""}${
          Array.isArray(p.symbols) && p.symbols.length ? ` · Focus: ${p.symbols.join(", ")}` : ""
        }`,
      };
    }
    case "data_ingest": {
      const syms = Array.isArray(p.symbols) ? p.symbols.length : 0;
      const warns = Array.isArray(p.warnings) ? p.warnings.length : 0;
      return {
        event: evt.event,
        tone: p.has_demo ? "warn" : "info",
        title: "Data ingested",
        detail: `${syms} symbol${syms === 1 ? "" : "s"} · ${p.news_count ?? 0} news item${p.news_count === 1 ? "" : "s"} · ${p.events_count ?? 0} calendar event${
          p.events_count === 1 ? "" : "s"
        }${p.has_demo ? " · includes simulated demo data" : ""}${warns ? ` · ${warns} warning${warns === 1 ? "" : "s"}` : ""}`,
      };
    }
    case "agent_started":
      return {
        event: evt.event,
        tone: "accent",
        title: `${p.name || p.agent_id || "Agent"} started`,
        detail: typeof p.index === "number" && typeof p.total === "number" && p.total > 0 ? `Specialist ${p.index + 1} of ${p.total}` : undefined,
      };
    case "agent_finding":
      return {
        event: evt.event,
        tone: "info",
        title: `${p.name || p.agent_id || "Agent"} finding`,
        detail: `${p.headline || ""}${p.stance ? ` · stance: ${stanceLabel(p.stance)}` : ""}${p.used_demo_data ? " · demo data" : ""}${
          typeof p.facts_count === "number" ? ` · ${p.facts_count} fact${p.facts_count === 1 ? "" : "s"}` : ""
        }`,
      };
    case "agent_completed":
      return {
        event: evt.event,
        tone: "up",
        title: `${p.name || p.agent_id || "Agent"} completed`,
        detail: `${p.stance ? `stance: ${stanceLabel(p.stance)} · ` : ""}${p.data_points ?? 0} data point${p.data_points === 1 ? "" : "s"}${
          p.duration_ms != null ? ` · ${fmtMs(p.duration_ms)}` : ""
        }${p.used_demo_data ? " · demo data" : ""}`,
      };
    case "contradiction":
      return {
        event: evt.event,
        tone: "warn",
        title: `Contradiction flagged${p.type ? ` · ${stanceLabel(p.type)}` : ""}`,
        detail: String(p.detail || ""),
      };
    case "synthesis_started":
      return {
        event: evt.event,
        tone: "accent",
        title: p.mode === "llm" ? "Model synthesis started" : "Rule-based synthesis started",
        detail: p.mode === "llm" ? `${p.provider || "AI provider"}${p.model ? ` · ${p.model}` : ""} writes the narrative from agent findings` : "Deterministic consolidation of specialist findings",
      };
    case "orchestrator_synthesis":
      return {
        event: evt.event,
        tone: "info",
        title: "Synthesis ready",
        detail: `${p.title || "Report"}${p.confidence_level ? ` · ${p.confidence_level} evidence confidence (${p.confidence_score})` : ""}${p.engine ? ` · ${p.engine}` : ""}`,
      };
    case "run_completed":
      return {
        event: evt.event,
        tone: "up",
        title: "Run completed",
        detail: `${p.title || "Report saved"}${
          p.stats ? ` · ${p.stats.agents ?? 0} agents · ${p.stats.facts ?? 0} facts · ${p.stats.citations ?? 0} citations · ${p.stats.contradictions ?? 0} contradiction${p.stats.contradictions === 1 ? "" : "s"}` : ""
        }${p.duration_ms != null ? ` · ${(Number(p.duration_ms) / 1000).toFixed(1)} s` : ""}`,
      };
    case "run_failed":
      return { event: evt.event, tone: "down", title: "Run failed", detail: String(p.error || "Unknown error") };
    default:
      return {
        event: evt.event || "unknown",
        tone: "muted",
        title: evt.event || "Event",
        detail: Object.keys(p).length ? JSON.stringify(p).slice(0, 180) : undefined,
      };
  }
}

export function eventTime(ts: string | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export const TONE_TEXT: Record<EventTone, string> = {
  accent: "text-accent",
  up: "text-up",
  down: "text-down",
  warn: "text-warn",
  info: "text-info",
  muted: "text-muted",
};

export const TONE_DOT: Record<EventTone, string> = {
  accent: "bg-accent",
  up: "bg-up",
  down: "bg-down",
  warn: "bg-warn",
  info: "bg-info",
  muted: "bg-muted",
};
