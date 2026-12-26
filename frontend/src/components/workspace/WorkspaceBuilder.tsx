"use client";

/**
 * Personal Command Center / Workspace Builder.
 *
 * Owns workspace state, server persistence (GET/PUT /api/command-center/
 * workspaces with a debounced autosave), templates, the AI workspace builder,
 * the shared active asset and the panel palette. The free-form canvas lives in
 * WorkspaceCanvas; panels and widgets live in PanelView/widgets.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  Copy,
  LayoutTemplate,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { useScreenReporter } from "@/lib/screen";
import { cn } from "@/lib/format";
import { PageHeader } from "@/components/ui";
import type {
  BuilderResponse,
  CommandTemplate,
  SavedWorkspacesResponse,
  TemplatesResponse,
  WorkspacePanel,
  WorkspaceSpec,
} from "@/lib/viz/types";
import { CANVAS_WIDTH, WIDGET_META, type AssetOption, type Rect, type ResizeMode, type WidgetType } from "./types";
import {
  blankWorkspace,
  clamp,
  deepClone,
  duplicateWorkspace,
  makePanel,
  nextPanelPosition,
  normalizeWorkspace,
  randomId,
  vizDef,
  workspaceFromDraft,
  workspaceFromTemplate,
} from "./helpers";
import { WorkspaceCanvas } from "./WorkspaceCanvas";
import { PaletteDrawer } from "./PaletteDrawer";
import { TemplatesModal } from "./TemplatesModal";
import { AiBuilderModal } from "./AiBuilderModal";
import { PanelView } from "./PanelView";
import { DeckModal, DECK_BTN, DECK_BTN_DANGER, DECK_ICON_BTN } from "./ui";

const CLASS_ORDER: { id: string; label: string }[] = [
  { id: "index", label: "Indices" },
  { id: "equity", label: "Equities" },
  { id: "crypto", label: "Crypto" },
  { id: "forex", label: "Forex" },
  { id: "commodity", label: "Commodities" },
  { id: "bond", label: "Bonds & yields" },
  { id: "macro", label: "Macro" },
];

type SaveState = "idle" | "saving" | "saved" | "error";

export function WorkspaceBuilder() {
  const toast = useToast();
  const assetsRes = useApi<{ instruments: { symbol: string; name: string; asset_class?: string }[] }>("/api/market/assets?limit=300");
  const assets = useMemo<AssetOption[]>(
    () => (assetsRes.data?.instruments ?? []).map((i) => ({ symbol: i.symbol, name: i.name, asset_class: i.asset_class })),
    [assetsRes.data],
  );
  const groupedAssets = useMemo(() => {
    const buckets = new Map<string, AssetOption[]>();
    for (const a of assets) {
      const cls = a.asset_class && CLASS_ORDER.some((c) => c.id === a.asset_class) ? a.asset_class : "other";
      if (!buckets.has(cls)) buckets.set(cls, []);
      buckets.get(cls)!.push(a);
    }
    for (const list of buckets.values()) list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    const groups: { id: string; label: string; items: AssetOption[] }[] = [];
    for (const c of CLASS_ORDER) {
      const items = buckets.get(c.id);
      if (items?.length) groups.push({ id: c.id, label: c.label, items });
    }
    const other = buckets.get("other");
    if (other?.length) groups.push({ id: "other", label: "Other", items: other });
    return groups;
  }, [assets]);

  const [workspaces, setWorkspaces] = useState<WorkspaceSpec[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<CommandTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [selectedPanelId, setSelectedPanelId] = useState<string | null>(null);
  const [maxPanelId, setMaxPanelId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceSpec | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [scrollTarget, setScrollTarget] = useState<{ id: string; nonce: number } | null>(null);

  const loadedRef = useRef(false);
  const skipSaveRef = useRef(false);
  const addHandledRef = useRef(false);
  const renameCancelRef = useRef(false);
  const saveSeqRef = useRef(0);

  const workspace = useMemo(
    () => workspaces.find((w) => w.id === activeId) ?? workspaces[0] ?? null,
    [workspaces, activeId],
  );
  const activeSymbol = String(workspace?.settings?.activeSymbol || "SPX").trim().toUpperCase() || "SPX";
  const stackPref = workspace?.settings?.layout === "stack";
  const snap = workspace?.settings?.snap !== false;
  const panels = useMemo(() => workspace?.panels ?? [], [workspace]);

  const workspacesRef = useRef(workspaces);
  const activeIdRef = useRef(activeId);
  const workspaceRef = useRef(workspace);
  const activeSymbolRef = useRef(activeSymbol);
  workspacesRef.current = workspaces;
  activeIdRef.current = activeId;
  workspaceRef.current = workspace;
  activeSymbolRef.current = activeSymbol;

  /* ── Load: templates + saved workspaces (seed Global Markets if empty) ──── */

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(null);
    (async () => {
      try {
        const [tplRes, saved] = await Promise.all([
          api<TemplatesResponse>("/api/command-center/templates"),
          api<SavedWorkspacesResponse>("/api/command-center/workspaces"),
        ]);
        if (!alive) return;
        const tpls = Array.isArray(tplRes.templates) ? tplRes.templates : [];
        let list = (Array.isArray(saved.workspaces) ? saved.workspaces : []).map(normalizeWorkspace);
        let active = saved.active_id && list.some((w) => w.id === saved.active_id) ? saved.active_id : list[0]?.id ?? null;
        let seeded = false;
        if (list.length === 0) {
          const gm = tpls.find((t) => t.id === "global-markets") ?? tpls[0];
          const ws = gm ? workspaceFromTemplate(gm, "Global Markets", []) : blankWorkspace([]);
          if (gm) ws.id = "ws-global-markets";
          list = [ws];
          active = ws.id;
          seeded = true;
        }
        setTemplates(tpls);
        skipSaveRef.current = !seeded;
        loadedRef.current = true;
        setWorkspaces(list);
        setActiveId(active);
        setSelectedPanelId(null);
        setMaxPanelId(null);
      } catch (err: any) {
        if (alive) {
          loadedRef.current = false;
          setLoadError(err?.message || "Could not load your workspaces.");
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [reloadTick]);

  /* ── Persistence ────────────────────────────────────────────────────────── */

  const doSave = useCallback(async (snapshot: { workspaces: WorkspaceSpec[]; active_id: string | null }, seq: number) => {
    if (snapshot.workspaces.length === 0) return;
    setSaveState("saving");
    setSaveError(null);
    try {
      await api("/api/command-center/workspaces", {
        method: "PUT",
        body: { workspaces: snapshot.workspaces, active_id: snapshot.active_id },
      });
      if (seq === saveSeqRef.current) {
        setSaveState("saved");
        setLastSavedAt(Date.now());
      }
    } catch (err: any) {
      if (seq === saveSeqRef.current) {
        setSaveState("error");
        setSaveError(err?.message || "Could not save your workspaces.");
      }
    }
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!loadedRef.current) return;
    if (skipSaveRef.current) {
      skipSaveRef.current = false;
      return;
    }
    if (workspaces.length === 0) return;
    const seq = ++saveSeqRef.current;
    setSaveState("saving");
    setSaveError(null);
    const snapshot = { workspaces, active_id: activeId };
    const timer = window.setTimeout(() => {
      void doSave(snapshot, seq);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [workspaces, activeId, loading, doSave]);

  const retrySave = useCallback(() => {
    const seq = ++saveSeqRef.current;
    void doSave({ workspaces: workspacesRef.current, active_id: activeIdRef.current }, seq);
  }, [doSave]);

  /* ── Workspace mutations ────────────────────────────────────────────────── */

  const updateActive = useCallback((fn: (ws: WorkspaceSpec) => WorkspaceSpec) => {
    setWorkspaces((prev) => {
      const aid = activeIdRef.current;
      const idx = prev.findIndex((w) => w.id === aid);
      if (idx === -1) return prev;
      const current = prev[idx];
      const result = fn(current);
      if (result === current) return prev;
      const next = [...prev];
      next[idx] = { ...result, updated_at: new Date().toISOString() };
      return next;
    });
  }, []);

  const updatePanel = useCallback(
    (id: string, patch: Partial<WorkspacePanel>) => {
      updateActive((ws) => {
        const target = ws.panels.find((p) => p.id === id);
        if (!target) return ws;
        return { ...ws, panels: ws.panels.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
      });
    },
    [updateActive],
  );

  const updateConfig = useCallback(
    (id: string, patch: Record<string, any>) => {
      updateActive((ws) => ({
        ...ws,
        panels: ws.panels.map((p) => (p.id === id ? { ...p, config: { ...(p.config || {}), ...patch } } : p)),
      }));
    },
    [updateActive],
  );

  const commitPanel = useCallback(
    (id: string, rect: Rect, mode: ResizeMode) => {
      updateActive((ws) => {
        const target = ws.panels.find((p) => p.id === id);
        if (!target) return ws;
        const x = Math.round(rect.x);
        const y = Math.max(0, Math.round(rect.y));
        if (mode === "move") {
          if (target.x === x && target.y === y) return ws;
          return { ...ws, panels: ws.panels.map((p) => (p.id === id ? { ...p, x, y } : p)) };
        }
        const w = Math.round(rect.w);
        const h = Math.round(rect.h);
        if (target.x === x && target.y === y && target.w === w && target.h === h) return ws;
        return { ...ws, panels: ws.panels.map((p) => (p.id === id ? { ...p, x, y, w, h } : p)) };
      });
    },
    [updateActive],
  );

  const activatePanel = useCallback(
    (id: string) => {
      setSelectedPanelId(id);
      updateActive((ws) => {
        const target = ws.panels.find((p) => p.id === id);
        if (!target) return ws;
        const maxZ = Math.max(0, ...ws.panels.map((p) => p.z ?? 1));
        const topCount = ws.panels.filter((p) => (p.z ?? 1) === maxZ).length;
        if ((target.z ?? 1) === maxZ && topCount <= 1) return ws;
        return { ...ws, panels: ws.panels.map((p) => (p.id === id ? { ...p, z: maxZ + 1 } : p)) };
      });
    },
    [updateActive],
  );

  const selectPanel = useCallback((id: string | null) => setSelectedPanelId(id), []);

  const toggleMinimize = useCallback(
    (id: string) => {
      updateActive((ws) => ({
        ...ws,
        panels: ws.panels.map((p) => (p.id === id ? { ...p, minimized: !p.minimized } : p)),
      }));
    },
    [updateActive],
  );

  const maximizePanel = useCallback((id: string) => {
    setMaxPanelId((prev) => (prev === id ? null : id));
  }, []);

  const duplicatePanel = useCallback(
    (id: string) => {
      const newId = randomId("panel");
      let duplicated = false;
      updateActive((ws) => {
        const src = ws.panels.find((p) => p.id === id);
        if (!src) return ws;
        duplicated = true;
        const maxZ = Math.max(1, ...ws.panels.map((p) => p.z ?? 1));
        const copy: WorkspacePanel = {
          ...deepClone(src),
          id: newId,
          x: clamp(src.x + 24, 0, Math.max(0, CANVAS_WIDTH - src.w)),
          y: src.y + 24,
          z: maxZ + 1,
          minimized: false,
        };
        return { ...ws, panels: [...ws.panels, copy] };
      });
      if (duplicated) {
        setSelectedPanelId(newId);
        setScrollTarget({ id: newId, nonce: Date.now() });
      }
    },
    [updateActive],
  );

  const removePanel = useCallback(
    (id: string) => {
      updateActive((ws) => {
        if (!ws.panels.some((p) => p.id === id)) return ws;
        const settings = { ...(ws.settings || {}) };
        if (Array.isArray(settings.stackOrder)) settings.stackOrder = (settings.stackOrder as unknown[]).map(String).filter((x) => x !== id);
        return { ...ws, panels: ws.panels.filter((p) => p.id !== id), settings };
      });
      setSelectedPanelId((prev) => (prev === id ? null : prev));
      setMaxPanelId((prev) => (prev === id ? null : prev));
    },
    [updateActive],
  );

  const movePanel = useCallback(
    (id: string, dir: -1 | 1) => {
      updateActive((ws) => {
        const order = Array.isArray(ws.settings?.stackOrder) ? (ws.settings.stackOrder as unknown[]).map(String) : [];
        const rank = (p: WorkspacePanel) => {
          const i = order.indexOf(p.id);
          return i === -1 ? Number.MAX_SAFE_INTEGER : i;
        };
        const sorted = [...ws.panels].sort((a, b) => {
          const ra = rank(a);
          const rb = rank(b);
          if (ra !== rb) return ra - rb;
          return a.y - b.y || a.x - b.x;
        });
        const idx = sorted.findIndex((p) => p.id === id);
        const swap = idx + dir;
        if (idx === -1 || swap < 0 || swap >= sorted.length) return ws;
        const arr = [...sorted];
        [arr[idx], arr[swap]] = [arr[swap], arr[idx]];
        return { ...ws, settings: { ...(ws.settings || {}), stackOrder: arr.map((p) => p.id) } };
      });
    },
    [updateActive],
  );

  const publishSymbol = useCallback(
    (sym: string) => {
      const clean = (sym || "").trim().toUpperCase();
      if (!clean) return;
      updateActive((ws) => {
        if (String(ws.settings?.activeSymbol || "").toUpperCase() === clean) return ws;
        return { ...ws, settings: { ...(ws.settings || {}), activeSymbol: clean } };
      });
    },
    [updateActive],
  );

  const setLayoutMode = useCallback(
    (mode: "freeform" | "stack") => {
      updateActive((ws) => {
        if ((ws.settings?.layout || "freeform") === mode) return ws;
        return { ...ws, settings: { ...(ws.settings || {}), layout: mode } };
      });
    },
    [updateActive],
  );

  const setSnap = useCallback(
    (next: boolean) => {
      updateActive((ws) => {
        if ((ws.settings?.snap !== false) === next) return ws;
        return { ...ws, settings: { ...(ws.settings || {}), snap: next } };
      });
    },
    [updateActive],
  );

  const addPanelOfType = useCallback(
    (type: WidgetType, vizId?: string) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const def = type === "viz" ? vizDef(vizId ?? "globe") : undefined;
      const id = randomId(type === "viz" ? "viz" : type);
      const width = type === "viz" ? (def?.size === "compact" ? 300 : 560) : WIDGET_META[type].defaultW;
      const pos = nextPanelPosition(ws.panels, width);
      const maxZ = Math.max(0, ...ws.panels.map((p) => p.z ?? 1));
      const panel =
        type === "viz"
          ? makePanel("viz", { x: pos.x, y: pos.y, vizId: def?.id ?? "globe", z: maxZ + 1, id })
          : makePanel(type, { x: pos.x, y: pos.y, z: maxZ + 1, id });
      updateActive((cur) => ({ ...cur, panels: [...cur.panels, panel] }));
      setSelectedPanelId(id);
      setScrollTarget({ id, nonce: Date.now() });
      setAddOpen(false);
      toast.success(`${panel.title} added${type === "viz" ? " — 3D view loads in its panel" : ""}.`);
    },
    [toast, updateActive],
  );

  const switchWorkspace = useCallback((id: string) => {
    if (id === activeIdRef.current) return;
    setActiveId(id);
    setSelectedPanelId(null);
    setMaxPanelId(null);
    setRenaming(false);
    setScrollTarget(null);
  }, []);

  const useTemplate = useCallback(
    (tpl: CommandTemplate) => {
      const ws = workspaceFromTemplate(tpl, undefined, workspacesRef.current.map((w) => w.name));
      setWorkspaces((prev) => [...prev, ws]);
      setActiveId(ws.id);
      setSelectedPanelId(null);
      setMaxPanelId(null);
      setTplOpen(false);
      toast.success(`Created workspace “${ws.name}” from ${tpl.name}.`);
    },
    [toast],
  );

  const newBlank = useCallback(() => {
    const ws = blankWorkspace(workspacesRef.current.map((w) => w.name));
    setWorkspaces((prev) => [...prev, ws]);
    setActiveId(ws.id);
    setSelectedPanelId(null);
    setMaxPanelId(null);
    setTplOpen(false);
    toast.info("Blank workspace created. Add panels when you are ready.");
  }, [toast]);

  const duplicateActive = useCallback(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    const copy = duplicateWorkspace(ws, workspacesRef.current.map((w) => w.name));
    setWorkspaces((prev) => [...prev, copy]);
    setActiveId(copy.id);
    setSelectedPanelId(null);
    setMaxPanelId(null);
    toast.success(`Duplicated as “${copy.name}”.`);
  }, [toast]);

  const confirmDeleteWorkspace = useCallback(() => {
    const ws = deleteTarget;
    if (!ws) return;
    const list = workspacesRef.current;
    if (list.length <= 1) {
      setDeleteTarget(null);
      return;
    }
    const idx = list.findIndex((w) => w.id === ws.id);
    const rest = list.filter((w) => w.id !== ws.id);
    const next = rest[Math.min(Math.max(0, idx), rest.length - 1)] ?? rest[0];
    setWorkspaces(rest);
    setActiveId(next.id);
    setSelectedPanelId(null);
    setMaxPanelId(null);
    setDeleteTarget(null);
    toast.success(`Deleted “${ws.name}”.`);
  }, [deleteTarget, toast]);

  const applyBuilderResult = useCallback(
    (result: BuilderResponse) => {
      const ws = workspaceFromDraft(result.workspace, workspacesRef.current.map((w) => w.name));
      setWorkspaces((prev) => [...prev, ws]);
      setActiveId(ws.id);
      setSelectedPanelId(null);
      setMaxPanelId(null);
      setScrollTarget(null);
      toast.success(`Workspace “${ws.name}” is on your canvas. Drag, resize or edit any panel.`);
    },
    [toast],
  );

  const askAboutDesk = useCallback(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    const names = ws.panels.map((p) => p.title).slice(0, 12).join(", ") || "no panels yet";
    const prompt = `Help me improve my command center workspace "${ws.name}". Panels on the canvas: ${names}. The active asset is ${activeSymbolRef.current}. What should I look at first, and how could I connect these panels better?`;
    window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto: true } }));
  }, []);

  /* ── Deep link: /workspaces?add=<vizId> from the Visualization Library ─── */

  useEffect(() => {
    if (loading || loadError || addHandledRef.current) return;
    const ws = workspaceRef.current;
    if (!ws) return;
    addHandledRef.current = true;
    let addId: string | null = null;
    try {
      addId = new URLSearchParams(window.location.search).get("add");
    } catch {
      addId = null;
    }
    if (!addId) return;
    try {
      window.history.replaceState(null, "", "/workspaces");
    } catch {
      /* ignore */
    }
    const def = vizDef(addId);
    if (!def) {
      toast.error(`Unknown visualization: ${addId}`);
      return;
    }
    const existing = ws.panels.find((p) => p.type === "viz" && p.config?.vizId === def.id);
    if (existing) {
      setSelectedPanelId(existing.id);
      setScrollTarget({ id: existing.id, nonce: Date.now() });
      toast.info(`${def.title} is already on this canvas.`);
      return;
    }
    addPanelOfType("viz", def.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, loadError]);

  /* ── Rename ─────────────────────────────────────────────────────────────── */

  const startRename = useCallback(() => {
    if (!workspaceRef.current) return;
    renameCancelRef.current = false;
    setNameDraft(workspaceRef.current.name);
    setRenaming(true);
  }, []);

  const commitRename = useCallback(() => {
    if (renameCancelRef.current) {
      renameCancelRef.current = false;
      setRenaming(false);
      return;
    }
    const clean = nameDraft.trim().slice(0, 80);
    setRenaming(false);
    if (!clean) return;
    updateActive((ws) => (ws.name === clean ? ws : { ...ws, name: clean }));
  }, [nameDraft, updateActive]);

  /* ── Escape exits panel fullscreen ──────────────────────────────────────── */

  useEffect(() => {
    if (!maxPanelId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]:not([data-ws-max="true"])')) return;
      setMaxPanelId(null);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [maxPanelId]);

  /* ── Screen Intelligence context ────────────────────────────────────────── */

  const screenPatch = useMemo(() => {
    if (!workspace) return { visualization: "Personal Command Center" };
    return {
      visualization: "Personal Command Center",
      symbol: activeSymbol,
      widgets: workspace.panels.slice(0, 16).map((p) => (p.type === "viz" ? `3D: ${String(p.config?.vizId ?? "viz")}` : p.title)),
      filters: [workspace.name, stackPref ? "Stack layout" : "Freeform layout"],
      note: `${workspace.panels.length} panels · saved on your profile`,
    };
  }, [workspace, activeSymbol, stackPref]);
  useScreenReporter("workspaces", screenPatch);

  /* ── Render ─────────────────────────────────────────────────────────────── */

  const maxPanel = maxPanelId ? panels.find((p) => p.id === maxPanelId) ?? null : null;
  const noopDrag = useCallback(() => undefined, []);
  const noopResize = useCallback(() => undefined, []);

  const saveIndicator =
    saveState === "error" ? (
      <span className="inline-flex items-center gap-1.5 text-[10.5px] text-[#ffb0aa]" title={saveError ?? undefined} role="status">
        <AlertTriangle size={12} /> Save failed —
        <button type="button" onClick={retrySave} className="font-medium underline underline-offset-2 hover:text-white">
          Retry
        </button>
      </span>
    ) : (
      <span className="inline-flex items-center gap-1.5 text-[10.5px] text-[#7f93a8]" role="status" aria-live="polite">
        {saveState === "saving" ? (
          <>
            <Loader2 size={12} className="animate-spin" /> Saving…
          </>
        ) : (
          <>
            <Check size={12} className={saveState === "saved" ? "text-[#b8f24a]" : ""} /> All changes saved
            {lastSavedAt ? ` · ${new Date(lastSavedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}
          </>
        )}
      </span>
    );

  return (
    <div className="min-w-0">
      <PageHeader
        kicker="Personal Command Center · Build your own trading desk"
        title="Workspaces"
        description="A free-form canvas for widgets and 3D visualizations. Move and resize panels freely, connect them to one active asset, start from a template or describe your desk to the AI workspace builder. Layouts save to your profile."
        actions={
          <>
            <button type="button" onClick={() => setTplOpen(true)} className="btn" disabled={loading || !workspace}>
              <LayoutTemplate size={14} /> Templates
            </button>
            <button type="button" onClick={() => setAiOpen(true)} className="btn" disabled={loading || !workspace}>
              <Sparkles size={14} /> AI builder
            </button>
            <button type="button" onClick={() => setAddOpen(true)} className="btn btn-primary" disabled={loading || !workspace}>
              <Plus size={14} /> Add panel
            </button>
          </>
        }
      />

      {loading ? (
        <div className="overflow-hidden rounded-[26px] border border-white/10 bg-[#070a12] p-3" role="status" aria-live="polite">
          <div className="mb-3 flex items-center gap-2 text-[11px] text-[#7f93a8]">
            <Loader2 size={13} className="animate-spin" /> Loading your command center…
          </div>
          <div className="mb-2.5 h-11 animate-pulse rounded-[18px] bg-white/[0.04]" />
          <div className="h-[420px] animate-pulse rounded-[20px] bg-[#0e1422]" />
        </div>
      ) : loadError ? (
        <div className="flex flex-col items-start gap-3 rounded-[22px] border border-[#f6607c]/25 bg-[#f6607c]/[0.05] px-5 py-6">
          <p className="flex items-center gap-2 text-[13px] font-medium text-ink">
            <AlertTriangle size={15} className="text-down" /> Workspaces could not load
          </p>
          <p className="max-w-lg text-[12.5px] leading-relaxed text-muted">{loadError}</p>
          <button type="button" className="btn btn-sm" onClick={() => setReloadTick((t) => t + 1)}>
            Try again
          </button>
        </div>
      ) : !workspace ? null : (
        <div className="overflow-hidden rounded-[26px] border border-white/10 bg-[#070a12] p-2 text-[#e8eff5] shadow-[0_36px_90px_-50px_rgba(3,8,16,0.9)] sm:p-3">
          {/* Toolbar */}
          <div className="mb-2.5 space-y-2 rounded-[18px] border border-white/[0.07] bg-[#0a1320]/85 px-2.5 py-2.5 sm:px-3">
            {/* Row 1: workspaces + save */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
              <div className="flex min-w-0 flex-1 basis-full items-center gap-1.5 sm:basis-auto">
                <div className="hide-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto" role="tablist" aria-label="Workspaces">
                  {workspaces.map((ws) => {
                    const active = ws.id === workspace.id;
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => switchWorkspace(ws.id)}
                        title={ws.name}
                        className={cn(
                          "inline-flex max-w-[190px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors",
                          active
                            ? "border-[#8ea9ff]/50 bg-[#8ea9ff]/[0.1] text-[#d6f7f1]"
                            : "border-transparent text-[#8ea3b7] hover:border-white/10 hover:bg-white/[0.04] hover:text-white",
                        )}
                      >
                        <span className="truncate">{ws.name}</span>
                        <span className="num shrink-0 text-[9.5px] opacity-60">{ws.panels.length}</span>
                      </button>
                    );
                  })}
                </div>
                <button type="button" onClick={() => setTplOpen(true)} className={cn(DECK_ICON_BTN, "h-8 w-8 shrink-0")} aria-label="New workspace from a template" title="New workspace from a template">
                  <Plus size={14} />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {renaming ? (
                  <input
                    autoFocus
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.blur();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        renameCancelRef.current = true;
                        setRenaming(false);
                      }
                    }}
                    maxLength={80}
                    className="h-8 w-[168px] rounded-lg border border-[#8ea9ff]/50 bg-white/[0.05] px-2 text-[12px] text-white outline-none"
                    aria-label="Workspace name"
                  />
                ) : (
                  <button type="button" onClick={startRename} className={cn(DECK_ICON_BTN, "h-8 w-8")} aria-label={`Rename workspace ${workspace.name}`} title="Rename workspace">
                    <Pencil size={13} />
                  </button>
                )}
                <button type="button" onClick={duplicateActive} className={cn(DECK_ICON_BTN, "h-8 w-8")} aria-label="Duplicate current workspace" title="Duplicate workspace">
                  <Copy size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(workspace)}
                  disabled={workspaces.length <= 1}
                  className={cn(DECK_ICON_BTN, "h-8 w-8 hover:border-[#f6607c]/30 hover:bg-[#f6607c]/10 hover:text-[#ffb0aa]")}
                  aria-label="Delete current workspace"
                  title={workspaces.length <= 1 ? "At least one workspace is required" : "Delete workspace"}
                >
                  <Trash2 size={13} />
                </button>
              </div>

              <div className="ml-auto flex items-center gap-2 pl-1">{saveIndicator}</div>
            </div>

            {/* Row 2: connected controls */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-white/[0.06] pt-2">
              <label className="flex min-w-0 items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Active asset</span>
                <select
                  value={activeSymbol}
                  onChange={(e) => publishSymbol(e.target.value)}
                  className="h-8 max-w-[200px] rounded-lg border border-[#8ea9ff]/30 bg-[#8ea9ff]/[0.06] px-2 font-mono text-[11.5px] font-medium text-[#d6f7f1] outline-none transition-colors hover:border-[#8ea9ff]/55 focus:border-[#8ea9ff]/70"
                  aria-label="Workspace active asset"
                  title="Panels with a link badge follow this asset"
                >
                  {!assets.some((a) => a.symbol === activeSymbol) && (
                    <option value={activeSymbol} className="bg-[#0e1422]">
                      {activeSymbol}
                    </option>
                  )}
                  {groupedAssets.map((g) => (
                    <optgroup key={g.id} label={g.label}>
                      {g.items.map((a) => (
                        <option key={a.symbol} value={a.symbol} className="bg-[#0e1422]">
                          {a.symbol} — {a.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Layout mode">
                {(["freeform", "stack"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={(workspace.settings?.layout === "stack") === (m === "stack")}
                    onClick={() => setLayoutMode(m)}
                    title={m === "freeform" ? "Free positioning on a 1240 px canvas" : "Single-column list; reorder with arrows in panel headers"}
                    className={cn(
                      "rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors",
                      (workspace.settings?.layout === "stack") === (m === "stack") ? "bg-[#8ea9ff]/85 text-[#061019]" : "text-[#93a6ba] hover:text-white",
                    )}
                  >
                    {m === "freeform" ? "Freeform" : "Stack"}
                  </button>
                ))}
              </div>

              {!stackPref && (
                <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[#a9bac9]" title="Snap panels to an 8 px grid and to other panels' edges">
                  <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} className="h-3.5 w-3.5 accent-[#8ea9ff]" />
                  Snap to grid
                </label>
              )}

              <button
                type="button"
                onClick={askAboutDesk}
                className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-[#8ea9ff]/30 bg-[#8ea9ff]/[0.07] px-2.5 py-1.5 text-[11px] font-medium text-[#d6f7a0] transition-colors hover:border-[#8ea9ff]/55 hover:bg-[#8ea9ff]/[0.13]"
                title="Open Screen Intelligence with this workspace as context"
              >
                <Sparkles size={12} /> Ask AI about this desk
              </button>
            </div>
          </div>

          {/* Canvas */}
          <WorkspaceCanvas
            workspace={workspace}
            activeSymbol={activeSymbol}
            selectedPanelId={selectedPanelId}
            assets={assets}
            stackPref={stackPref}
            snap={snap}
            scrollTarget={scrollTarget}
            onScrollDone={() => setScrollTarget(null)}
            onSelectPanel={selectPanel}
            onActivatePanel={activatePanel}
            onCommitPanel={commitPanel}
            onToggleMinimize={toggleMinimize}
            onMaximize={maximizePanel}
            onDuplicate={duplicatePanel}
            onRemove={removePanel}
            onMove={movePanel}
            onUpdatePanel={updatePanel}
            onPublishSymbol={publishSymbol}
            onUpdateConfig={updateConfig}
            onAddPanel={() => setAddOpen(true)}
            onOpenTemplates={() => setTplOpen(true)}
          />

          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1.5 pb-0.5 text-[10px] text-[#7f93a8]">
            <span>
              {panels.length} panel{panels.length === 1 ? "" : "s"} · template: {workspace.template} · click a panel title for settings
            </span>
            <span className="hidden sm:inline">Drag a panel header to move · drag edges or the corner to resize · Esc exits panel fullscreen</span>
          </div>
        </div>
      )}

      {/* Fullscreen panel overlay — portalled to <body> so it covers the viewport
          regardless of transformed ancestors (page transition wrapper, scaled canvas). */}
      {maxPanel && typeof document !== "undefined" && createPortal(
        <>
          <div className="fixed inset-0 z-[76] bg-black/70 backdrop-blur-sm" aria-hidden="true" onClick={() => setMaxPanelId(null)} />
          <div className="fixed inset-2 z-[77] flex min-h-0 flex-col sm:inset-4" role="dialog" aria-modal="true" data-ws-max="true" aria-label={`${maxPanel.title} fullscreen`}>
            <PanelView
              panel={maxPanel}
              activeSymbol={activeSymbol}
              selected
              stacked={false}
              overlay
              assets={assets}
              onDragStart={noopDrag}
              onResizeStart={noopResize}
              onToggleMinimize={toggleMinimize}
              onMaximize={() => setMaxPanelId(null)}
              onDuplicate={duplicatePanel}
              onRemove={removePanel}
              onMove={movePanel}
              onUpdatePanel={updatePanel}
              onPublishSymbol={publishSymbol}
              onUpdateConfig={updateConfig}
            />
          </div>
        </>,
        document.body,
      )}

      {/* Panel palette drawer */}
      <PaletteDrawer
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAddWidget={(type) => addPanelOfType(type)}
        onAddViz={(vizId) => addPanelOfType("viz", vizId)}
      />

      {/* Templates */}
      <TemplatesModal
        open={tplOpen}
        onClose={() => setTplOpen(false)}
        templates={templates}
        onUseTemplate={useTemplate}
        onUseBlank={newBlank}
        loading={loading}
      />

      {/* AI builder */}
      <AiBuilderModal open={aiOpen} onClose={() => setAiOpen(false)} onApply={applyBuilderResult} />

      {/* Confirm delete */}
      <DeckModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        kicker="Confirm"
        title="Delete this workspace?"
        width="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setDeleteTarget(null)} className={DECK_BTN}>
              Cancel
            </button>
            <button type="button" onClick={confirmDeleteWorkspace} className={DECK_BTN_DANGER}>
              <Trash2 size={12} /> Delete workspace
            </button>
          </>
        }
      >
        <p className="text-[12.5px] leading-relaxed text-[#c3d2df]">
          <span className="font-medium text-white">“{deleteTarget?.name}”</span> and its {deleteTarget?.panels.length ?? 0} panel
          {(deleteTarget?.panels.length ?? 0) === 1 ? "" : "s"}, layout, connections and notes will be removed from your profile. This cannot be undone.
        </p>
      </DeckModal>

    </div>
  );
}

export default WorkspaceBuilder;
