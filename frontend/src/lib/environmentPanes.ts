/**
 * PaneTracker finds page cards (".card") that can sit on the shader glass
 * layer and measures them in document coordinates. Elements inside dialogs,
 * glass panels or clipping scroll containers are left to CSS glass so nothing
 * ever loses its readable surface.
 */
import type { EnginePane } from "./environmentEngine";

interface Entry {
  pane: EnginePane;
  signature: string;
  on: boolean;
}

const OVERFLOW_RE = /(^|\s)overflow(-[xy])?-(hidden|auto|scroll|clip)(\s|$)/;
const EXCLUDE_SELECTOR = '[role="dialog"], [aria-modal="true"], [data-lg-solid], [data-lg-no-pane], .glass-strong, .glass, .glass-subtle';

export class PaneTracker {
  private entries = new Map<HTMLElement, Entry>();
  private panes: EnginePane[] = [];
  private seeds = new WeakMap<HTMLElement, number>();
  private observer: MutationObserver | null = null;
  private ro: ResizeObserver | null = null;
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  private onChange: (() => void) | null = null;
  private active = false;

  getPanes = (): EnginePane[] => this.panes;

  start(onChange: () => void): void {
    if (this.active) return;
    this.active = true;
    this.onChange = onChange;
    if (typeof MutationObserver !== "undefined") {
      this.observer = new MutationObserver(() => this.schedule(140));
      this.observer.observe(document.body, { childList: true, subtree: true });
    }
    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver((entries) => {
        for (const e of entries) {
          const el = e.target as HTMLElement;
          const entry = this.entries.get(el);
          if (entry) this.measure(el, entry);
        }
        this.panes = Array.from(this.entries.values()).filter((e) => e.on).map((e) => e.pane);
        this.onChange?.();
      });
    }
    window.addEventListener("pointerup", this.onPointerUp, true);
    this.poke();
  }

  stop(): void {
    this.active = false;
    this.observer?.disconnect();
    this.observer = null;
    this.ro?.disconnect();
    this.ro = null;
    window.removeEventListener("pointerup", this.onPointerUp, true);
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    for (const el of this.entries.keys()) el.classList.remove("lg-pane");
    this.entries.clear();
    this.panes = [];
  }

  /** Remove shader glass from every card (used when WebGL is lost). */
  clearPaneClasses(): void {
    for (const el of this.entries.keys()) el.classList.remove("lg-pane");
    this.entries.clear();
    this.panes = [];
  }

  private onPointerUp = () => {
    this.schedule(260);
  };

  schedule(delay = 120): void {
    if (!this.active) return;
    const t = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== t);
      this.refresh();
    }, delay);
    this.timers.push(t);
  }

  /** Refresh now and again after common layout settle times. */
  poke(): void {
    this.refresh();
    this.schedule(90);
    this.schedule(420);
    this.schedule(900);
  }

  private seedFor(el: HTMLElement): number {
    let s = this.seeds.get(el);
    if (s === undefined) {
      s = Math.random();
      this.seeds.set(el, s);
    }
    return s;
  }

  private measure(el: HTMLElement, entry: Entry): void {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    let radius = parseFloat(style.borderTopLeftRadius) || 0;
    if (style.borderTopLeftRadius.includes("%")) radius = (radius / 100) * Math.min(rect.width, rect.height);
    const w = rect.width;
    const h = rect.height;
    const clipped = this.isClipped(el, rect);
    const usable = w >= 16 && h >= 16 && style.display !== "none" && style.visibility !== "hidden";
    const on = usable && !clipped;
    entry.pane.docX = rect.left + (window.scrollX || 0);
    entry.pane.docY = rect.top + (window.scrollY || 0);
    entry.pane.w = w;
    entry.pane.h = h;
    entry.pane.radius = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
    entry.on = on;
    el.classList.toggle("lg-pane", on);
  }

  private isClipped(el: HTMLElement, rect: DOMRect): boolean {
    let a = el.parentElement;
    while (a && a !== document.body && a !== document.documentElement) {
      if (OVERFLOW_RE.test(a.className && typeof a.className === "string" ? a.className : "")) {
        const ar = a.getBoundingClientRect();
        if (ar.left > rect.left + 1 || ar.right < rect.right - 1 || ar.top > rect.top + 1 || ar.bottom < rect.bottom - 1) return true;
      }
      a = a.parentElement;
    }
    return false;
  }

  refresh(): void {
    if (!this.active) return;
    if (typeof document === "undefined") return;
    const cards = Array.from(document.querySelectorAll<HTMLElement>(".card"));
    const seen = new Set<HTMLElement>();
    for (const el of cards) {
      if (el.closest(EXCLUDE_SELECTOR)) continue;
      if (el.dataset.lgNoPane !== undefined) continue;
      seen.add(el);
      let entry = this.entries.get(el);
      if (!entry) {
        entry = {
          pane: { docX: 0, docY: 0, w: 0, h: 0, radius: 0, seed: this.seedFor(el) },
          signature: "",
          on: false,
        };
        this.entries.set(el, entry);
        this.ro?.observe(el);
      }
      const wasOn = entry.on;
      this.measure(el, entry);
      if (entry.on !== wasOn) entry.signature = `${Math.round(entry.pane.w)}x${Math.round(entry.pane.h)}`;
    }
    for (const [el, entry] of this.entries) {
      if (!seen.has(el) || !el.isConnected) {
        el.classList.remove("lg-pane");
        this.ro?.unobserve(el);
        this.entries.delete(el);
      }
    }
    this.panes = Array.from(this.entries.values()).filter((e) => e.on).map((e) => e.pane);
    this.onChange?.();
  }
}
