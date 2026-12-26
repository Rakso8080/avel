"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpen, Brain, Loader2, Lock, TerminalSquare } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AvelMark, Wordmark } from "@/components/ui";
import { cn } from "@/lib/format";

const MODE_NOTES = [
  { icon: BookOpen, title: "Research", text: "Editorial light mode for reading, reports and calm analysis." },
  { icon: TerminalSquare, title: "Trading", text: "Focused dark mode for charts, execution and risk." },
  { icon: Brain, title: "AI", text: "Immersive mode for the multi-agent research brain." },
];

export default function LoginPage() {
  const router = useRouter();
  const { user, loading, login, register, demoLogin } = useAuth();
  const [tab, setTab] = useState<"signin" | "register">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"form" | "demo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gate, setGate] = useState<"checking" | "locked" | "open">("checking");
  const [gateKey, setGateKey] = useState("");
  const [gateBusy, setGateBusy] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.mode = "research";
  }, []);

  // The secret-key gate sits in front of the sign-in form and is checked by the API.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/access/status", { cache: "no-store" });
        const data = await res.json();
        if (!alive) return;
        setGate(data?.required && !data?.unlocked ? "locked" : "open");
      } catch {
        if (alive) setGate("open");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!loading && user) router.replace("/");
  }, [loading, user, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (tab === "register" && name.trim().length < 1) {
      setError("Please enter your name.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }
    if (password.length < 8 && tab === "register") {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }
    setBusy("form");
    try {
      if (tab === "signin") await login(email.trim(), password);
      else await register(name.trim(), email.trim(), password);
      router.replace("/");
    } catch (err: any) {
      setError(err?.message || "Sign in failed. Check your details and try again.");
    } finally {
      setBusy(null);
    }
  };

  const enterDemo = async () => {
    setError(null);
    setBusy("demo");
    try {
      await demoLogin();
      router.replace("/");
    } catch (err: any) {
      setError(err?.message || "Could not open the demo workspace. Is the backend running?");
    } finally {
      setBusy(null);
    }
  };

  const unlockGate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGateError(null);
    if (!gateKey.trim()) {
      setGateError("Please enter the secret key.");
      return;
    }
    setGateBusy(true);
    try {
      const res = await fetch("/api/access/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: gateKey.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.detail || "That secret key is not correct.");
      setGateKey("");
      setError(null);
      setGate("open");
    } catch (err: any) {
      setGateError(err?.message || "That secret key is not correct.");
    } finally {
      setGateBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-canvas lg:grid-cols-[1.04fr_0.96fr]">
      {/* Editorial brand panel */}
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-line/70 px-12 py-10 lg:flex xl:px-16">
        <div className="pointer-events-none absolute -right-40 top-[-120px] h-[520px] w-[520px] rounded-full bg-accent/[0.07] blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-[-80px] h-[420px] w-[420px] rounded-full bg-accent-2/[0.09] blur-3xl" />

        <div className="relative flex items-center gap-3">
          <AvelMark size={34} />
          <Wordmark />
        </div>

        <div className="relative max-w-xl">
          <p className="kicker mb-4">Global Market Intelligence</p>
          <h1 className="font-display text-[2.5rem] font-bold leading-[1.06] tracking-[-0.045em] text-ink xl:text-[2.9rem]">
            Markets,<br />
            <span className="text-accent">understood.</span>
          </h1>
          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted">
            One calm workspace for global markets, multi-agent AI research, professional charting, portfolio risk and simulated trading. Every number carries its source and freshness.
          </p>

          <div className="mt-9 grid gap-3">
            {MODE_NOTES.map((m) => (
              <div key={m.title} className="flex items-start gap-3 rounded-xl border border-line/70 bg-surface/55 px-4 py-3">
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"><m.icon size={16} /></span>
                <div>
                  <p className="text-[13px] font-medium text-ink">{m.title} mode</p>
                  <p className="text-[12px] leading-relaxed text-muted">{m.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="relative text-[11.5px] leading-relaxed text-muted">
          Research and simulation only. Demo data is simulated and labelled. Nothing in Avel Trading Pannel is investment advice.
        </p>
      </section>

      {/* Auth panel */}
      <section className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-[420px]">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <AvelMark size={30} />
            <Wordmark />
          </div>

          {gate === "checking" ? (
            <p className="flex items-center gap-2 text-[13px] text-muted">
              <Loader2 size={15} className="animate-spin" /> Checking access…
            </p>
          ) : gate === "locked" ? (
            <>
              <p className="kicker mb-2">Private workspace</p>
              <h2 className="font-display text-[1.55rem] font-bold leading-[1.14] tracking-[-0.04em] text-ink">Enter the secret key</h2>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">This desk is locked. Type the secret key to open the sign-in form.</p>
              <form onSubmit={unlockGate} className="mt-6 space-y-3.5" noValidate>
                <div>
                  <label className="label" htmlFor="gate-key">Secret key</label>
                  <input
                    id="gate-key"
                    type="password"
                    className="input"
                    value={gateKey}
                    onChange={(e) => setGateKey(e.target.value)}
                    placeholder="Secret key"
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    autoFocus
                  />
                </div>
                {gateError && (
                  <p className="rounded-lg border border-down/30 bg-down/[0.06] px-3 py-2 text-[12.5px] leading-relaxed text-down" role="alert">
                    {gateError}
                  </p>
                )}
                <button type="submit" className="btn btn-primary btn-lg w-full" disabled={gateBusy || gateKey.length === 0}>
                  {gateBusy ? <Loader2 size={15} className="animate-spin" /> : <Lock size={14} />}
                  {gateBusy ? "Checking…" : "Unlock"}
                </button>
              </form>
              <p className="mt-5 text-[11.5px] leading-relaxed text-muted">
                The key is checked on the server. A correct key unlocks sign-in on this browser for 30 days.
              </p>
            </>
          ) : (
            <>
          <p className="kicker mb-2">Welcome</p>
          <h2 className="font-display text-[1.55rem] font-bold leading-[1.14] tracking-[-0.04em] text-ink">{tab === "signin" ? "Sign in to your desk" : "Create your desk"}</h2>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">
            {tab === "signin" ? "Your watchlists, research, portfolios and paper accounts are waiting." : "Free workspace with your own watchlists, portfolios, research history and journal."}
          </p>

          <button
            type="button"
            onClick={() => void enterDemo()}
            disabled={busy !== null}
            className="btn btn-lg mt-6 w-full justify-between border-accent/40 bg-accent/[0.07] text-ink hover:bg-accent/[0.12]"
          >
            <span className="flex items-center gap-2.5">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-accent text-white [data-mode=trading]_&:text-canvas">
                {busy === "demo" ? <Loader2 size={14} className="animate-spin" /> : <ArrowRight size={14} />}
              </span>
              <span className="text-left">
                <span className="block text-[13.5px] font-medium leading-tight">Enter the demo workspace</span>
                <span className="block text-[11px] font-normal text-muted">One click — no sign-up needed</span>
              </span>
            </span>
          </button>

          <div className="my-6 flex items-center gap-3 text-[10.5px] uppercase tracking-[0.18em] text-muted">
            <span className="h-px flex-1 bg-line" /> or use an account <span className="h-px flex-1 bg-line" />
          </div>

          <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg border border-line bg-surface/60 p-1">
            {(["signin", "register"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => { setTab(t); setError(null); }}
                className={cn("rounded-md px-3 py-2 text-[12.5px] font-medium transition-colors", tab === t ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink")}
              >
                {t === "signin" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-3.5" noValidate>
            {tab === "register" && (
              <div>
                <label className="label" htmlFor="name">Full name</label>
                <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Alex Morgan" autoComplete="name" maxLength={80} />
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">Email</label>
              <input id="email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <input id="password" type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={tab === "register" ? "At least 8 characters" : "Your password"} autoComplete={tab === "register" ? "new-password" : "current-password"} />
            </div>

            {error && <p className="rounded-lg border border-down/30 bg-down/[0.06] px-3 py-2 text-[12.5px] leading-relaxed text-down" role="alert">{error}</p>}

            <button type="submit" className="btn btn-primary btn-lg w-full" disabled={busy !== null}>
              {busy === "form" ? <Loader2 size={15} className="animate-spin" /> : <Lock size={14} />}
              {busy === "form" ? "Please wait…" : tab === "signin" ? "Sign in" : "Create account"}
            </button>
          </form>

          <p className="mt-5 text-[11.5px] leading-relaxed text-muted">
            Demo account: <span className="num">demo@avel.local</span> / <span className="num">avel-demo</span>. Passwords are hashed on the server. API keys are encrypted and never sent back to the browser.
          </p>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
