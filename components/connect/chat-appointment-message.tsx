"use client";

import { useRef, useState } from "react";
import type { Message } from "@/lib/connect/data";
import { appointmentReply, chatAppointments } from "@/lib/connect/chat-appointments";
import { getChatToolsCopy } from "@/lib/connect/chat-tools-copy";
import { AppointmentProposal } from "./appointment-proposal";

export function ChatAppointmentMessage({ message, history, locale, send }: {
  message: Message;
  history: ReturnType<typeof chatAppointments>;
  locale: string;
  send?: (text: string) => Promise<boolean>;
}) {
  const copy = getChatToolsCopy(locale);
  const appointment = history.appointments.get(message.id);
  const reply = history.replies.get(message.id);
  const [submitted, setSubmitted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [alternative, setAlternative] = useState(false);
  const sending = useRef(false);

  async function respond(decision: "accepted" | "declined" | "alternative", proposal?: string) {
    if (!send || sending.current || submitted) return false;
    sending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (await send(appointmentReply(message.id, decision, proposal))) {
        setSubmitted(true);
        return true;
      }
    } catch {
      // The action remains available for retry.
    } finally {
      sending.current = false;
      setBusy(false);
    }
    setFailed(true);
    return false;
  }

  const at = appointment?.at ?? reply?.at;
  if (at === undefined) return null;
  const expired = at <= Date.now();
  const status = appointment?.decision ?? (!appointment ? reply?.decision : undefined);

  return (
    <div className={`flex ${message.fromMe ? "justify-end" : "justify-start"}`}>
      <article className="max-w-[90%] space-y-2 rounded-2xl border border-border bg-card p-3 text-sm">
        <p className="font-semibold">{reply?.decision === "alternative" ? copy.counter : copy.proposal}</p>
        <time dateTime={new Date(at).toISOString()}>
          {new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(at)}
        </time>
        <p role="status">{status ? copy[status] : submitted ? copy.responseSent : expired ? copy.expired : copy.awaiting}</p>
        {appointment && !message.fromMe && !status && !submitted && send && (
          <div className="flex flex-wrap gap-2">
            {(!expired ? (["accepted", "declined"] as const) : (["declined"] as const)).map((decision) => (
              <button key={decision} className="rounded border border-border px-2 py-1" type="button" disabled={busy}
                onClick={() => void respond(decision)}>{decision === "accepted" ? copy.accept : copy.decline}</button>
            ))}
            <button type="button" disabled={busy} className="rounded border border-border px-2 py-1"
              onClick={() => setAlternative(true)}>{copy.counter}</button>
          </div>
        )}
        {failed && !alternative && <p role="alert" className="text-destructive">{copy.failed}</p>}
      </article>
      {alternative && !status && (
        <AppointmentProposal locale={locale} title={copy.counter} onClose={() => setAlternative(false)}
          onSend={(proposal) => respond("alternative", proposal)} />
      )}
    </div>
  );
}
