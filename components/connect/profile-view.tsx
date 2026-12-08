"use client";

import { PI_NETWORK_CONFIG } from "@/lib/system-config";
import { useRef, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { piCardUrl } from "@/lib/connect/pi-card";
import { useConnect } from "@/contexts/connect-context";
import { Avatar, Header, Button, IconButton, TextInput, cx } from "./ui";
import { Sheet } from "./feedback";
import {
  IconBack,
  IconCamera,
  IconCopy,
  IconCheck,
  IconGlobe,
  IconEdit,
  IconShield,
  IconChevron,
  IconSparkle,
} from "./icons";
import { LANGUAGES, fileToAvatar, type LangId, type UserStatus } from "@/lib/connect/data";
import { IconLogout } from "./icons";
import { usePiAuth } from "@/contexts/pi-auth-context";
import { AccountDeletionSettings } from "./account-deletion-settings";
import { AccountSubscriptionStatus } from "./account-subscription-status";
import { CallSafetySettings } from "./call-safety-settings";
import { productionPiNetOrigin } from "@/lib/production-origins.mjs";

function callSecurityTitle(language: LangId) {
  if (language === "ar") return "أمان المكالمات";
  if (language === "fr") return "Sécurité des appels";
  return "Call security";
}

export function CallSecurityView({ peer, changedKey, onBack }: {
  peer?: string;
  changedKey?: import("@/lib/connect/call-identity").ChangedCallKey;
  onBack: () => void;
}) {
  const { profile, t } = useConnect();
  const { piUsername } = usePiAuth();
  const username = piUsername || profile.username;

  return (
    <div className="pb-24">
      <Header title={callSecurityTitle(profile.language)} left={
        <IconButton aria-label={t.back} onClick={onBack}>
          <IconBack className="h-5 w-5 rtl:rotate-180" />
        </IconButton>
      } />
      <div className="mt-4 px-4">
        <CallSafetySettings
          key={JSON.stringify([username, peer])}
          username={username}
          initialPeer={peer}
          changedKey={changedKey}
          accountLinked={PI_NETWORK_CONFIG.PRODUCTION_REVIEW}
          language={profile.language}
        />
      </div>
    </div>
  );
}

export function ProfileView({ onOpenCallSecurity }: { onOpenCallSecurity: () => void }) {
  const { t, profile, setLanguage, pushToast, logout, updateProfile } = useConnect();
  const { sessionToken, piUsername } = usePiAuth();
  const [cardOpen, setCardOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(`@${profile.username}`);
    } catch {
      /* ignore */
    }
    setCopied(true);
    pushToast(t.copied || "Copied to clipboard", "success");
    setTimeout(() => setCopied(false), 1600);
  };

  const currentLang = LANGUAGES.find((l) => l.id === profile.language);
  const shareLabel = profile.language === "ar" ? "مشاركة One Connect" :
    profile.language === "fr" ? "Partager One Connect" : "Share One Connect";
  const cardUrl = sessionToken && PI_NETWORK_CONFIG.PRODUCTION_REVIEW
    ? piCardUrl(piUsername ?? "") : null;
  const cardLabel = profile.language === "ar" ? "بطاقة Pi" :
    profile.language === "fr" ? "Carte Pi" : "Pi card";
  const share = async (url: string, title: string) => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      pushToast(t.copied || "Copied to clipboard", "success");
    } catch {
      pushToast(url, "default");
    }
  };

  return (
    <div className="pb-24">
      <Header title={t.profileTitle} />

      {/* identity hero */}
      <div className="px-4 pt-4">
        <div className="pc-glass flex flex-col items-center rounded-3xl p-6 text-center">
          <Avatar name={profile.displayName} color={280} src={profile.avatar} size={100} />
          <h2 className="mt-4 text-xl font-bold">{profile.displayName}</h2>
          <p className="text-sm text-turquoise">@{profile.username}</p>
          <Button variant="outline" className="mt-4 py-2.5" onClick={() => setEditOpen(true)}>
            <IconEdit className="h-4 w-4" />
            {t.editProfile}
          </Button>
        </div>
      </div>

      {/* digital ID */}
      <div className="mt-4 px-4">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t.yourDigitalId}</h3>
        <button
          onClick={copyId}
          className="pc-press flex w-full items-center gap-3 rounded-2xl pc-glass p-4 text-start"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-turquoise/15 text-turquoise">
            <IconShield className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-bold text-foreground">@{profile.username}</p>
            <p className="truncate text-xs text-muted-foreground">{t.digitalIdHint}</p>
          </div>
          {copied ? <IconCheck className="h-5 w-5 text-success" /> : <IconCopy className="h-5 w-5 text-muted-foreground" />}
        </button>
        {PI_NETWORK_CONFIG.PRODUCTION_REVIEW && (
          <Button variant="outline" className="mt-2 w-full" onClick={() => void share(productionPiNetOrigin, t.appName)}>{shareLabel}</Button>
        )}
      </div>

      {cardUrl && (
        <>
          <div className="mt-2 px-4">
            <Button variant="outline" className="w-full" onClick={() => setCardOpen(true)}>{cardLabel}</Button>
          </div>
          <Sheet open={cardOpen} onClose={() => setCardOpen(false)} title={cardLabel}>
            <div className="flex flex-col items-center gap-4 px-4 pb-4">
              <p dir="ltr" className="font-semibold">@{piUsername}</p>
              <QRCodeSVG value={cardUrl} size={176} marginSize={4} title={cardLabel} />
              <input dir="ltr" readOnly aria-label={cardLabel} value={cardUrl}
                onFocus={(event) => event.currentTarget.select()} className="w-full rounded-xl border p-2 text-sm" />
              <Button variant="outline" onClick={() => void share(cardUrl, `@${piUsername}`)}>
                {profile.language === "ar" ? "مشاركة الرابط" :
                  profile.language === "fr" ? "Partager le lien" : "Share link"}
              </Button>
            </div>
          </Sheet>
        </>
      )}

      {/* status */}
      <div className="mt-4 px-4">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t.status || "Status"}</h3>
        <button
          onClick={() => setStatusOpen(true)}
          className="pc-press flex w-full items-center gap-3 rounded-2xl pc-glass p-4 text-start"
        >
          <span className={cx(
            "flex h-4 w-4 items-center justify-center rounded-full",
            profile.status === "available" && "bg-success",
            profile.status === "away" && "bg-yellow-500",
            profile.status === "busy" && "bg-red-500",
            profile.status === "offline" && "bg-gray-500",
          )} />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-foreground capitalize">{profile.status}</p>
            {profile.statusText && <p className="text-xs text-muted-foreground truncate">{profile.statusText}</p>}
          </div>
          <IconChevron className="h-5 w-5 text-muted-foreground rtl:rotate-180" />
        </button>
      </div>

      {/* settings */}
      <div className="mt-4 px-4">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t.settings}</h3>
        <button
          onClick={() => setLangOpen(true)}
          className="pc-press flex w-full items-center gap-3 rounded-2xl pc-glass p-4 text-start"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-gold/15 text-gold">
            <IconGlobe className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-foreground">{t.language}</p>
            <p className="text-xs text-muted-foreground">
              {currentLang?.label} · {currentLang?.english}
            </p>
          </div>
          <IconChevron className="h-5 w-5 text-muted-foreground rtl:rotate-180" />
        </button>
        <button
          type="button"
          onClick={onOpenCallSecurity}
          className="pc-press mt-2 flex w-full items-center gap-3 rounded-2xl pc-glass p-4 text-start"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-turquoise/15 text-turquoise">
            <IconShield className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1 font-semibold text-foreground">{callSecurityTitle(profile.language)}</span>
          <IconChevron className="h-5 w-5 text-muted-foreground rtl:rotate-180" />
        </button>
      </div>

      {sessionToken && !PI_NETWORK_CONFIG.PRODUCTION_REVIEW && (
        <div className="mt-4 px-4">
          <AccountSubscriptionStatus sessionToken={sessionToken} language={profile.language} />
        </div>
      )}

      {/* about */}
      <div className="mt-4 px-4">
        <div className="rounded-2xl pc-glass p-5">
          <div className="flex items-center gap-2">
            <IconSparkle className="h-5 w-5 text-primary" />
            <h3 className="font-bold">{t.aboutTitle}</h3>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground text-pretty">{t.aboutBody}</p>
          <div className="mt-3 flex items-center gap-2 text-xs text-turquoise">
            <IconShield className="h-4 w-4" />
            <span>{t.encrypted}</span>
          </div>
        </div>
      </div>

      {/* logout */}
      <div className="mt-4 px-4 pb-4">
        <div className="mb-4 flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm">
          <Link href="/privacy" className="text-accent underline underline-offset-4">{t.privacyPolicy}</Link>
          <Link href="/terms" className="text-accent underline underline-offset-4">{t.termsOfUse}</Link>
        </div>
        {sessionToken && PI_NETWORK_CONFIG.PRODUCTION_REVIEW &&
          <AccountDeletionSettings sessionToken={sessionToken} language={profile.language} />}
        <Button variant="outline" className="w-full py-3 text-destructive border-destructive/50 hover:bg-destructive/10" onClick={logout}>
          <IconLogout className="h-4 w-4" />
          {t.logout || "Logout"}
        </Button>
      </div>

      <EditProfileSheet open={editOpen} onClose={() => setEditOpen(false)} />

      {/* status sheet */}
      <StatusSheet open={statusOpen} onClose={() => setStatusOpen(false)} />

      {/* language sheet */}
      <Sheet open={langOpen} onClose={() => setLangOpen(false)} title={t.language}>
        <ul className="grid grid-cols-1 gap-1 pb-2">
          {LANGUAGES.map((l) => (
            <li key={l.id}>
              <button
                onClick={() => {
                  setLanguage(l.id as LangId);
                  setLangOpen(false);
                }}
                className={cx(
                  "pc-press flex w-full items-center gap-3 rounded-xl px-4 py-3 text-start",
                  profile.language === l.id ? "bg-primary/15" : "hover:bg-card/50",
                )}
              >
                <span className="flex-1">
                  <span className="font-semibold text-foreground">{l.label}</span>
                  <span className="ms-2 text-xs text-muted-foreground">{l.english}</span>
                </span>
                {profile.language === l.id && <IconCheck className="h-5 w-5 text-primary" />}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </div>
  );
}

function StatusSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, profile, updateProfile, pushToast } = useConnect();
  const [status, setStatus] = useState<UserStatus>(profile.status);
  const [statusText, setStatusText] = useState(profile.statusText || "");

  const statuses: UserStatus[] = ["available", "away", "busy", "offline"];
  const statusLabels: Record<UserStatus, string> = {
    available: t.available || "Available",
    away: t.away || "Away",
    busy: t.busy || "Busy",
    offline: t.offline || "Offline",
  };

  const save = () => {
    updateProfile({ status, statusText });
    pushToast(t.save, "success");
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title={t.status || "Status"}>
      <div className="flex flex-col pb-2">
        <div className="mb-4">
          <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{t.status || "Status"}</label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {statuses.map((s) => (
              <button
                key={s}
                onClick={() => setStatus(s)}
                className={cx(
                  "pc-press flex items-center gap-2 rounded-xl px-3 py-2.5",
                  status === s ? "bg-primary/15 border border-primary" : "bg-card/50 border border-card",
                )}
              >
                <span className={cx(
                  "h-3 w-3 rounded-full",
                  s === "available" && "bg-success",
                  s === "away" && "bg-yellow-500",
                  s === "busy" && "bg-red-500",
                  s === "offline" && "bg-gray-500",
                )} />
                <span className="text-sm font-semibold capitalize">{statusLabels[s]}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{t.statusMessage || "Status Message"}</label>
          <TextInput
            className="mt-2"
            value={statusText}
            maxLength={100}
            placeholder={t.statusMessagePh || "e.g., In a meeting..."}
            onChange={(e) => setStatusText(e.target.value)}
          />
        </div>

        <Button variant="primary" className="mt-5 w-full py-3.5" onClick={save}>
          {t.save}
        </Button>
      </div>
    </Sheet>
  );
}

function EditProfileSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, profile, updateProfile, pushToast } = useConnect();
  const [name, setName] = useState(profile.displayName);
  const [avatar, setAvatar] = useState<string | null>(profile.avatar);
  const fileRef = useRef<HTMLInputElement>(null);
  const seeded = useRef(false);

  if (open && !seeded.current) {
    seeded.current = true;
    setName(profile.displayName);
    setAvatar(profile.avatar);
  }
  if (!open && seeded.current) seeded.current = false;

  const onPick = async (file?: File) => {
    if (!file) return;
    try {
      setAvatar(await fileToAvatar(file));
    } catch {
      pushToast("Could not load image", "error");
    }
  };

  const save = () => {
    if (!name.trim()) {
      pushToast(t.enterName, "error");
      return;
    }
    updateProfile({ displayName: name, avatar });
    pushToast(t.save, "success");
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title={t.editProfile}>
      <div className="flex flex-col items-center pb-2">
        <button onClick={() => fileRef.current?.click()} className="pc-press relative" aria-label={t.changePhoto}>
          <Avatar name={name || "?"} color={280} src={avatar} size={92} />
          <span className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full bg-turquoise text-turquoise-foreground border-2 border-background">
            <IconCamera className="h-4 w-4" />
          </span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => onPick(e.target.files?.[0])} />

        <div className="mt-6 w-full">
          <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{t.displayName}</label>
          <TextInput
            className="mt-2"
            value={name}
            maxLength={40}
            placeholder={t.displayNamePh}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <Button variant="primary" className="mt-5 w-full py-3.5" onClick={save}>
          {t.save}
        </Button>
      </div>
    </Sheet>
  );
}
