"use client";

import { useEffect, useRef, useState } from "react";
import { ConnectProvider, useConnect } from "@/contexts/connect-context";
import { useCallController } from "@/lib/connect/use-call-controller";
import { useCallRingtone } from "@/lib/connect/use-call-ringtone";
import { LiveCallScreen } from "@/lib/connect/live-call-screen";
import { LoadingScreen, ToastHost, StorageNotice, Sheet } from "./feedback";
import { SetupView } from "./setup-view";
import { BottomNav } from "./bottom-nav";
import { ChatsView } from "./chats-view";
import { ConversationView } from "./conversation-view";
import { ContactsView } from "./contacts-view";
import { CallsView } from "./calls-view";
import { EmailsView } from "./emails-view";
import { InvoicesView } from "./invoices-view";
import { CallSecurityView, ProfileView } from "./profile-view";
import type { TabId } from "@/lib/connect/data";
import { GroupProvider } from "@/contexts/group-context";
import { useGroupCallController } from "@/lib/connect/use-group-call-controller";
import { GroupCallScreen } from "./group-call-screen";
import { GroupCallActionsProvider } from "@/contexts/group-call-actions-context";
import { usePstnCallController } from "@/lib/connect/use-pstn-call-controller";
import { PstnCallScreen } from "./pstn-call-screen";
import { usePiAuth } from "@/contexts/pi-auth-context";
import { disconnectedAccountTransport, useAccountCallTransport } from "./account-peer-calls";
import { PI_NETWORK_CONFIG } from "@/lib/system-config";
import { requestPrivateData } from "@/lib/api-client";
import { Button } from "./ui";
import { readPiCard } from "@/lib/connect/pi-card";


const CALL_CONFIGURATION: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
  ],
};

function AppInner() {
  const { ready, profile, ensureChat, contacts, t } = useConnect();
  const { sessionToken, piUsername } = usePiAuth();
  const production = PI_NETWORK_CONFIG.PRODUCTION_REVIEW;
  const accountTransport = useAccountCallTransport(production ? sessionToken : null);
  const [sharedPiUsername, setSharedPiUsername] = useState<string | null>(null);
  useEffect(() => {
    if (production) setSharedPiUsername(readPiCard(window.location.search));
  }, [production]);
  const [requestState, setRequestState] = useState<string>();
  const [sendingRequest, setSendingRequest] = useState(false);
  const ownCard = sharedPiUsername?.toLowerCase() === piUsername?.toLowerCase();
  useEffect(() => {
    if (!sharedPiUsername || !sessionToken || ownCard) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const { state } = await requestPrivateData(sessionToken, controller.signal,
          `/contact-requests/peer/${encodeURIComponent(sharedPiUsername)}`);
        if (!controller.signal.aborted) setRequestState(state);
      } catch {
        if (!controller.signal.aborted) setRequestState("unavailable");
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 10000);
      }
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [sharedPiUsername, sessionToken, ownCard]);

  const sendContactRequest = async () => {
    if (!sharedPiUsername || !sessionToken || sendingRequest || requestState !== "available") return;
    setSendingRequest(true);
    try {
      const { state } = await requestPrivateData(sessionToken, new AbortController().signal,
        "/contact-requests", "POST", { username: sharedPiUsername });
      setRequestState(state);
    } catch {
      setRequestState("send-error");
    } finally {
      setSendingRequest(false);
    }
  };

  const [tab, setTab] = useState<TabId>("chats");
  const [callSecurity, setCallSecurity] = useState<{ owner: string }>();
  const currentCallSecurity = callSecurity?.owner === profile.username ? callSecurity : undefined;
  const [openChat, setOpenChat] = useState<string | null>(null);
  const groupCallBusyRef = useRef(false);
  const pstnBusyRef = useRef<() => boolean>(() => false);

  const {
    callState,
    startCall,
    acceptCall,
    setMuted,
    setVideoEnabled,
    switchCamera,
    endCall,
    } = useCallController(
    CALL_CONFIGURATION,
    () => groupCallBusyRef.current || pstnBusyRef.current(),
    production ? accountTransport ?? disconnectedAccountTransport : undefined,
  );

  const {
    groupCallState,
    startGroupCall,
    acceptGroupCall,
    endGroupCall,
    setGroupMuted,
    setGroupVideoEnabled,
  } = useGroupCallController(
  () => Boolean(callState) || pstnBusyRef.current(),
);

  groupCallBusyRef.current = Boolean(groupCallState);
const {
  pstnCallState,
  pstnError,
  startPstnCall,
  endPstnCall,
  setPstnMuted,
  clearPstnError,
  isPstnBusy,
} = usePstnCallController(
  () => Boolean(callState) || Boolean(groupCallState),
);

pstnBusyRef.current = isPstnBusy;
  const { ringtoneBlocked, enableRingtone } = useCallRingtone(
    callState?.phase === "incoming" ||
      groupCallState?.phase === "incoming",
  );

  if (!ready) return <LoadingScreen />;

  if (!profile.setupDone) {
    return (
      <>
        <SetupView />
        <ToastHost />
      </>
    );
  }

  const startChat = (username: string) => {
    const contact = contacts.find((item) => item.username === username);
    if (contact) ensureChat(contact);

    setOpenChat(username);
    setTab("chats");
  };

    return (
    <GroupCallActionsProvider value={production ? null : startGroupCall}>
      <div className="relative mx-auto min-h-[100dvh] max-w-md bg-background">
      {tab === "chats" && <ChatsView onOpen={(u) => setOpenChat(u)} />}
      {tab === "contacts" && (
        <ContactsView onMessage={startChat} onCall={startCall} />
      )}
      {tab === "calls" && (
        <CallsView
          onCall={startCall}
          onPhoneCall={production || process.env.NEXT_PUBLIC_CALL_INTEGRATION_MODE === "1" ? undefined : (phone) => void startPstnCall(phone)}
          phoneCallDisabled={
            Boolean(callState) ||
            Boolean(groupCallState) ||
            Boolean(pstnCallState)
          }
        />
      )}
      {tab === "emails" && <EmailsView />}
      {tab === "invoices" && <InvoicesView />}
      {tab === "profile" && (currentCallSecurity ? (
        <CallSecurityView
          onBack={() => setCallSecurity(undefined)}
        />
      ) : (
        <ProfileView onOpenCallSecurity={() => setCallSecurity({ owner: profile.username })} />
      ))}

      {sharedPiUsername && (
        <Sheet open onClose={() => setSharedPiUsername(null)}
          title={profile.language === "ar" ? "بطاقة Pi" : profile.language === "fr" ? "Carte Pi" : "Pi card"}>
          <div className="flex flex-col items-center gap-3 px-4 pb-4">
            <p dir="ltr" className="text-center text-lg font-semibold">@{sharedPiUsername}</p>
            {requestState === "available" && (
              <Button disabled={sendingRequest} onClick={() => void sendContactRequest()}>
                {profile.language === "ar" ? "إرسال طلب تواصل" : profile.language === "fr" ? "Envoyer une demande de contact" : "Send contact request"}
              </Button>
            )}
            {requestState === "accepted" && (
              <div className="flex gap-2">
                <Button onClick={() => { startChat(sharedPiUsername.toLowerCase()); setSharedPiUsername(null); }}>{t.message}</Button>
                <Button variant="outline" onClick={() => {
                  const contact = contacts.find(({ username }) => username === sharedPiUsername.toLowerCase());
                  startCall(sharedPiUsername.toLowerCase(), contact?.name ?? sharedPiUsername, contact?.color ?? 280, "voice");
                  setSharedPiUsername(null);
                }}>{t.call}</Button>
              </div>
            )}
            {requestState === "incoming" && (
              <Button variant="outline" onClick={() => { setTab("contacts"); setSharedPiUsername(null); }}>{t.requests}</Button>
            )}
            {requestState === "pending" && <p role="status">{profile.language === "ar" ? "طلب التواصل قيد الانتظار" :
              profile.language === "fr" ? "Demande en attente" : "Contact request pending"}</p>}
            {requestState === "declined" && <p role="status">{profile.language === "ar" ? "تم رفض طلب التواصل" :
              profile.language === "fr" ? "Demande refusée" : "Contact request declined"}</p>}
            {(requestState === "unavailable" || requestState === "send-error") && (
              <p role="status">{profile.language === "ar" ? "تعذّر فتح طلب التواصل" :
                profile.language === "fr" ? "Demande de contact indisponible" : "Contact request unavailable"}</p>
            )}
          </div>
        </Sheet>
      )}

      <BottomNav tab={tab} onChange={(next) => { setCallSecurity(undefined); setTab(next); }} />

      {openChat && (
        <ConversationView
          username={openChat}
          onBack={() => setOpenChat(null)}
          onCall={startCall}
        />
      )}

      {callState && (
        <LiveCallScreen
          key={callState.callId}
          call={callState}
          onAccept={acceptCall}
          onEnd={endCall}
          onMutedChange={setMuted}
          onVideoEnabledChange={setVideoEnabled}
          onSwitchCamera={switchCamera}
        />
      )}

      {groupCallState && (
        <GroupCallScreen
          key={groupCallState.callId}
          call={groupCallState}
          onAccept={acceptGroupCall}
          onEnd={endGroupCall}
          onMutedChange={setGroupMuted}
          onVideoEnabledChange={setGroupVideoEnabled}
        />
      )}
      {ringtoneBlocked && (
        <button
          type="button"
          onClick={() => void enableRingtone()}
          className="fixed left-1/2 top-6 z-[100] -translate-x-1/2 rounded-full bg-white px-5 py-3 text-sm font-semibold text-black shadow-lg"
        >
          {t.unmute}
        </button>
      )}

      {pstnCallState && (
       <PstnCallScreen
         call={pstnCallState}
         onEnd={endPstnCall}
         onMutedChange={setPstnMuted}
       />
      )}

      {pstnError && (
        <div
           role="alert"
           className="fixed bottom-24 left-1/2 z-[80] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl border border-destructive bg-card p-4 shadow-lg"
        >
          <p className="text-sm text-destructive">{pstnError}</p>
          <button
            type="button"
            onClick={clearPstnError}
            className="mt-3 rounded-lg border border-border px-3 py-2 text-sm"
          >
            {t.cancel}
          </button>
        </div>
      )}
            <StorageNotice />
      <ToastHost />
      </div>
    </GroupCallActionsProvider>
  );
}

export function ConnectApp() {
  return (
    <ConnectProvider>
      <GroupProvider>
        <AppInner />
      </GroupProvider>
    </ConnectProvider>
  );
}
