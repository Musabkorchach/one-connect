"use client";

import { freshRegistration, onceAtATime } from "@/lib/pi-registration.mjs";
import { useEffect, useRef, useState } from "react";
import { API_URL } from "@/lib/api-client";
import type { LangId } from "@/lib/connect/data";
import { consentAppId, consentEndpoint, consentTestnetOrigin, registrationEndpoint } from "@/lib/pi-testnet-a2u-consent.mjs";
import { ReplacementConsent } from "./a2u-replacement-consent";
import { Button } from "./ui";

const copy = {
  en: ["Test-Pi payout test", "I agree to participate in a test that may send Test-Pi to my wallet.", "Agree to participate", "Participation confirmed", "Could not save consent. Sign in again or retry."],
  fr: ["Test de versement Test-Pi", "J’accepte de participer à un test qui peut envoyer des Test-Pi à mon portefeuille.", "Accepter de participer", "Participation confirmée", "Impossible d’enregistrer votre accord. Reconnectez-vous ou réessayez."],
  ar: ["اختبار استقبال Test-Pi", "أوافق على المشاركة في اختبار قد يرسل Test-Pi إلى محفظتي.", "أوافق على المشاركة", "سُجّلت الموافقة", "تعذّر حفظ الموافقة. سجّل الدخول مجددًا أو أعد المحاولة."],
} as const;

const registrationCopy = {
  ar: {
    WALLET_NETWORK_UNVERIFIED: "لم يتم إثبات ارتباط المحفظة بحسابك على شبكة الاختبار.",
    username_scope_missing: "لم يمنح Pi إذن اسم المستخدم.", retry: "إعادة المحاولة",
    action: "إكمال التسجيل", checking: "جارٍ التحقق من التسجيل", registered: "تم التسجيل",
    consent_missing: "لم يجد الخادم موافقة محفوظة لهذا الحساب في الحملة",
    identity_mismatch: "حساب Pi الذي فوّض قراءة المحفظة لا يطابق جلسة التسجيل",
    wallet_authorization_missing: "لم يُرجع Pi رمز تفويض المحفظة",
    payments_scope_missing: "لم يمنح Pi صلاحية المدفوعات",
    wallet_scope_missing: "لم يمنح Pi صلاحية قراءة عنوان المحفظة",
    scopes_unverified: "تعذّر التحقق من الصلاحيات الممنوحة",
    missing_scope: "رفض Pi التفويض بسبب صلاحية ناقصة",
    wallet_unverified: "لم يُرجع Pi عنوان محفظة موثّقًا لهذه الجلسة",
    RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED: "تم تأكيد هويتك وموافقتك على المشاركة بنجاح. سيتم التحقق من وجهة الاستلام والأهلية قبل تنفيذ أي تحويل.",
    permissions_saved: "حُفظت صلاحيات المدفوعات وقراءة عنوان المحفظة. التحقق من وجهة الدفع مؤجّل.",
    wallet_not_on_testnet: "لم يُعثر على المحفظة على Testnet",
    wallet_in_use: "هذه المحفظة مرتبطة بتسجيل آخر في الحملة",
    unavailable: "تعذّر التحقق من التسجيل الآن",
  },
  en: {
    WALLET_NETWORK_UNVERIFIED: "Wallet ownership on Testnet remains unverified.",
    username_scope_missing: "Pi did not grant username permission.", retry: "Try again",
    action: "Complete registration", checking: "Checking registration", registered: "Registered",
    consent_missing: "No saved campaign consent was found for this account",
    identity_mismatch: "The Pi wallet authorization does not match the registration session",
    wallet_authorization_missing: "Pi returned no wallet authorization token",
    payments_scope_missing: "Pi did not grant payments permission",
    wallet_scope_missing: "Pi did not grant wallet address permission",
    scopes_unverified: "Granted Pi permissions could not be verified",
    missing_scope: "Pi rejected authorization because a permission is missing",
    wallet_unverified: "Pi returned no verified wallet address for this session",
    RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED: "Your identity and consent to participate have been confirmed. The receiving destination and eligibility will be checked before any transfer.",
    permissions_saved: "Payment and wallet permissions were saved. Payout destination verification is deferred.",
    wallet_not_on_testnet: "The wallet was not found on Testnet",
    wallet_in_use: "This wallet is linked to another registration in this campaign",
    unavailable: "Registration could not be verified right now",
  },
  fr: {
    WALLET_NETWORK_UNVERIFIED: "Le lien entre ce compte et le portefeuille Testnet reste à vérifier.",
    username_scope_missing: "Pi n’a pas accordé l’autorisation du nom d’utilisateur.", retry: "Réessayer",
    action: "Terminer l’inscription", checking: "Vérification de l’inscription", registered: "Inscription terminée",
    consent_missing: "Aucun consentement enregistré pour ce compte dans cette campagne",
    identity_mismatch: "Le compte Pi autorisé ne correspond pas à la session d’inscription",
    wallet_authorization_missing: "Pi n’a renvoyé aucun jeton d’autorisation du portefeuille",
    payments_scope_missing: "Pi n’a pas accordé l’autorisation de paiement",
    wallet_scope_missing: "Pi n’a pas autorisé la lecture de l’adresse du portefeuille",
    scopes_unverified: "Les autorisations Pi accordées n’ont pas pu être vérifiées",
    missing_scope: "Pi a refusé l’autorisation car une permission est manquante",
    wallet_unverified: "Pi n’a pas renvoyé d’adresse de portefeuille vérifiée",
    RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED: "Votre identité et votre consentement à participer sont confirmés. La destination et votre éligibilité seront vérifiées avant tout transfert.",
    permissions_saved: "Les autorisations ont été enregistrées. La vérification de la destination est différée.",
    wallet_not_on_testnet: "Le portefeuille est introuvable sur Testnet",
    wallet_in_use: "Ce portefeuille est déjà associé à une autre inscription",
    unavailable: "Impossible de vérifier l’inscription pour le moment",
  },
} as const;

const diagnosticCopy = {
  ar: {
    WALLET_VERIFICATION_PENDING: "ظهر عنوان محفظة ولم يُثبت ارتباطه بالحساب بعد.",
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
    WALLET_VERIFICATION_PENDING: "A wallet was reported. Its link to this account is still unverified.",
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
    WALLET_VERIFICATION_PENDING: "Un portefeuille a été signalé. Son lien avec ce compte reste à vérifier.",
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
  identityVerified?: boolean;
  consent: "CONSENT_SAVED" | "NOT_REGISTERED";
  payments: "PAYMENTS_GRANTED" | "PAYMENTS_NOT_VERIFIED";
  walletAddressPermission: "GRANTED" | "NOT_VERIFIED";
  wallet: "WALLET_VERIFICATION_PENDING" | "WALLET_ADDRESS_VERIFIED" | "WALLET_ADDRESS_UNAVAILABLE";
  registration: "REGISTRATION_COMPLETE" | "REGISTRATION_INCOMPLETE" | "NOT_REGISTERED";
  handoffAvailable: boolean;
};
type RegistrationState = keyof typeof registrationCopy.en | "wallet_required";
type SdkWalletPresence = "present" | "missing" | "null" | "empty" | "invalid";

async function registrationSession(apiOrigin: string, signal: AbortSignal | undefined, accessToken: string, compareWallet = false, expectedUid?: string, receipt?: string) {
  if (!accessToken) throw new Error();
  const accountProof = expectedUid ? Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(accessToken + ":" + expectedUid)
  )), byte => byte.toString(16).padStart(2, "0")).join("") : undefined;
  const response = await fetch(apiOrigin + "/api/auth/verify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessToken, compareWallet, accountProof, receipt }), redirect: "error", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error();
  const { sessionToken, walletDigest, ownerReadOnly } = await response.json();
  if (typeof sessionToken !== "string" || !sessionToken) throw new Error();
  return { sessionToken, walletDigest, ownerReadOnly: ownerReadOnly === true };
}

async function readRegistrationDiagnostics(apiOrigin: string, signal: AbortSignal | undefined, accessToken: string, existingSession?: string):
  Promise<RegistrationDiagnostics> {
  const session = existingSession ?? (await registrationSession(apiOrigin, signal, accessToken)).sessionToken;
  const response = await fetch(apiOrigin + registrationEndpoint + "/diagnostics", {
    headers: { Authorization: "Bearer " + session }, redirect: "error", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error();
  const result = await response.json();
  if (!["CONSENT_SAVED", "NOT_REGISTERED"].includes(result?.consent) ||
      !["PAYMENTS_GRANTED", "PAYMENTS_NOT_VERIFIED"].includes(result?.payments) ||
      !["GRANTED", "NOT_VERIFIED"].includes(result?.walletAddressPermission) ||
      !["WALLET_VERIFICATION_PENDING", "WALLET_ADDRESS_VERIFIED", "WALLET_ADDRESS_UNAVAILABLE"].includes(result?.wallet) ||
      !["REGISTRATION_COMPLETE", "REGISTRATION_INCOMPLETE", "NOT_REGISTERED"].includes(result?.registration) ||
      typeof result?.handoffAvailable !== "boolean") throw new Error();
  if (result.registration === "REGISTRATION_COMPLETE" || result.handoffAvailable) throw new Error();
  if (result.identityVerified === true &&
      (result.consent !== "CONSENT_SAVED" || result.payments !== "PAYMENTS_GRANTED" ||
       result.walletAddressPermission !== "GRANTED")) throw new Error();
  return result;
}

async function completeRegistration(apiOrigin: string, sessionToken: string,
  authorization: { accessToken: string; sdkWalletPresence: SdkWalletPresence },
  confirm: (receipt: string) => void): Promise<RegistrationState> {
  const response = await fetch(apiOrigin + registrationEndpoint + "/identity", {
    method: "POST", headers: { Authorization: "Bearer " + sessionToken, "Content-Type": "application/json" },
    body: JSON.stringify(authorization), redirect: "error", cache: "no-store",
  });
  const result = await response.json().catch(() => null);
  const state: unknown = result?.state;
  if (state === "RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED") {
    const flags = result.flags;
    if (!response.ok || flags?.IDENTITY_REGISTRATION_VERIFIED !== true ||
        flags.CONSENT_VERIFIED !== true || flags.RECIPIENT_UID_VERIFIED !== true ||
        flags.USERNAME_PERMISSION_GRANTED !== true || flags.PAYMENTS_PERMISSION_GRANTED !== true ||
        flags.WALLET_PERMISSION_GRANTED !== true || flags.EXECUTION_AUTHORIZED !== false ||
        flags.WALLET_NETWORK_VERIFIED !== false || flags.WALLET_BINDING_VERIFIED !== false ||
        flags.PAYMENT_DESTINATION_VERIFIED !== false || typeof result.receipt !== "string" ||
        !/^[a-f0-9]{48}$/.test(result.receipt)) return "unavailable";
    confirm(result.receipt);
    return state;
  }
  if (state === "username_scope_missing" || state === "consent_missing" || state === "identity_mismatch" ||
      state === "wallet_unverified" || state === "payments_scope_missing" || state === "wallet_scope_missing" ||
      state === "scopes_unverified" || state === "missing_scope") return state;
  return "unavailable";
}

const checkLabels = {
  ar: ["تشخيص المالك للقراءة فقط", "فحص الآن", "المحاولة الحالية", "السجل السابق في Atlas", "نعم", "لا", "غير معلوم", "تعذر الفحص. أعد المحاولة.", "جارٍ الفحص"],
  en: ["Owner diagnostics · read only", "Check now", "Current attempt", "Prior Atlas record", "Yes", "No", "Unknown", "Check failed. Try again.", "Checking"],
  fr: ["Diagnostic du propriétaire en lecture seule", "Vérifier", "Tentative actuelle", "Historique Atlas", "Oui", "Non", "Inconnu", "Échec de la vérification. Réessayez.", "Vérification"],
};
const liveFields = ["FRESH_AUTH_CALLED", "USERNAME_GRANTED", "PAYMENTS_GRANTED", "WALLET_PERMISSION_GRANTED",
  "SDK_WALLET_PRESENT", "PLATFORM_ME_WALLET_PRESENT", "SDK_ME_ADDRESS_MATCH", "TESTNET_ACCOUNT_EXISTS",
  "WALLET_NETWORK_VERIFIED", "WALLET_BINDING_VERIFIED", "REGISTRATION_STATUS", "INCOMPLETE_REASON"];
const historicalFields = ["DATABASE_READBACK", "EXISTING_CONSENT_FOUND", "HISTORICAL_PAYMENTS",
  "HISTORICAL_WALLET_PERMISSION", "HISTORICAL_COMPLETION"];
const safeValues = ["missing", "empty", "null", "invalid", "present", "READ_ONLY", "SCOPES_UNREADABLE",
  "PERMISSION_MISSING", "INVALID_ADDRESS", "ADDRESS_UNAVAILABLE", "ADDRESS_CONFLICT", "WALLET_NETWORK_UNVERIFIED",
  "ACCOUNT_ABSENT", "TESTNET_UNAVAILABLE", "CHECK_FAILED"];

const checkMeanings = {
  ar: ["غير موجود", "فارغ", "قيمة خالية", "غير صالح", "موجود", "قراءة فقط", "تعذرت قراءة الصلاحيات",
    "صلاحية ناقصة", "عنوان غير صالح", "لا يوجد عنوان لدى الخادم", "تعارض العنوانين", "لم يثبت ارتباط المحفظة بشبكة الاختبار",
    "الحساب غير موجود", "تعذر فحص شبكة الاختبار", "تعذر الفحص"],
  en: ["Missing", "Empty", "Null", "Invalid", "Present", "Read only", "Permissions unreadable", "Permission missing",
    "Invalid address", "No server address", "Address conflict", "Testnet wallet link unverified",
    "Account absent", "Testnet unavailable", "Check failed"],
  fr: ["Absent", "Vide", "Valeur nulle", "Invalide", "Présent", "Lecture seule", "Autorisations illisibles",
    "Autorisation manquante", "Adresse invalide", "Aucune adresse côté serveur", "Adresses en conflit",
    "Lien du portefeuille au Testnet non vérifié", "Compte absent", "Testnet indisponible", "Échec du contrôle"],
};

function OwnerCheck({ apiOrigin, locale, expected, onDenied }: {
  apiOrigin: string; locale: keyof typeof checkLabels; expected?: string; onDenied: () => void;
}) {
  const labels = checkLabels[locale];
  const [report, setReport] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = () => onceAtATime(lock, async () => {
    setBusy(true);
    setReport({ FRESH_AUTH_CALLED: true });
    try {
      const result = await freshRegistration(Pi, expected, async (token: string) => {
        const session = await registrationSession(apiOrigin, undefined, token, true).catch(() => null);
        if (!session?.ownerReadOnly) {
          onDenied();
          throw new Error();
        }
        return session;
      }, async (session: string, body: unknown) => {
        const response = await fetch(apiOrigin + registrationEndpoint + "/owner-check", {
          method: "POST", redirect: "error", cache: "no-store", body: JSON.stringify(body),
          headers: { Authorization: "Bearer " + session, "Content-Type": "application/json" },
        });
        if (!response.ok) return "denied";
        const data = await response.json();
        if (data?.REGISTRATION_STATUS !== "READ_ONLY") throw new Error();
        setReport({ ...data, FRESH_AUTH_CALLED: true });
        return "observed";
      }, () => {});
      if (result.state !== "observed") onDenied();
    } catch {
      setReport({ FRESH_AUTH_CALLED: true, INCOMPLETE_REASON: "CHECK_FAILED" });
    } finally { setBusy(false); }
  });
  const value = (v: unknown) => v === true ? labels[4] : v === false ? labels[5] :
    typeof v === "string" && safeValues.includes(v) ? checkMeanings[locale][safeValues.indexOf(v)] + " · " + v : labels[6];
  return <section className="mt-4 px-4" dir={locale === "ar" ? "rtl" : "ltr"}>
    <div className="pc-glass space-y-3 rounded-2xl p-4" aria-live="polite">
      <h2 className="font-semibold">{labels[0]}</h2>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void run()}>{labels[busy ? 8 : 1]}</Button>
      {report.INCOMPLETE_REASON === "CHECK_FAILED" && <p role="alert">{labels[7]}</p>}
      {[liveFields, historicalFields].map((fields, i) => <div key={i}>
        <h3 className="font-medium">{labels[i+2]}</h3>
        <dl>{fields.map(field => <div key={field} className="mt-2 text-sm">
          <dt dir="ltr" className="break-all font-mono text-xs text-muted-foreground">{field}</dt>
          <dd className="break-all">{value(report[field])}</dd>
        </div>)}</dl>
      </div>)}
    </div>
  </section>;
}

function A2uRegistration({ apiOrigin, language }: { apiOrigin: string; language: LangId }) {
  const locale = language === "ar" || language === "fr" ? language : "en";
  const labels = registrationCopy[locale];
  const diagnosticsLabels = diagnosticCopy[locale];
  const [diagnostics, setDiagnostics] = useState<RegistrationDiagnostics | "VERIFICATION_ERROR">();
  const [state, setState] = useState<RegistrationState>("checking");
  const [busy, setBusy] = useState(false);
  const [incompletePaymentFound, setIncompletePaymentFound] = useState(false);

  const [owner, setOwner] = useState(false);
  const account = useRef<string | undefined>(undefined);
  const lock = useRef(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const initial = await Pi.authenticate([], () => {});
        if (signal.aborted) return;
        if (!initial.accessToken || !initial.user?.uid) throw new Error();
        account.current = initial.user.uid;
        const session = await registrationSession(apiOrigin, signal, initial.accessToken, false, initial.user.uid);
        if (signal.aborted) return;
        if (session.ownerReadOnly) return setOwner(true);
        const result = await readRegistrationDiagnostics(apiOrigin, signal, initial.accessToken, session.sessionToken);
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
  }, [apiOrigin, reload]);

  async function complete() {
    await onceAtATime(lock, async () => {
      setBusy(true);
      setIncompletePaymentFound(false);
      setState("checking");
      try {
        let receipt: string | undefined;
        const result = await freshRegistration(Pi, account.current,
          (token: string) => registrationSession(apiOrigin, undefined, token, true, account.current),
          (session: string, body: { accessToken: string; sdkWalletPresence: SdkWalletPresence }) =>
            completeRegistration(apiOrigin, session, body, value => { receipt = value; }),
          () => setIncompletePaymentFound(true));
        if (!result.accessToken) {
          setDiagnostics(undefined);
          return setState(result.state as RegistrationState);
        }
        const refreshed = await registrationSession(apiOrigin, undefined, result.accessToken, false, account.current, receipt);
        const saved = await readRegistrationDiagnostics(apiOrigin, undefined, result.accessToken, refreshed.sessionToken);
        if (result.state === "RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED" && saved.identityVerified !== true)
          throw new Error();
        setDiagnostics(saved);
        setState(result.state);
      } catch {
        setDiagnostics("VERIFICATION_ERROR");
        setState("unavailable");
      } finally {
        setBusy(false);
      }
    });
  }

  if (owner) return <OwnerCheck apiOrigin={apiOrigin} locale={locale} expected={account.current}
    onDenied={() => { setOwner(false); setDiagnostics("VERIFICATION_ERROR"); setState("unavailable"); }} />;

  return (
    <section className="mt-4 px-4" aria-label={labels.action}>
      {state !== "wallet_required" && state !== "registered" &&
        <p role="status">{labels[state]}</p>}
      {(diagnostics === "VERIFICATION_ERROR" || (!diagnostics && state !== "checking")) &&
        <Button type="button" variant="outline" disabled={busy} onClick={() => {
          setDiagnostics(undefined); setState("checking"); setReload(n => n + 1);
        }}>{labels.retry}</Button>}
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
        diagnostics.registration !== "REGISTRATION_COMPLETE" && state !== "RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED" && (
        <Button type="button" variant="outline" disabled={busy} onClick={() => void complete()}>
          {busy ? labels.checking : state === "wallet_required" ? labels.action : labels.retry}
        </Button>
      )}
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
    return <>
      <A2uRegistration apiOrigin={apiOrigin} language={language} />
      {process.env.NEXT_PUBLIC_A2U_REPLACEMENT === "1" &&
        <ReplacementConsent origin={apiOrigin} locale={language==="ar" || language==="fr" ? language : "en"} />}
    </>;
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
