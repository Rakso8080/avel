"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { Modal } from "@/components/ui";

export interface QuickNoteRequest {
  open: boolean;
  entityType?: string;
  entityId?: string;
  title?: string;
}

export function QuickNoteModal({ request, onClose, onSaved }: { request: QuickNoteRequest; onClose: () => void; onSaved?: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (request.open) {
      setTitle(request.title || "");
      setBody("");
    }
  }, [request.open, request.title]);

  const save = async () => {
    if (!title.trim() && !body.trim()) {
      toast.error("Add a title or some text for the note.");
      return;
    }
    setSaving(true);
    try {
      await api("/api/notes", {
        method: "POST",
        body: {
          title: title.trim() || "Quick note",
          body: body.trim(),
          entity_type: request.entityType || "general",
          entity_id: request.entityId || "",
        },
      });
      toast.success("Note saved.");
      onSaved?.();
      onClose();
    } catch (err: any) {
      toast.error(err?.message || "Could not save the note.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={request.open}
      onClose={onClose}
      title={request.entityId ? `Quick note — ${request.entityId}` : "Quick note"}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save note"}</button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor="quick-note-title">Title</label>
          <input id="quick-note-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Watch support at 50-day average" maxLength={140} autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="quick-note-body">Note</label>
          <textarea id="quick-note-body" className="textarea min-h-[120px]" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Your observation, question or reminder…" maxLength={4000} />
        </div>
        <p className="text-[11.5px] text-muted">Notes are saved to your private workspace.</p>
      </div>
    </Modal>
  );
}
