"use client";

import { useRef, useState } from "react";
import { consentVersion, statements } from "@/lib/pi-testnet-a2u-invitation.mjs";
import { registrationEndpoint } from "@/lib/pi-testnet-a2u-consent.mjs";
import { Button } from "./ui";

const copy = {
  ar: ["لديّ دعوة جديدة", "رمز الدعوة", "أوافق وأرسل مشاركتي", "بانتظار الاعتماد. قارن هذا الرقم مع المسؤول فقط قبل", "تعذّر التحقق. تأكد من الحساب والرمز وحاول مجددًا.", "بعد الاعتماد أعد فتح الملف الشخصي وأكمل التسجيل."],
  en: ["I have a new invitation", "Invitation code", "I agree and submit", "Awaiting approval. Compare this number only with the administrator before", "Check your account and code, then retry.", "After approval reopen Profile and complete registration."],
  fr: ["J’ai une nouvelle invitation", "Code d’invitation", "J’accepte et je confirme", "En attente. Comparez ce numéro uniquement avec l’administrateur avant le", "Vérifiez votre compte et le code, puis réessayez.", "Après approbation, rouvrez le profil et terminez l’inscription."],
};

export function ReplacementConsent({origin, locale}: {origin:string; locale:keyof typeof copy}) {
  const labels = copy[locale];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState<{match:string; until:number}>();
  const input = useRef<HTMLInputElement>(null);
  const accept = useRef<HTMLInputElement>(null);
  const lock = useRef(false);

  async function submit() {
    if (lock.current || !accept.current?.checked || !input.current?.value) return;
    lock.current = true;
    const code = input.current.value;
    input.current.value = "";
    accept.current.checked = false;
    setBusy(true);
    setError(false);
    try {
      const { accessToken, user } = await Pi.authenticate([], () => {});
      if (!user?.uid || !accessToken) throw Error();
      const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(accessToken+":"+user.uid));
      const accountProof = Array.from(new Uint8Array(digest), b=>b.toString(16).padStart(2,"0")).join("");
      const response = await fetch(origin+registrationEndpoint+"/replacement", {
        method:"POST", cache:"no-store", credentials:"omit", redirect:"error",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({accessToken,accountProof,code,accept:true,language:locale,version:consentVersion}),
      });
      if (!response.ok) throw Error();
      const { match, until } = await response.json();
      if (typeof match !== "string" || !/^\d{6}$/.test(match) || !Number.isSafeInteger(until) || until<=Date.now()) throw Error();
      setPending({match,until});
    } catch { setError(true); }
    finally { lock.current=false; setBusy(false); }
  }

  return <details className="mx-4 mt-4 rounded-xl border p-4 text-sm">
    <summary>{labels[0]}</summary>
    {pending ? <div role="status">
      <strong dir="ltr">{pending.match}</strong>
      <p>{labels[3]} {new Date(pending.until).toLocaleString(locale)}</p><p>{labels[5]}</p>
    </div> : <div className="mt-3 space-y-3">
      <input ref={input} type="password" autoComplete="off" maxLength={30} dir="ltr"
        className="w-full rounded border p-2" aria-label={labels[1]} placeholder={labels[1]} />
      <label key={locale} className="block"><input ref={accept} type="checkbox" autoComplete="off" /> {statements[locale]}</label>
      <Button type="button" disabled={busy} onClick={()=>void submit()}>{labels[2]}</Button>
      {error && <p role="alert">{labels[4]}</p>}
    </div>}
  </details>;
}
