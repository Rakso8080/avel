"use client";

/**
 * SaveToJournal — links a trade record (demo order or broker order) to the
 * Trading Journal. It posts a draft entry built only from the server record,
 * with the trade facts and review prompts. Saving twice never duplicates:
 * the entry is looked up by its trade reference first.
 */

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BookOpen, Check } from "lucide-react";
import { cn } from "@/lib/format";
import { Spinner } from "@/components/ui";
import { saveTradeToJournal, type TradeRecord } from "@/lib/trade";

interface SaveToJournalProps {
  record: TradeRecord;
  className?: string;
}

export function SaveToJournal({ record, className = "" }: SaveToJournalProps) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ id: number; existed: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (record.kind === "manual") return null;

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await saveTradeToJournal(record);
      setSaved(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save this trade to the journal.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn("min-w-0", className)}>
      {saved ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-up">
            <Check size={13} /> {saved.existed ? "Already in your journal" : "Saved to your journal"}
          </span>
          <Link href="/journal" className="btn btn-sm">
            Open journal <ArrowUpRight size={12} />
          </Link>
        </div>
      ) : (
        <button type="button" onClick={() => void save()} disabled={busy} className="btn btn-sm">
          {busy ? <Spinner size={12} /> : <BookOpen size={13} />}
          {busy ? "Saving…" : "Save to journal"}
        </button>
      )}
      {error ? <p className="mt-1.5 text-[11.5px] leading-snug text-down">{error}</p> : null}
      {saved ? (
        <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
          {saved.existed
            ? "This trade already has a journal entry."
            : "A draft with the trade facts and review questions is in your journal. Edit it there."}
        </p>
      ) : null}
    </div>
  );
}
