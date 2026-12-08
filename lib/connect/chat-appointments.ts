import type { Message } from "./data";

type Decision = "accepted" | "declined" | "alternative";
type Appointment = { at: number; decision?: Decision };
const datePattern = "(\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} UTC)";
const proposalPattern = new RegExp(`^Appointment proposal(?:\\s*·\\s*|\\s*)${datePattern}$`);
const responsePattern = new RegExp(
  `^Appointment (accepted|declined|alternative) · ([a-z0-9_-]{1,100})(?: · ${datePattern})?$`, "i",
);

function utcTime(value: string) {
  const iso = value.replace(" ", "T").replace(" UTC", ":00.000Z");
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && date.toISOString() === iso ? date.getTime() : null;
}

export function appointmentReply(id: string, decision: Decision, proposal?: string) {
  const date = proposal && proposalPattern.exec(proposal)?.[1];
  return `Appointment ${decision} · ${id}${date ? ` · ${date}` : ""}`;
}

export function isAppointmentProposal(text: string) {
  return proposalPattern.test(text);
}

export function isAppointmentReply(text: string) {
  return responsePattern.test(text);
}

export function chatAppointments(messages: Message[]) {
  const appointments = new Map<string, Appointment>();
  const authors = new Map<string, boolean>();
  const replies = new Map<string, { decision: Decision; at: number }>();
  const ordered = [...messages].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

  for (const message of ordered) {
    if (message.kind !== "text" || message.status === "failed" || message.status === "pending") continue;
    const proposal = proposalPattern.exec(message.text);
    if (proposal) {
      const at = utcTime(proposal[1]);
      if (at !== null) {
        appointments.set(message.id, { at });
        authors.set(message.id, message.fromMe);
      }
      continue;
    }

    const reply = responsePattern.exec(message.text);
    if (!reply) continue;
    const decision = reply[1].toLowerCase() as Decision;
    const original = appointments.get(reply[2]);
    if (!original || original.decision || authors.get(reply[2]) === message.fromMe) continue;
    if (decision === "accepted" && message.at >= original.at) continue;
    const at = reply[3] ? utcTime(reply[3]) : null;
    if (decision === "alternative" ? at === null || at <= message.at : reply[3] !== undefined) continue;

    original.decision = decision;
    replies.set(message.id, { decision, at: original.at });
    if (decision === "alternative" && at !== null) {
      appointments.set(message.id, { at });
      authors.set(message.id, message.fromMe);
    }
  }

  return { appointments, replies };
}
