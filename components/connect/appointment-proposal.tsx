"use client";

import { useRef, useState, type FormEvent } from "react";
import { Sheet } from "./feedback";

export function AppointmentProposal({ onClose, onSend }: {
  onClose: () => void;
  onSend: (text: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
      setError("Choose a future date and time.");
      return;
    }

    sending.current = true;
    setBusy(true);
    setError("");
    const utc = date.toISOString().slice(0, 16).replace("T", " ");
    try {
      if (await onSend(`Appointment proposal · ${utc} UTC`)) onClose();
      else setError("The proposal could not be sent. Try again.");
    } catch {
      setError("The proposal could not be sent. Try again.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Sheet open title="Propose an appointment" onClose={() => { if (!sending.current) onClose(); }}>
      <form className="space-y-3 pb-2" onSubmit={(event) => void submit(event)}>
        <label className="block text-sm">
          Date and time ({Intl.DateTimeFormat().resolvedOptions().timeZone})
          <input type="datetime-local" required value={value} disabled={busy}
            onChange={(event) => setValue(event.target.value)}
            className="mt-1 block w-full min-w-0 rounded border border-border bg-background p-2" />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="submit" disabled={busy || !value}
          className="rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">
          {busy ? "Sending…" : "Send proposal"}
        </button>
      </form>
    </Sheet>
  );
}
