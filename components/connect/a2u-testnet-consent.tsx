"use client";

import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api-client";
import type { LangId } from "@/lib/connect/data";
import { consentAppId, consentEndpoint, consentTestnetOrigin, registrationEndpoint } from "@/lib/pi-testnet-a2u-consent.mjs";
import { Button } from "./ui";

const copy = {
  en: ["Test-Pi payout test", "I agree to participate in a test that may send Test-Pi to my wallet.", "Agree to participate", "Participation confirmed", "Could not save consent. Sign in again or retry."],
  fr: ["Test de versement Test-Pi", "J’accepte de participer à un test qui peut envoyer des Test-Pi à mon portefeuille.", "Accepter de participer", "Participation confirmée", "Impossible d’enregistrer votre accord. Reconnectez-vous ou réessayez."],
  ar: ["اختبار استقبال Test-Pi", "أوافق على المشاركة في اختبار قد يرسل Test-Pi إلى محفظتي.", "أوافق على المشاركة", "سُجّلت الموافقة", "تعذّر حفظ الموافقة. سجّل الدخول مجددًا أو أعد المحاولة."],
} as const;

const registrationCopy = {
  ar: {
    action: "إكمال التسجيل", checking: "جارٍ التحقق من التسجيل", registered: "تم التسجيل",
    consent_missing: "لم يجد الخادم موافقة محفوظة لهذا الحساب في الحملة",
    identity_mismatch: "حساب Pi الذي فوّض قراءة المحفظة لا يطابق جلسة التسجيل",
    wallet_authorization_missing: "لم يُرجع Pi رمز تفويض المحفظة",
    payments_scope_missing: "لم يمنح Pi صلاحية المدفوعات",
    wallet_scope_missing: "لم يمنح Pi صلاحية قراءة عنوان المحفظة",
    scopes_unverified: "تعذّر التحقق من الصلاحيات الممنوحة",
    missing_scope: "رفض Pi التفويض بسبب صلاحية ناقصة",
    wallet_unverified: "لم يُرجع Pi عنوان محفظة موثّقًا لهذه الجلسة",
    permissions_saved: "حُفظت صلاحيات المدفوعات وقراءة عنوان المحفظة. التحقق من وجهة الدفع مؤجّل.",
    wallet_not_on_testnet: "لم يُعثر على المحفظة على Testnet",
    wallet_in_use: "هذه المحفظة مرتبطة بتسجيل آخر في الحملة",
    unavailable: "تعذّر التحقق من التسجيل الآن",
  },
  en: {
    action: "Complete registration", checking: "Checking registration", registered: "Registered",
    consent_missing: "No saved campaign consent was found for this account",
    identity_mismatch: "The Pi wallet authorization does not match the registration session",
    wallet_authorization_missing: "Pi returned no wallet authorization token",
    payments_scope_missing: "Pi did not grant payments permission",
    wallet_scope_missing: "Pi did not grant wallet address permission",
    scopes_unverified: "Granted Pi permissions could not be verified",
    missing_scope: "Pi rejected authorization because a permission is missing",
    wallet_unverified: "Pi returned no verified wallet address for this session",
    permissions_saved: "Payment and wallet permissions were saved. Payout destination verification is deferred.",
    wallet_not_on_testnet: "The wallet was not found on Testnet",
    wallet_in_use: "This wallet is linked to another registration in this campaign",
    unavailable: "Registration could not be verified right now",
  },
  fr: {
    action: "Terminer l’inscription", checking: "Vérification de l’inscription", registered: "Inscription terminée",
    consent_missing: "Aucun consentement enregistré pour ce compte dans cette campagne",
    identity_mismatch: "Le compte Pi autorisé ne correspond pas à la session d’inscription",
    wallet_authorization_missing: "Pi n’a renvoyé aucun jeton d’autorisation du portefeuille",
    payments_scope_missing: "Pi n’a pas accordé l’autorisation de paiement",
    wallet_scope_missing: "Pi n’a pas autorisé la lecture de l’adresse du portefeuille",
    scopes_unverified: "Les autorisations Pi accordées n’ont pas pu être vérifiées",
    missing_scope: "Pi a refusé l’autorisation car une permission est manquante",
    wallet_unverified: "Pi n’a pas renvoyé d’adresse de portefeuille vérifiée",
    permissions_saved: "Les autorisations ont été enregistrées. La vérification de la destination est différée.",
    wallet_not_on_testnet: "Le portefeuille est introuvable sur Testnet",
    wallet_in_use: "Ce portefeuille est déjà associé à une autre inscription",
    unavailable: "Impossible de vérifier l’inscription pour le moment",
  },
} as const;

const diagnosticCopy = {
  ar: {
    NOT_REGISTERED: "لا توجد موافقة مشاركة محفوظة.",
    CONSENT_SAVED: "موافقة المشاركة محفوظة.",
    PAYMENTS_NOT_VERIFIED: "منح صلاحية المدفوعات غير مؤكّد.",
    PAYMENTS_GRANTED: "حُفظ منح صلاحية المدفوعات.",
    WALLET_ADDRESS_UNAVAILABLE: "لا يوجد عنوان محفظة موثّق محفوظ. التحقق من الوجهة مؤجّل.",
    WALLET_ADDRESS_VERIFIED: "عنوان المحفظة موثّق ومحفوظ.",
    REGISTRATION_COMPLETE: "اكتمل التسجيل. تُفحص جاهزية التحويل بصورة مستقلة.",
    VERIFICATION_ERROR: "تعذّرت قراءة حالة التسجيل المحفوظة.",
    walletGrant: "حُفظ منح صلاحية قراءة عنوان المحفظة.",
    walletGrantUnknown: "منح صلاحية قراءة عنوان المحفظة غير مؤكّد.",
    pending: "أبلغ Pi عن دفعة غير مكتملة.",
    handoff: "إنشاء رمز تسليم للمشغّل",
  },
  en: {
    NOT_REGISTERED: "No participation consent is saved.",
    CONSENT_SAVED: "Participation consent is saved.",
    PAYMENTS_NOT_VERIFIED: "Payments permission has not been verified.",
    PAYMENTS_GRANTED: "Granted payments permission is saved.",
    WALLET_ADDRESS_UNAVAILABLE: "No verified wallet address is saved. Destination verification is deferred.",
    WALLET_ADDRESS_VERIFIED: "A verified wallet address is saved.",
    REGISTRATION_COMPLETE: "Registration is complete. Payout readiness is checked separately.",
    VERIFICATION_ERROR: "The saved registration status could not be read.",
    walletGrant: "Granted wallet address permission is saved.",
    walletGrantUnknown: "Wallet address permission has not been verified.",
    pending: "Pi reported an incomplete payment.",
    handoff: "Create operator handoff code",
  },
  fr: {
    NOT_REGISTERED: "Aucun consentement de participation n’est enregistré.",
    CONSENT_SAVED: "Le consentement de participation est enregistré.",
    PAYMENTS_NOT_VERIFIED: "L’autorisation de paiement n’a pas été vérifiée.",
    PAYMENTS_GRANTED: "L’autorisation de paiement accordée est enregistrée.",
    WALLET_ADDRESS_UNAVAILABLE: "Aucune adresse vérifiée n’est enregistrée. La vérification de la destination est différée.",
    WALLET_ADDRESS_VERIFIED: "Une adresse de portefeuille vérifiée est enregistrée.",
    REGISTRATION_COMPLETE: "L’inscription est terminée. L’éligibilité au versement est vérifiée séparément.",
    VERIFICATION_ERROR: "Impossible de lire l’état d’inscription enregistré.",
    walletGrant: "L’autorisation accordée de lire l’adresse est enregistrée.",
    walletGrantUnknown: "L’autorisation de lire l’adresse n’a pas été vérifiée.",
    pending: "Pi a signalé un paiement incomplet.",
    handoff: "Créer un code de transfert pour l’opérateur",
  },
} as const;

type RegistrationDiagnostics = {
  consent: "CONSENT_SAVED" | "NOT_REGISTERED";
  payments: "PAYMENTS_GRANTED" | "PAYMENTS_NOT_VERIFIED";
  walletAddressPermission: "GRANTED" | "NOT_VERIFIED";
  wallet: "WALLET_ADDRESS_VERIFIED" | "WALLET_ADDRESS_UNAVAILABLE";
  registration: "REGISTRATION_COMPLETE" | "REGISTRATION_INCOMPLETE" | "NOT_REGISTERED";
  handoffAvailable: boolean;
};
type RegistrationState = keyof typeof registrationCopy.en | "wallet_required";
type SdkWalletPresence = "present" | "missing";

async function registrationSession(apiOrigin: string, signal?: AbortSignal, verifiedAccessToken?: string) {
  const accessToken = verifiedAccessToken ?? (await Pi.authenticate([], () => {})).accessToken;
  if (!accessToken) throw new Error();
  const response = await fetch(apiOrigin + "/api/auth/verify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessToken }), redirect: "error", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error();
  const { sessionToken } = await response.json();
  if (typeof sessionToken !== "string" || !sessionToken) throw new Error();
  return sessionToken;
}

async function readRegistrationDiagnostics(apiOrigin: string, signal?: AbortSignal, accessToken?: string):
  Promise<RegistrationDiagnostics> {
  const session = await registrationSession(apiOrigin, signal, accessToken);
  const response = await fetch(apiOrigin + registrationEndpoint + "/diagnostics", {
    headers: { Authorization: "Bearer " + session }, redirect: "error", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error();
  const result = await response.json();
  if (!["CONSENT_SAVED", "NOT_REGISTERED"].includes(result?.consent) ||
      !["PAYMENTS_GRANTED", "PAYMENTS_NOT_VERIFIED"].includes(result?.payments) ||
      !["GRANTED", "NOT_VERIFIED"].includes(result?.walletAddressPermission) ||
      !["WALLET_ADDRESS_VERIFIED", "WALLET_ADDRESS_UNAVAILABLE"].includes(result?.wallet) ||
      !["REGISTRATION_COMPLETE", "REGISTRATION_INCOMPLETE", "NOT_REGISTERED"].includes(result?.registration) ||
      typeof result?.handoffAvailable !== "boolean") throw new Error();
  return result;
}

async function completeRegistration(apiOrigin: string, sessionToken: string,
  authorization: { accessToken: string; sdkWalletPresence: SdkWalletPresence }): Promise<RegistrationState> {
  const response = await fetch(apiOrigin + registrationEndpoint + "/complete", {
    method: "POST", headers: { Authorization: "Bearer " + sessionToken, "Content-Type": "application/json" },
    body: JSON.stringify(authorization), redirect: "error", cache: "no-store",
  });
  const result = await response.json().catch(() => null);
  const state: unknown = result?.state;
  if (state === "wallet_required" || state === "registered" || state === "consent_missing" ||
      state === "identity_mismatch" || state === "wallet_unverified" || state === "wallet_not_on_testnet" ||
      state === "wallet_in_use" || state === "payments_scope_missing" || state === "wallet_scope_missing" ||
      state === "scopes_unverified" || state === "missing_scope" || state === "permissions_saved") {
    return state;
  }
  return "unavailable";
}

function A2uRegistration({ apiOrigin, language }: { apiOrigin: string; language: LangId }) {
  const locale = language === "ar" || language === "fr" ? language : "en";
  const labels = registrationCopy[locale];
  const diagnosticsLabels = diagnosticCopy[locale];
  const [diagnostics, setDiagnostics] = useState<RegistrationDiagnostics | "VERIFICATION_ERROR">();
  const [state, setState] = useState<RegistrationState>("checking");
  const [busy, setBusy] = useState(false);
  const [handoffCode, setHandoffCode] = useState<string>();
  const [incompletePaymentFound, setIncompletePaymentFound] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const result = await readRegistrationDiagnostics(apiOrigin, signal);
        if (!signal.aborted) {
          setDiagnostics(result);
          setState("wallet_required");
        }
      } catch {
        if (!signal.aborted) {
          setDiagnostics("VERIFICATION_ERROR");
          setState("wallet_required");
        }
      }
    })();
    return () => controller.abort();
  }, [apiOrigin]);

  async function complete() {
    setBusy(true);
    setIncompletePaymentFound(false);
    const onIncompletePaymentFound = () => setIncompletePaymentFound(true);
    try {
      const { accessToken, user } = await Pi.authenticate(
        ["username", "payments", "wallet_address"], onIncompletePaymentFound,
      );
      if (!accessToken) return setState("wallet_authorization_missing");
      const sdkWalletPresence: SdkWalletPresence =
        user && "wallet_address" in user && typeof user.wallet_address === "string" && user.wallet_address.length > 0
          ? "present" : "missing";
      const completionSession = await registrationSession(apiOrigin);
      try {
        setState(await completeRegistration(apiOrigin, completionSession, { accessToken, sdkWalletPresence }));
      } finally {
        try { setDiagnostics(await readRegistrationDiagnostics(apiOrigin, undefined, accessToken)); }
        catch { setDiagnostics("VERIFICATION_ERROR"); }
      }
    } catch {
      setState("unavailable");
    } finally {
      setBusy(false);
    }
  }

  async function createHandoff() {
    setBusy(true);
    setHandoffCode(undefined);
    try {
      const session = await registrationSession(apiOrigin);
      const response = await fetch(apiOrigin + registrationEndpoint + "/handoff", {
        method: "POST", headers: { Authorization: "Bearer " + session },
        redirect: "error", cache: "no-store",
      });
      if (response.status === 403) {
        setDiagnostics(undefined);
        return setState("consent_missing");
      }
      if (!response.ok) throw new Error();
      const { code } = await response.json();
      if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error();
      setHandoffCode(code);
    } catch {
      setState("unavailable");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-4 px-4" aria-label={labels.action}>
      {state !== "wallet_required" && state !== "registered" && state !== "permissions_saved" &&
        <p role="status">{labels[state]}</p>}
      {diagnostics === "VERIFICATION_ERROR" && <p role="status">{diagnosticsLabels.VERIFICATION_ERROR}</p>}
      {diagnostics && diagnostics !== "VERIFICATION_ERROR" && (
        <ul aria-live="polite">
          <li>{diagnosticsLabels[diagnostics.consent]}</li>
          <li>{diagnosticsLabels[diagnostics.payments]}</li>
          <li>{diagnostics.walletAddressPermission === "GRANTED" ? diagnosticsLabels.walletGrant : diagnosticsLabels.walletGrantUnknown}</li>
          <li>{diagnosticsLabels[diagnostics.wallet]}</li>
          {diagnostics.registration === "REGISTRATION_COMPLETE" && <li>{diagnosticsLabels.REGISTRATION_COMPLETE}</li>}
        </ul>
      )}
      {incompletePaymentFound && <p role="status">{diagnosticsLabels.pending}</p>}
      {diagnostics && diagnostics !== "VERIFICATION_ERROR" && diagnostics.consent === "CONSENT_SAVED" &&
        diagnostics.registration !== "REGISTRATION_COMPLETE" && (
        <Button type="button" variant="outline" disabled={busy} onClick={() => void complete()}>
          {labels.action}
        </Button>
      )}
      {diagnostics && diagnostics !== "VERIFICATION_ERROR" && diagnostics.handoffAvailable && (
        <Button type="button" variant="outline" disabled={busy} onClick={() => void createHandoff()}>
          {diagnosticsLabels.handoff}
        </Button>
      )}
      {handoffCode && <p role="status" dir="ltr" className="break-all font-mono">{handoffCode}</p>}
    </section>
  );
}

export function A2uTestnetConsent({ language }: { language: LangId }) {
  const [apiOrigin, setApiOrigin] = useState<string>();
  const [state, setState] = useState<"ready" | "saving" | "accepted" | "error">("ready");

  useEffect(() => {
    const configured = process.env.NEXT_PUBLIC_ONECONNECT_A2U_CONSENT_API_ORIGIN;
    if (process.env.NEXT_PUBLIC_ONECONNECT_A2U_CONSENT_APP_ID !== consentAppId ||
        window.location.origin !== consentTestnetOrigin || !configured) return;
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" && configured === url.origin &&
          url.origin !== window.location.origin &&
          url.origin !== new URL(API_URL, window.location.origin).origin &&
          url.hostname !== "one-connect.onrender.com" &&
          url.hostname !== "oneconnect-production-api.onrender.com") {
        setApiOrigin(url.origin);
      }
    } catch {
      // An invalid build setting leaves consent disabled.
    }
  }, []);

  if (!apiOrigin) return null;
  if (process.env.NEXT_PUBLIC_ONECONNECT_A2U_REGISTRATION_COMPLETION === "1") {
    return <A2uRegistration apiOrigin={apiOrigin} language={language} />;
  }
  const [title, description, accept, accepted, error] = copy[language === "ar" || language === "fr" ? language : "en"];

  async function submit() {
    if (!apiOrigin || state === "saving") return;
    setState("saving");
    try {
      const { accessToken } = await Pi.authenticate(["username"], () => {});
      if (!accessToken) throw new Error("Pi authentication failed");
      const verification = await fetch(apiOrigin + "/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken }),
        redirect: "error",
      });
      if (!verification.ok) throw new Error("Pi verification failed");
      const { sessionToken } = await verification.json();
      if (typeof sessionToken !== "string" || !sessionToken) throw new Error("Missing consent session");

      const response = await fetch(apiOrigin + consentEndpoint, {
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
