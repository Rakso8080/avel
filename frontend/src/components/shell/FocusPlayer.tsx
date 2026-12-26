"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Headphones, Pause, Play, Volume2, X } from "lucide-react";
import { AMBIENT_SOUNDS, AmbientEngine, type AmbientSound } from "@/lib/ambient";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/format";

// Focus Player: procedural ambient soundscapes (Web Audio) + an honest Spotify state.
export function FocusPlayer() {
  const { prefs, updatePrefs } = useAuth();
  const music = prefs.music || {};
  const sound: AmbientSound = (AMBIENT_SOUNDS.some((s) => s.id === music.sound) ? music.sound : "rain") as AmbientSound;
  const volume = typeof music.volume === "number" ? music.volume : 0.35;
  const [playing, setPlaying] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const engineRef = useRef<AmbientEngine | null>(null);

  const saveMusic = useCallback(
    (patch: Record<string, any>) => {
      updatePrefs({ music: { ...music, ...patch } }).catch(() => undefined);
    },
    [music, updatePrefs],
  );

  const startSound = useCallback(
    (next: AmbientSound, vol: number) => {
      try {
        if (!engineRef.current) engineRef.current = new AmbientEngine();
        engineRef.current.start(next, vol);
        setPlaying(true);
        setError(null);
      } catch {
        setError("Audio could not start in this browser. Click again or check audio permissions.");
        setPlaying(false);
      }
    },
    [],
  );

  const stopSound = useCallback(() => {
    engineRef.current?.stop();
    setPlaying(false);
  }, []);

  // Stop audio when leaving the app shell or when the user turns on reduced motion.
  useEffect(() => {
    return () => engineRef.current?.stop();
  }, []);
  useEffect(() => {
    if (prefs.reduced_motion && playing) stopSound();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.reduced_motion]);

  useEffect(() => {
    const onToggle = () => setOpen((v) => !v);
    window.addEventListener("avel:focus-player", onToggle);
    return () => window.removeEventListener("avel:focus-player", onToggle);
  }, []);

  const chooseSound = (next: AmbientSound) => {
    if (next === sound && playing) {
      stopSound();
      return;
    }
    saveMusic({ sound: next });
    startSound(next, volume);
    setOpen(true);
  };

  const togglePlay = () => {
    if (playing) stopSound();
    else startSound(sound, volume);
  };

  const changeVolume = (v: number) => {
    saveMusic({ volume: v });
    engineRef.current?.setVolume(v);
  };

  return (
    <>
      {/* Mini pill when the panel is closed */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="glass fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full py-2 pl-3 pr-3.5 text-[12px] font-medium text-ink shadow-glass transition-transform hover:-translate-y-0.5"
          aria-label="Open Focus Player"
          title="Focus Player — ambient soundscapes"
        >
          <Headphones size={14} className="text-accent" />
          <span className="hidden sm:inline">Focus</span>
          {playing ? (
            <span className="flex items-end gap-[2px]" aria-label="Ambient sound playing">
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-3 w-[2.5px] origin-bottom animate-pulse-soft rounded-full bg-accent" style={{ animationDelay: `${i * 0.25}s` }} />
              ))}
            </span>
          ) : (
            <Play size={11} className="text-muted" />
          )}
        </button>
      )}

      <AnimatePresence>
        {open && (
          <motion.section
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="glass fixed bottom-4 left-4 z-40 w-[300px] rounded-2xl p-4 shadow-glass"
            aria-label="Focus Player"
          >
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <p className="kicker">Focus Player</p>
                <p className="mt-0.5 font-display text-[17px] leading-tight text-ink">Ambient desk</p>
              </div>
              <button type="button" className="btn-ghost rounded-md p-1.5" onClick={() => setOpen(false)} aria-label="Minimise Focus Player">
                <X size={15} />
              </button>
            </div>

            <div className="mb-3 flex flex-wrap gap-1.5">
              {AMBIENT_SOUNDS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  title={s.blurb}
                  onClick={() => chooseSound(s.id)}
                  className={cn("chip transition-colors", sound === s.id && playing ? "chip-active" : "hover:text-ink")}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                className="btn-primary grid h-9 w-9 place-items-center rounded-full p-0"
                aria-label={playing ? "Pause ambient sound" : "Play ambient sound"}
              >
                {playing ? <Pause size={15} /> : <Play size={15} className="translate-x-[1px]" />}
              </button>
              <div className="flex flex-1 items-center gap-2">
                <Volume2 size={14} className="shrink-0 text-muted" />
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(volume * 100)}
                  onChange={(e) => changeVolume(Number(e.target.value) / 100)}
                  className="h-1 w-full cursor-pointer accent-[rgb(var(--accent))]"
                  aria-label="Ambient volume"
                />
              </div>
            </div>
            {error && <p className="mt-2 text-[11px] text-down">{error}</p>}
            {prefs.reduced_motion && <p className="mt-2 text-[11px] leading-snug text-muted">Reduced motion is on, so playback is paused. Turn it off in Settings to use ambient sound.</p>}
            <p className="mt-2.5 text-[11px] leading-snug text-muted">
              {playing ? `Playing: ${AMBIENT_SOUNDS.find((s) => s.id === sound)?.label}.` : "Choose a soundscape. Audio is synthesised locally in your browser."}
            </p>

            <div className="mt-3 flex items-start gap-2 rounded-lg border border-line bg-surface/50 px-2.5 py-2">
              <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-muted" />
              <div className="min-w-0 text-[11px] leading-snug">
                <p className="font-medium text-ink">Spotify playlists — not connected</p>
                <p className="mt-0.5 text-muted">
                  Avel Trading Pannel does not ship Spotify playback or store your Spotify password. <Link href="/settings#music" className="link">See Settings</Link> for status.
                </p>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}
