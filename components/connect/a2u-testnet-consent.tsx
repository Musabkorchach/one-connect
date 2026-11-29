"use client";

import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api-client";
import type { LangId } from "@/lib/connect/data";
import { consentAppId, consentEndpoint, consentTestnetOrigin } from "@/lib/pi-testnet-a2u-consent.mjs";
import { PI_NETWORK_CONFIG } from "@/lib/system-config";
import { Button } from "./ui";

const copy = {
  en: ["Test-Pi payout test", "I agree to participate in a test that may send Test-Pi to my wallet.", "Agree to participate", "Participation confirmed", "Could not save consent. Sign in again or retry."],
  fr: ["Test de versement Test-Pi", "J’accepte de participer à un test qui peut envoyer des Test-Pi à mon portefeuille.", "Accepter de participer", "Participation confirmée", "Impossible d’enregistrer votre accord. Reconnectez-vous ou réessayez."],
  ar: ["اختبار استقبال Test-Pi", "أوافق على المشاركة في اختبار قد يرسل Test-Pi إلى محفظتي.", "أوافق على المشاركة", "سُجّلت الموافقة", "تعذّر حفظ الموافقة. سجّل الدخول مجددًا أو أعد المحاولة."],
} as const;

export function A2uTestnetConsent({ sessionToken, language }: { sessionToken: string; language: LangId }) {
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<"ready" | "saving" | "accepted" | "error">("ready");

  useEffect(() => {
    const configured = process.env.NEXT_PUBLIC_ONECONNECT_A2U_CONSENT_API_ORIGIN;
    setEnabled(Boolean(
      process.env.NEXT_PUBLIC_ONECONNECT_A2U_CONSENT_APP_ID === consentAppId &&
      window.location.origin === consentTestnetOrigin &&
      !PI_NETWORK_CONFIG.PRODUCTION_REVIEW &&
      configured?.startsWith("https://") && configured === API_URL &&
      configured !== "https://one-connect.onrender.com" &&
      configured !== "https://oneconnect-production-api.onrender.com",
    ));
  }, []);

  if (!enabled) return null;
  const [title, description, accept, accepted, error] = copy[language === "ar" || language === "fr" ? language : "en"];

  async function submit() {
    setState("saving");
    try {
      const response = await fetch(API_URL + consentEndpoint, {
        method: "POST",
        headers: { Authorization: "Bearer " + sessionToken, "Content-Type": "application/json" },
        body: JSON.stringify({ accept: true }),
        redirect: "error",
      });
      if (!response.ok || (await response.json()).consented !== true) throw new Error();
      setState("accepted");
    } catch {
      setState("error");
    }
  }

  return (
    <section className="mt-4 px-4" aria-labelledby="a2u-consent-title">
      <div className="space-y-3 rounded-2xl pc-glass p-4">
        <h2 id="a2u-consent-title" className="font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
        {state === "accepted" ? <p role="status">{accepted}</p> : (
          <Button type="button" variant="outline" disabled={state === "saving"} onClick={() => void submit()}>{accept}</Button>
        )}
        {state === "error" && <p role="status" className="text-sm text-destructive">{error}</p>}
      </div>
    </section>
  );
}
