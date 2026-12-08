"use client";

import { useRef, useState, type FormEvent } from "react";
import { getChatToolsCopy } from "@/lib/connect/chat-tools-copy";
import { Sheet } from "./feedback";

export function AppointmentProposal({ onClose, onSend, locale = "en", title }: {
  locale?: string;
  title?: string;
  onClose: () => void;
  onSend: (text: string) => Promise<boolean>;
}) {
  const copy = getChatToolsCopy(locale);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
      setError(copy.future);
      return;
    }

    sending.current = true;
    setBusy(true);
    setError("");
    const utc = date.toISOString().slice(0, 16).replace("T", " ");
    try {
      if (await onSend(`Appointment proposal · ${utc} UTC`)) onClose();
      else setError(copy.failed);
    } catch {
      setError(copy.failed);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Sheet open title={title ?? copy.appointment} onClose={() => { if (!sending.current) onClose(); }}>
      <form className="space-y-3 pb-2" onSubmit={(event) => void submit(event)}>
        <label className="block text-sm">
          {copy.dateTime} ({Intl.DateTimeFormat().resolvedOptions().timeZone})
          <input type="datetime-local" required value={value} disabled={busy}
            onChange={(event) => setValue(event.target.value)}
            className="mt-1 block w-full min-w-0 rounded border border-border bg-background p-2" />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="submit" disabled={busy || !value}
          className="rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">
          {busy ? copy.sending : copy.sendProposal}
        </button>
      </form>
    </Sheet>
  );
}
