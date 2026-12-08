"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Contact } from "@/lib/connect/data";
import { getChatToolsCopy } from "@/lib/connect/chat-tools-copy";
import { Sheet } from "./feedback";

export type ChatShareMode = "contact" | "email" | "forward";
export const sharedEmailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

export function ChatShareForm({ mode, locale, contacts, onClose, onSend }: {
  mode: ChatShareMode;
  locale: string;
  contacts: Contact[];
  onClose: () => void;
  onSend: (value: string, messageId: string, signal: AbortSignal) => Promise<boolean>;
}) {
  const copy = getChatToolsCopy(locale);
  const title = mode === "contact" ? copy.shareContact : mode === "email" ? copy.shareEmail : copy.forward;
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const retry = useRef<{ value: string; id: string } | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const target = mode === "email" ? value.trim() : value.trim().replace(/^@/, "");
    if (mode === "email" ? !sharedEmailPattern.test(target) : !/^[a-z0-9._-]{1,32}$/i.test(target)) {
      setFailed(true);
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);
    if (retry.current?.value !== target) retry.current = { value: target, id: crypto.randomUUID() };
    try {
      if (await onSend(target, retry.current.id, controller.signal)) {
        if (!controller.signal.aborted) onClose();
      } else if (!controller.signal.aborted) setFailed(true);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <Sheet open title={title} onClose={() => { if (!request.current) onClose(); }}>
      <form className="space-y-3 pb-2" onSubmit={(event) => void submit(event)}>
        <label className="block space-y-1 text-sm">
          <span>{mode === "email" ? copy.email : mode === "contact" ? copy.choose : copy.recipient}</span>
          {mode === "contact" && contacts.length > 0 ? (
            <select required disabled={busy} value={value} onChange={(event) => setValue(event.target.value)}
              className="block w-full rounded border border-border bg-background p-2">
              <option value="">{copy.choose}</option>
              {contacts.map((contact) => (
                <option key={contact.id} value={contact.username}>{contact.name} (@{contact.username})</option>
              ))}
            </select>
          ) : (
            <input required disabled={busy} value={value} onChange={(event) => setValue(event.target.value)}
              list={mode === "forward" ? "forward-chat-contacts" : undefined}
              type={mode === "email" ? "email" : "text"} maxLength={mode === "email" ? 254 : 33}
              placeholder={mode !== "email" ? "@username" : undefined} dir="ltr"
              className="block w-full rounded border border-border bg-background p-2" />
          )}
        </label>
        {mode === "forward" && contacts.length > 0 && (
          <datalist id="forward-chat-contacts">
            {contacts.map((contact) => <option key={contact.id} value={`@${contact.username}`}>{contact.name}</option>)}
          </datalist>
        )}
        {failed && <p role="alert" className="text-sm text-destructive">{copy.failed}</p>}
        <button type="submit" disabled={busy || !value}
          className="rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">
          {busy ? copy.sending : copy.send}
        </button>
      </form>
    </Sheet>
  );
}
