"use client";

import { PI_NETWORK_CONFIG } from "@/lib/system-config";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConnect } from "@/contexts/connect-context";
import { Avatar, Header, IconButton, Button, EmptyState, TextInput, TextArea, cx } from "./ui";
import { Overlay, ConfirmDialog } from "./feedback";
import { usePiAuth } from "@/contexts/pi-auth-context";
import { downloadEmailAttachment } from "@/lib/api-client";
import {
  IconMail,
  IconInbox,
  IconArrowUp,
  IconEdit,
  IconPlus,
  IconPaperclip,
  IconSend,
  IconTrash,
  IconFile,
  IconDownload,
} from "./icons";
import { formatDate, timeAgo, type Email, type EmailFolder } from "@/lib/connect/data";

function forwardEmailCopy(lang: string) {
  if (lang === "ar") return { action: "إعادة توجيه", heading: "رسالة مُعاد توجيهها", from: "من", date: "التاريخ", attachmentError: "تعذّر تحميل المرفق الأصلي. حاول مجددًا أو أزله قبل الإرسال." };
  if (lang === "fr") return { action: "Transférer", heading: "Message transféré", from: "De", date: "Date", attachmentError: "Impossible de charger la pièce jointe d’origine. Réessayez ou retirez-la avant envoi." };
  return { action: "Forward", heading: "Forwarded message", from: "From", date: "Date", attachmentError: "Could not load the original attachment. Try again or remove it before sending." };
}

type MailboxViewProps = Pick<ReturnType<typeof useConnect>,
  "t" | "lang" | "emails" | "sendEmail" | "markEmailRead" | "deleteEmail" | "pushToast" | "contacts"
> & { saveDraft?: ReturnType<typeof useConnect>["saveDraft"]; internalOnly?: boolean };

export function EmailsView() {
  const mailbox = useConnect();
  return <MailboxView mailbox={{ ...mailbox, internalOnly: !PI_NETWORK_CONFIG.EXTERNAL_EMAIL_ENABLED }} />;
}

export function MailboxView({ mailbox }: { mailbox: MailboxViewProps }) {
  const { t, emails, saveDraft } = mailbox;
  const [folder, setFolder] = useState<EmailFolder>("inbox");
  const [composeOpen, setComposeOpen] = useState(false);
  const [reading, setReading] = useState<Email | null>(null);
  const [replyTo, setReplyTo] = useState<Email | null>(null);
  const [forwarding, setForwarding] = useState(false);

  const folderEmails = useMemo(
    () => emails.filter((e) => e.folder === folder).sort((a, b) => b.at - a.at),
    [emails, folder],
  );

  const folders: { id: EmailFolder; label: string; icon: ReactNode }[] = [
    { id: "inbox", label: t.inbox, icon: <IconInbox className="h-4 w-4" /> },
    { id: "sent", label: t.sentFolder, icon: <IconArrowUp className="h-4 w-4" /> },
    { id: "drafts", label: t.drafts, icon: <IconEdit className="h-4 w-4" /> },
  ];

  return (
    <div className="pb-24">
      <Header
        title={t.emailsTitle}
        right={
          <IconButton
            className="h-9 w-9 bg-primary text-primary-foreground"
            onClick={() => {
              setForwarding(false);
              setReplyTo(null);
              setComposeOpen(true);
            }}
            aria-label={t.compose}
          >
            <IconPlus className="h-5 w-5" />
          </IconButton>
        }
      />

      {/* folder tabs */}
      <div className="flex gap-2 px-4 pt-3">
        {folders.filter((f) => f.id !== "drafts" || saveDraft).map((f) => (
          <button
            key={f.id}
            onClick={() => setFolder(f.id)}
            className={cx(
              "pc-press flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold",
              folder === f.id ? "bg-primary text-primary-foreground" : "pc-glass text-muted-foreground",
            )}
          >
            {f.icon}
            {f.label}
          </button>
        ))}
      </div>

      {folderEmails.length === 0 ? (
        <EmptyState icon={<IconMail className="h-7 w-7" />} title={t.noEmails} />
      ) : (
        <ul className="px-2 pt-3">
          {folderEmails.map((e, i) => (
            <li key={e.id} style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }} className="pc-fade-up">
              <button
                onClick={() => {
                  if (e.folder === "drafts") {
                    setForwarding(false);
                    setReplyTo(e);
                    setComposeOpen(true);
                  } else {
                    setReading(e);
                  }
                }}
                className="pc-press flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-start hover:bg-card/50"
              >
                <Avatar name={e.senderName} color={e.color} size={46} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <div className="flex flex-col">
                      <span className={cx("truncate", e.folder === "inbox" && !e.read ? "font-bold text-foreground" : "font-semibold text-foreground")}>
                        {e.folder === "sent" ? `${t.to} ${e.recipient}` : e.senderName}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {e.type === "internal" ? "Internal" : "External"}
                        {e.type === "external" && e.deliveryStatus && ` • ${e.deliveryStatus}`}
                      </span>
                    </div>
                    <span className="ms-auto shrink-0 text-[11px] text-muted-foreground">{timeAgo(e.at)}</span>
                  </div>
                  <p className={cx("mt-0.5 truncate text-sm", !e.read && e.folder === "inbox" ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {e.subject}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground pc-clamp-1">{e.body}</p>
                  {e.attachmentName && (
                    <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-turquoise">
                      <IconPaperclip className="h-3 w-3" />
                      {e.attachmentName} {e.attachmentSize && `(${Math.round(e.attachmentSize / 1024)}KB)`}
                    </span>
                  )}
                </div>
                {!e.read && e.folder === "inbox" && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-primary" />}
              </button>
            </li>
          ))}
        </ul>
      )}

      <ReadEmail
        mailbox={mailbox}
        email={saveDraft ? reading : emails.find((email) => email.id === reading?.id) ?? null}
        onClose={() => setReading(null)}
        onForward={(e) => {
          setReading(null);
          setForwarding(true);
          setReplyTo(e);
          setComposeOpen(true);
        }}
        onReply={(e) => {
          setReading(null);
          setForwarding(false);
          setReplyTo(e);
          setComposeOpen(true);
        }}
      />

      <ComposeEmail
        mailbox={mailbox}
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        replyTo={replyTo}
        forwarding={forwarding}
      />
    </div>
  );
}

function ReadEmail({
  mailbox,
  email,
  onClose,
  onReply,
  onForward,
}: {
  mailbox: MailboxViewProps;
  email: Email | null;
  onClose: () => void;
  onReply: (e: Email) => void;
  onForward: (e: Email) => void;
}) {
  const { t, markEmailRead, deleteEmail, lang, pushToast } = mailbox;
  const { sessionToken, isCurrentSession } = usePiAuth();
  const [confirm, setConfirm] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const downloadingRef = useRef(false);

  const downloadContextRef = useRef({
    sessionToken,
    emailId: email?.id,
  });

  downloadContextRef.current = {
    sessionToken,
    emailId: email?.id,
  };

  const download = async (): Promise<void> => {
    const selected = email;
    const token = sessionToken;

    if (downloadingRef.current || !selected?.attachmentId) return;

    if (!token) {
      pushToast("Please sign in before downloading an attachment.", "error");
      return;
    }

    downloadingRef.current = true;
    setDownloading(true);

    try {
      const blob = await downloadEmailAttachment(token, selected.id);

      if (
        !isCurrentSession(token) ||
        downloadContextRef.current.sessionToken !== token ||
        downloadContextRef.current.emailId !== selected.id
      ) {
        return;
      }

      if (blob.size !== selected.attachmentSize) {
        throw new Error("The attachment download is incomplete.");
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      try {
        link.href = url;
        link.download = selected.attachmentName || "attachment";
        document.body.appendChild(link);
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } catch (error) {
      if (
        !isCurrentSession(token) ||
        downloadContextRef.current.sessionToken !== token ||
        downloadContextRef.current.emailId !== selected.id
      ) {
        return;
      }

      pushToast(
        error instanceof Error
          ? error.message
          : "Unable to download email attachment.",
        "error",
      );
    } finally {
      downloadingRef.current = false;
      setDownloading(false);
    }
  };

  useEffect(() => {
    if (email && !email.read) {
      void markEmailRead(email.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email?.id]);

  return (
    <Overlay
      open={!!email}
      onClose={onClose}
      title={email?.subject}
      right={
        email && (
          <IconButton className="h-9 w-9 text-destructive" onClick={() => setConfirm(true)} aria-label="Delete">
            <IconTrash className="h-5 w-5" />
          </IconButton>
        )
      }
    >
      {email && (
        <div className="px-4 py-4">
          <div className="flex items-center gap-3">
            <Avatar name={email.senderName} color={email.color} size={52} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="truncate font-bold">{email.senderName}</p>
                <span className="inline-block whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                  {email.type === "internal" ? "Internal" : "External"}
                </span>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {email.type === "internal" ? email.recipient : email.recipient}
                {email.type === "external" && email.deliveryStatus && ` • ${email.deliveryStatus}`}
              </p>
            </div>
            <span className="text-xs text-muted-foreground">{formatDate(email.at, lang)}</span>
          </div>

          <h1 className="mt-5 text-xl font-bold text-balance">{email.subject}</h1>
          <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{email.body}</p>

          {email.attachmentName && (
            <div className="mt-5 flex items-center gap-3 rounded-2xl pc-glass p-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-turquoise/20 text-turquoise">
                <IconFile className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {email.attachmentName}
                {email.attachmentSize && ` (${Math.round(email.attachmentSize / 1024)}KB)`}
              </span>
              <button
                type="button"
                disabled={downloading || !email.attachmentId}
                onClick={() => void download()}
                className="pc-press text-muted-foreground disabled:opacity-40"
                aria-label="Download"
                aria-busy={downloading}
              >
                <IconDownload className="h-5 w-5" />
              </button>
            </div>
          )}

          {email.folder !== "drafts" && (
            <div className="mt-6 flex flex-wrap gap-2">
              {!email.peerDeleted && (
                <Button variant="primary" className="flex-1 py-3.5" onClick={() => onReply(email)}>
                  <IconSend className="h-5 w-5 rtl:rotate-180" />
                  {t.reply}
                </Button>
              )}
              <Button className="flex-1 py-3.5" onClick={() => onForward(email)}>
                {forwardEmailCopy(lang).action}
              </Button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirm}
        title={t.emailsTitle}
        message={`${email?.subject || ""}`}
        confirmLabel={t.confirm}
        cancelLabel={t.cancel}
                onConfirm={async () => {
          if (!email) return;

          const deleted = await deleteEmail(email.id);
          if (!deleted) return;

          setConfirm(false);
          onClose();
        }}

        onCancel={() => setConfirm(false)}
      />
    </Overlay>
  );
}

function ComposeEmail({
  mailbox,
  open,
  onClose,
  replyTo,
  forwarding,
}: {
  mailbox: MailboxViewProps;
  open: boolean;
  onClose: () => void;
  replyTo: Email | null;
  forwarding: boolean;
}) {
  const { t, lang, sendEmail, saveDraft, pushToast, contacts, internalOnly } = mailbox;
  const { sessionToken, isCurrentSession } = usePiAuth();
  const copy = forwardEmailCopy(lang);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attachmentName, setAttachmentName] = useState<string | undefined>();
  const [attachmentSize, setAttachmentSize] = useState<number | undefined>();
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const initialized = useRef<string | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const requestRef = useRef<{ key: string; id: string } | null>(null);

  const composeKey = `${forwarding ? "forward" : "compose"}:${replyTo?.id || "new"}`;
  if (open && initialized.current !== composeKey) {
    initialized.current = composeKey;
    setAttachmentFile(null);
    requestRef.current = null;
    if (forwarding && replyTo) {
      setTo("");
      setSubject((/^(?:Fwd|Fw|Tr):/i.test(replyTo.subject) ? replyTo.subject : `Fwd: ${replyTo.subject}`).slice(0, 120));
      const sender = replyTo.senderName;
      const header = `--- ${copy.heading} ---\n${copy.from}: ${sender}\n${copy.date}: ${formatDate(replyTo.at, lang)}\n\n`;
      setBody(header.length + replyTo.body.length <= 4000 ? header + replyTo.body : replyTo.body);
      setAttachmentName(replyTo.attachmentId ? replyTo.attachmentName || t.file : undefined);
      setAttachmentSize(replyTo.attachmentId ? replyTo.attachmentSize : undefined);
    } else if (replyTo?.folder === "drafts") {
      setTo(replyTo.recipient);
      setSubject(replyTo.subject);
      setBody(replyTo.body);
      setAttachmentName(replyTo.attachmentName);
      setAttachmentSize(replyTo.attachmentSize);
    } else if (replyTo) {
      setTo(
        replyTo.type === "internal" && !replyTo.fromMe
          ? `@${replyTo.senderUsername || ""}`
          : replyTo.recipient,
      );
      setSubject(replyTo.subject.startsWith("Re:") ? replyTo.subject : `Re: ${replyTo.subject}`);
      setBody("");
      setAttachmentName(undefined);
      setAttachmentSize(undefined);
    } else {
      setTo("");
      setSubject("");
      setBody("");
      setAttachmentName(undefined);
      setAttachmentSize(undefined);
    }
  }
  if (!open && initialized.current !== null) initialized.current = null;

  const send = async (): Promise<void> => {
    if (sendingRef.current) return;

    const recipient = to.trim().toLowerCase();
    if (internalOnly && !/^@[a-z0-9._-]{1,32}$/.test(recipient)) {
      pushToast("Enter an internal Pi username such as @username.", "error");
      return;
    }

    if (!recipient) {
      pushToast(
        "Please enter a recipient (e.g., @username or email@domain.com)",
        "error",
      );
      return;
    }

    sendingRef.current = true;
    setSending(true);

    try {
      let file = attachmentFile;
      if (!file && forwarding && replyTo?.attachmentId && attachmentName) {
        try {
          if (!sessionToken) throw new Error();
          const blob = await downloadEmailAttachment(sessionToken, replyTo.id);
          if (!isCurrentSession(sessionToken)) return;
          if (attachmentSize !== undefined && blob.size !== attachmentSize) throw new Error();
          file = new File([blob], attachmentName, { type: blob.type });
          setAttachmentFile(file);
        } catch {
          pushToast(copy.attachmentError, "error");
          return;
        }
      }
      const key = JSON.stringify([
        recipient,
        subject.trim() || "(no subject)",
        body,
        attachmentName,
        attachmentSize,
      ]);

      if (requestRef.current?.key !== key) {
        requestRef.current = {
          key,
          id: crypto.randomUUID(),
        };
      }

      const sent = await sendEmail(
        recipient,
        subject,
        body,
        attachmentName,
        attachmentSize,
        requestRef.current.id,
        file ?? undefined,
      );

      if (sent) {
        requestRef.current = null;
        onClose();
      }
    } catch {
      pushToast("Unable to send email. Please try again.", "error");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const draft = () => {
    if (sendingRef.current || !saveDraft) return;

    const recipient = to.trim().toLowerCase();

    if (!recipient) {
      pushToast("Please enter a recipient", "error");
      return;
    }

    saveDraft(recipient, subject, body, attachmentName, attachmentSize);
    pushToast(t.draftSaved, "success");
    onClose();
  };

  return (
    <Overlay
      open={open}
      onClose={() => {
        if (!sendingRef.current) onClose();
      }}
      title={forwarding ? copy.action : t.compose}
      right={saveDraft && !(forwarding && attachmentName) && (
        <IconButton className="h-9 w-9 text-gold" onClick={draft} aria-label={t.saveDraft}>
          <IconEdit className="h-5 w-5" />
        </IconButton>
      )}
    >
      <fieldset
        disabled={sending}
        aria-busy={sending}
        className="m-0 flex min-w-0 flex-col gap-3 border-0 px-4 py-4"
      >
        <div>
          <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{t.to}</label>
          <div className="mt-1.5 rounded-xl bg-input/70 border border-border px-3 py-3">
            <input
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder={internalOnly ? "@username" : "@username or email@domain.com"}
              list="contact-usernames"
              className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              {!internalOnly && to.includes("@") && !to.startsWith("@") && "📧 External email"}
              {to.startsWith("@") && "👤 Internal Pi user"}
              {internalOnly ? "Only internal Pi mail is available." : !to && "Enter @ for internal or email for external"}
            </p>
          </div>
          <datalist id="contact-usernames">
            {contacts.map((c) => (
              <option key={c.id} value={`@${c.username}`} />
            ))}
          </datalist>
        </div>

        <div>
          <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{t.subject}</label>
          <TextInput
            className="mt-1.5"
            value={subject}
            maxLength={120}
            placeholder={t.subjectPh}
            onChange={(e) => setSubject(e.target.value)}
          />
        </div>

        <div>
          <TextArea
            rows={8}
            value={body}
            maxLength={4000}
            placeholder={t.emailBody}
            onChange={(e) => setBody(e.target.value)}
          />
        </div>

        {attachmentName ? (
          <div className="flex items-center gap-3 rounded-2xl pc-glass p-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-turquoise/20 text-turquoise">
              <IconFile className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{attachmentName}</p>
              {attachmentSize && <p className="text-xs text-muted-foreground">{Math.round(attachmentSize / 1024)}KB</p>}
            </div>
            <button
              onClick={() => {
                setAttachmentFile(null);
                setAttachmentName(undefined);
                setAttachmentSize(undefined);
                requestRef.current = null;

                if (fileRef.current) {
                  fileRef.current.value = "";
                }
              }}
              className="pc-press text-destructive"
              aria-label={t.cancel}
            >
              <IconTrash className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            onClick={() => fileRef.current?.click()}
            className="pc-press flex items-center justify-center gap-2 rounded-2xl border border-dashed border-border py-3 text-sm font-medium text-muted-foreground"
          >
            <IconPaperclip className="h-4 w-4" />
            Attach file (max 10MB)
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            if (sendingRef.current) return;

            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";

            if (!file) return;

            if (file.size === 0 || file.size > 10 * 1024 * 1024) {
              pushToast(
                "Email attachment must be between 1 byte and 10 MB.",
                "error",
              );
              return;
            }

            setAttachmentFile(file);
            setAttachmentName(file.name);
            setAttachmentSize(file.size);
            requestRef.current = null;
          }}
        />

        <Button variant="primary" className="mt-2 w-full py-3.5" onClick={send}>
          <IconSend className="h-5 w-5 rtl:rotate-180" />
                    {t.send}
        </Button>
      </fieldset>
    </Overlay>
  );
}
