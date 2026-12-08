import io from "socket.io-client";
import { normalizePstnPhone } from "@/lib/connect/pstn-phone";
import type { SignedCallDescription } from "@/lib/connect/call-identity";
import { isProductionFrontendOrigin, productionApiOrigin } from "@/lib/production-origins.mjs";
import { PI_NETWORK_CONFIG } from "@/lib/system-config";

const productionBrowser = typeof window !== "undefined" && isProductionFrontendOrigin(window.location.origin);
const callTestMode = !productionBrowser && process.env.NEXT_PUBLIC_CALL_TEST_MODE === "1";
export const callIntegrationMode = !productionBrowser && process.env.NEXT_PUBLIC_CALL_INTEGRATION_MODE === "1";
export const callTestBuildId = process.env.NEXT_PUBLIC_CALL_TEST_BUILD_ID;
export const API_URL = productionBrowser ? productionApiOrigin :
  process.env.NEXT_PUBLIC_ONECONNECT_DEPLOYMENT === "production-review" ? process.env.NEXT_PUBLIC_ONECONNECT_API_URL! :
  callIntegrationMode ? process.env.NEXT_PUBLIC_CALL_INTEGRATION_API_URL! :
  callTestMode ? process.env.NEXT_PUBLIC_CALL_TEST_API_URL! :
  process.env.NEXT_PUBLIC_ONECONNECT_API_URL ||
  process.env.REACT_APP_API_URL ||
  "https://one-connect.onrender.com";

export const WS_URL = productionBrowser ? productionApiOrigin :
  process.env.NEXT_PUBLIC_ONECONNECT_DEPLOYMENT === "production-review" ? process.env.NEXT_PUBLIC_ONECONNECT_WS_URL! :
  callIntegrationMode ? process.env.NEXT_PUBLIC_CALL_INTEGRATION_WS_URL! :
  callTestMode ? process.env.NEXT_PUBLIC_CALL_TEST_WS_URL! :
  process.env.NEXT_PUBLIC_ONECONNECT_WS_URL ||
  process.env.REACT_APP_WS_URL ||
  "https://one-connect.onrender.com";

let socket: ReturnType<typeof io> | null = null;
export const VERIFIED_CALL_PROTOCOL = 1;
export const ACCOUNT_CALL_PROTOCOL = 2;
export interface CallEventMap {
  "call:incoming": {
    invite?: import("@/lib/connect/call-identity").CallInvite;
    parties?: { caller: string; recipient: string };
    callId: string;
    from: string;
    kind: "voice" | "video";
    protocol: number;
  };
  "call:initiated": { callId: string; protocol: number; parties?: { caller: string; recipient: string } };
  "call:update-required": { reason: "call-update-required" };
  "call:accepted": { callId: string; challenge: string; publicKey?: string };
  "call:offer": {
    callId: string;
    offer: SignedCallDescription;
  };
  "call:answered": {
    callId: string;
    answer: SignedCallDescription;
  };
  "call:ice-candidate": {
    callId: string;
    candidate: RTCIceCandidateInit;
  };
  "call:connected": { callId: string };
  "call:ended": { callId: string; reason: string };
  "call:error": { callId?: string; reason: string };
  disconnect: string;
}

const callListeners = new Map<
  keyof CallEventMap,
  Set<(data: unknown) => void>
>();

export function onCallEvent<K extends keyof CallEventMap>(
  event: K,
  callback: (data: CallEventMap[K]) => void,
): () => void {
  const listener = (data: unknown) => {
    callback(data as CallEventMap[K]);
  };

    const listeners =
    callListeners.get(event) ?? new Set<(data: unknown) => void>();

  callListeners.set(event, listeners);

  listeners.add(listener);
  const attachedSocket = socket;
  const socketEvent = String(event);
  attachedSocket?.on(socketEvent, listener);

  return () => {
    listeners.delete(listener);
    attachedSocket?.off(socketEvent, listener);

    if (socket !== attachedSocket) {
    socket?.off(socketEvent, listener);
    }

    if (listeners.size === 0 && callListeners.get(event) === listeners) {
      callListeners.delete(event);
    }
  };
}

export interface EmailEventMap {
  "email:new": Record<string, unknown>;
  "email:read": { id: string };
  "email:deleted": { id: string };
  connect: undefined;
}

const emailListeners = new Map<
  keyof EmailEventMap,
  Set<(data: unknown) => void>
>();

export function onEmailEvent<K extends keyof EmailEventMap>(
  event: K,
  callback: (data: EmailEventMap[K]) => void,
): () => void {
  const listener = (data: unknown) => {
    callback(data as EmailEventMap[K]);
  };

  const listeners =
    emailListeners.get(event) ?? new Set<(data: unknown) => void>();

  emailListeners.set(event, listeners);
  listeners.add(listener);

  const attachedSocket = socket;
  const socketEvent = String(event);
  attachedSocket?.on(socketEvent, listener);

  return () => {
    listeners.delete(listener);
    attachedSocket?.off(socketEvent, listener);

    if (socket !== attachedSocket) {
      socket?.off(socketEvent, listener);
    }

    if (
      listeners.size === 0 &&
      emailListeners.get(event) === listeners
    ) {
      emailListeners.delete(event);
    }
  };
}

const messageListeners = {
  newMessage: new Set<(message: Record<string, unknown>) => void>(),
  deleted: new Set<
    (data: { id: string; senderUsername: string }) => void
  >(),
  saved: new Set<(data: { id: string; status: "sent" }) => void>(),
  status: new Set<
  (data: {
    id: string;
    recipientUsername: string;
    status: "delivered" | "read";
  }) => void
>(),
  error: new Set<(data: { id?: string; error: string }) => void>(),
  history: new Set<
    (data: {
      username: string;
      messages: Record<string, unknown>[];
    }) => void
  >(),
};

export async function getAppState(
  key: string,
  sessionToken: string
): Promise<{ blob: Record<string, unknown> } | null> {
  const response = await fetch(
    `${API_URL}/api/state/${encodeURIComponent(key)}`,
    {
      headers: {
        Authorization: `Bearer ${sessionToken}`,
      },
      cache: "no-store",
    }
  );

  if (!response.ok) {
    throw new Error(`State load failed (${response.status}): ${key}`);
  }

  const record: unknown = await response.json();
  if (record === null) return null;
  if (PI_NETWORK_CONFIG.PRODUCTION_REVIEW &&
      record && typeof record === "object" && "blob" in record && record.blob === null &&
      "legacyHistory" in record && (record.legacyHistory as { code?: string } | null)?.code === "ACCOUNT_MIGRATION_REQUIRED") return null;

  if (
    typeof record !== "object" ||
    !("blob" in record) ||
    !record.blob ||
    typeof record.blob !== "object" ||
    Array.isArray(record.blob)
  ) {
    throw new Error(`Invalid state response: ${key}`);
  }

  return { blob: record.blob as Record<string, unknown> };
}

export async function saveAppState(
  key: string,
  blob: Record<string, unknown>,
  sessionToken: string
): Promise<void> {
  const response = await fetch(
    `${API_URL}/api/state/${encodeURIComponent(key)}`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ blob }),
    }
  );

  if (!response.ok) {
    throw new Error(`State save failed (${response.status}): ${key}`);
  }
}

/**
 * Initialize WebSocket connection
 */
export function initSocket(userId: string, piUsername: string, sessionToken: string) {
  if (socket?.connected && socket.auth && typeof socket.auth === "object" && "sessionToken" in socket.auth && socket.auth.sessionToken === sessionToken) return socket;
if (socket) disconnectSocket();

  socket = io(WS_URL, {
    auth: { sessionToken, verifiedCallProtocol: VERIFIED_CALL_PROTOCOL,
      ...(callTestMode && { callTestBuild: callTestBuildId }) },
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  reconnectionAttempts: 5,
});

  for (const [event, listeners] of groupCallListeners) {
    for (const listener of listeners) {
      socket.on(String(event), listener);
    }
  }

for (const [event, listeners] of groupListeners) {
  for (const listener of listeners) {
    socket.on(String(event), listener);
   }
  }

for (const [event, listeners] of callListeners) {
    const socketEvent = String(event);

    for (const listener of listeners) {
      socket.on(socketEvent, listener);
    }
  }

    for (const [event, listeners] of emailListeners) {
    const socketEvent = String(event);

    for (const listener of listeners) {
      socket.on(socketEvent, listener);
    }
  }

  for (const callback of messageListeners.newMessage) {
    socket.on("message:new", callback);
  }

  for (const callback of messageListeners.saved) {
    socket.on("message:saved", callback);
  }

  for (const callback of messageListeners.deleted) {
    socket.on("message:deleted", callback);
  }

  for (const callback of messageListeners.status) {
  socket.on("message:status", callback);
}

  for (const callback of messageListeners.error) {
    socket.on("message:error", callback);
  }

    for (const callback of messageListeners.history) {
    socket.on("conversation:messages", callback);
  }

  socket.on("connect", () => {
    console.log("WebSocket connected");
    socket?.emit("user:login", userId, piUsername);
  });

  socket.on("disconnect", () => {
    console.log("WebSocket disconnected");
  });

  socket.on("error", (error) => {
    console.error("WebSocket error:", error);
  });

    socket.on("connect_error", (error) => {
    console.error("[ONE CONNECT SOCKET CONNECTION ERROR]", {
      message: error.message,
      cause: error.cause,
    });
  });

  return socket;
}

/**
 * Get socket instance
 */
export function getSocket() {
  return socket;
}

export function onMessageDeleted(
  callback: (data: {
    id: string;
    senderUsername: string;
  }) => void,
) {
  messageListeners.deleted.add(callback);

  const attachedSocket = socket;
  attachedSocket?.on("message:deleted", callback);

  return () => {
    messageListeners.deleted.delete(callback);
    attachedSocket?.off("message:deleted", callback);

    if (socket !== attachedSocket) {
      socket?.off("message:deleted", callback);
    }
  };
}

export function onMessageStatus(
  callback: (data: {
    id: string;
    recipientUsername: string;
    status: "delivered" | "read";
  }) => void,
) {
  messageListeners.status.add(callback);
  const attachedSocket = socket;
  attachedSocket?.on("message:status", callback);

  return () => {
    messageListeners.status.delete(callback);
    attachedSocket?.off("message:status", callback);
    if (socket !== attachedSocket) {
      socket?.off("message:status", callback);
    }
  };
}

export function acknowledgeMessages(
  senderUsername: string,
  ids: string[],
  status: "delivered" | "read",
): boolean {
  if (!socket?.connected) return false;

  const validIds = [...new Set(ids)].filter(
    (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id),
  );

  if (validIds.length === 0) return false;

  for (let i = 0; i < validIds.length; i += 120) {
    socket.emit("message:receipt", {
      senderUsername,
      ids: validIds.slice(i, i + 120),
      status,
    });
  }

  return true;
}

/**
 * Disconnect socket
 */
export function disconnectSocket() {
  const closingSocket = socket;
  if (!closingSocket) return;

  socket = null;
  closingSocket.removeAllListeners();
  closingSocket.disconnect();
  const groupDisconnectListeners = groupCallListeners.get("disconnect");

  for (const listener of [...(groupDisconnectListeners ?? [])]) {
    listener("client-disconnect");
  }

  const listeners = callListeners.get("disconnect");

  for (const listener of [...(listeners ?? [])]) {
    listener("client-disconnect");
  }
}

export async function revokeSession(sessionToken: string): Promise<void> {
  const response = await fetch(`${API_URL}/api/auth/logout`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });

  if (!response.ok) {
    throw new Error("Failed to revoke session");
  }
}
/**
 * Verify Pi authentication with backend
 */
export async function verifyPiAuth(accessToken: string) {
  const response = await fetch(`${API_URL}/api/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessToken }),
  });

  if (!response.ok) {
    const { code } = await response.json().catch(() => ({})) ?? {};
    throw Object.assign(new Error("Auth verification failed"), { code });
  }
  return response.json();
}

/**
 * Get user profile from backend
 */
export async function getUserProfile(userId: string) {
  const response = await fetch(`${API_URL}/api/profile/${userId}`);
  if (!response.ok) throw new Error("Failed to fetch profile");
  return response.json();
}

/**
 * Update user profile
 */
export async function updateUserProfile(userId: string, updates: Record<string, unknown>) {
  const response = await fetch(`${API_URL}/api/profile/${userId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });

  if (!response.ok) throw new Error("Failed to update profile");
  return response.json();
}

/**
 * Get user contacts
 */
export async function getUserContacts(userId: string, sessionToken: string) {
  const response = await fetch(`${API_URL}/api/contacts/${userId}`, {
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });

  if (!response.ok) throw new Error("Failed to fetch contacts");
  return response.json();
}
/**
 * Add contact
 */
export async function addContact(userId: string, username: string, name: string, sessionToken: string) {
  const response = await fetch(`${API_URL}/api/contacts/${userId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
    body: JSON.stringify({ username, name }),
  });

  if (!response.ok) throw new Error("Failed to add contact");
  return response.json();
}

/**
 * Send message via REST (for persistence)
 */
export async function deleteChatMessage(
  sessionToken: string,
  senderUsername: string,
  messageId: string,
  signal?: AbortSignal,
): Promise<void> {
  if (!sessionToken) {
    throw new Error("Please sign in before deleting messages.");
  }

  const sender = senderUsername.trim().replace(/^@/, "").toLowerCase();

  if (
    !/^[a-z0-9._-]{1,32}$/.test(sender) ||
    !messageId.trim() ||
    messageId.length > 120
  ) {
    throw new Error("Invalid message details.");
  }

  const response = await fetch(
    `${API_URL}/api/chat/messages/${encodeURIComponent(sender)}/${encodeURIComponent(messageId)}`,
    {
      method: "DELETE",
      signal,
      headers: {
        Authorization: `Bearer ${sessionToken}`,
      },
    },
  );

  const result = await response.json().catch(() => null);

  if (!response.ok || result?.success !== true) {
    throw new Error(
      typeof result?.error === "string"
        ? result.error
        : "Message could not be deleted.",
    );
  }
}
export async function sendMessage(userId: string, conversationId: string, message: Record<string, unknown>) {
  const response = await fetch(`${API_URL}/api/messages/${userId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, ...message }),
  });

  if (!response.ok) throw new Error("Failed to send message");
  return response.json();
}

/**
 * Emit message via WebSocket (for real-time)
 */
export function emitMessage(
  conversationId: string,
  kind: string,
  text: string,
  fileName?: string,
  messageId?: string,
 imageId?: string,
 attachmentId?: string,
): boolean {
  if (!socket?.connected) {
    console.error("WebSocket not connected");
    return false;
  }

  socket.emit("message:send", {
    conversationId,
    kind,
    text,
    fileName,
    messageId,
    imageId,
    attachmentId,
  });

  return true;
}
export function joinConversation(conversationId: string) {
  if (!socket?.connected) {
    console.error("WebSocket not connected");
    return;
  }

  socket.emit("conversation:join", conversationId);
}

export function onConversationMessages(
  callback: (data: {
    username: string;
    messages: Record<string, unknown>[];
  }) => void
) {
  messageListeners.history.add(callback);

  const currentSocket = socket;
  currentSocket?.on("conversation:messages", callback);

  return () => {
    messageListeners.history.delete(callback);
    currentSocket?.off("conversation:messages", callback);

    if (socket && socket !== currentSocket) {
      socket.off("conversation:messages", callback);
    }
  };
}

/**
 * Listen for new messages
 */
export function onNewMessage(
  callback: (message: Record<string, unknown>) => void
) {
  messageListeners.newMessage.add(callback);

  const currentSocket = socket;
  currentSocket?.on("message:new", callback);

  return () => {
    messageListeners.newMessage.delete(callback);
    currentSocket?.off("message:new", callback);

    if (socket && socket !== currentSocket) {
      socket.off("message:new", callback);
    }
  };
}

/**
 * Listen for successful message persistence
 */
export function onMessageSaved(
  callback: (data: { id: string; status: "sent" }) => void
) {
  messageListeners.saved.add(callback);

  const currentSocket = socket;
  currentSocket?.on("message:saved", callback);

  return () => {
    messageListeners.saved.delete(callback);
    currentSocket?.off("message:saved", callback);

    if (socket && socket !== currentSocket) {
      socket.off("message:saved", callback);
    }
  };
}

/**
 * Listen for message sending or persistence errors
 */
export function onMessageError(
  callback: (data: { id?: string; error: string }) => void
) {
  messageListeners.error.add(callback);

  const currentSocket = socket;
  currentSocket?.on("message:error", callback);

  return () => {
    messageListeners.error.delete(callback);
    currentSocket?.off("message:error", callback);

    if (socket && socket !== currentSocket) {
      socket.off("message:error", callback);
    }
  };
}

/**
 * Emit status update
 */
export function emitStatusUpdate(userId: string, status: string, statusText?: string) {
  if (!socket?.connected) return;
  socket.emit("status:update", userId, status, statusText);
}

/**
 * Listen for user status changes
 */
export function onUserStatus(callback: (data: Record<string, unknown>) => void) {
  if (!socket) return;
  socket.on("user:status", callback);
}

export async function getCallConfiguration(sessionToken?: string): Promise<RTCConfiguration> {
  const activeSocket = socket;
  const auth = activeSocket?.auth;
  const token = sessionToken ?? (activeSocket?.connected && auth && typeof auth === "object" ? auth.sessionToken : undefined);
  if (typeof token !== "string" || !token) {
    throw new Error("An active session is required for calls.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(`${API_URL}/api/calls/ice-servers`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error("Unable to load call configuration.");
    }

    const data: unknown = await response.json();

    if (
      !data ||
      typeof data !== "object" ||
      !("iceServers" in data) ||
      !Array.isArray(data.iceServers) ||
      data.iceServers.length === 0 ||
      data.iceServers.length > 10
    ) {
      throw new Error("Invalid call configuration.");
    }

    const iceServers: RTCIceServer[] = [];

    for (const item of data.iceServers) {
      if (!item || typeof item !== "object") {
        throw new Error("Invalid ICE server.");
      }

      const urls = typeof item.urls === "string" ? [item.urls] : item.urls;

      if (
        !Array.isArray(urls) ||
        urls.length === 0 ||
        urls.length > 8 ||
        !urls.every(
          (url: unknown) =>
            typeof url === "string" && /^(stun|stuns|turn|turns):[^\s]+$/i.test(url),
        )
      ) {
        throw new Error("Invalid ICE server URLs.");
      }

      const server: RTCIceServer = { urls };

      if (urls.some((url: string) => /^turns?:/i.test(url))) {
        if (
          typeof item.username !== "string" ||
          !item.username ||
          typeof item.credential !== "string" ||
          !item.credential
        ) {
          throw new Error("Missing TURN credentials.");
        }

        server.username = item.username;
        server.credential = item.credential;
      }

      iceServers.push(server);
    }

    if (!sessionToken && (socket !== activeSocket || !activeSocket?.connected)) {
      throw new Error("The call session changed.");
    }

    return { iceServers };
  } finally {
    clearTimeout(timer);
  }
}

export interface CallCommandMap {
  "call:verified-initiate": {
    signature?: string;
    callId: string;
    to: string;
    kind: "voice" | "video";
    protocol: number;
  };
  "call:accept": {
    callId: string;
    challenge: string;
  };
  "call:offer": {
    callId: string;
    offer: SignedCallDescription;
  };
  "call:answer": {
    callId: string;
    answer: SignedCallDescription;
  };
  "call:ice-candidate": {
    callId: string;
    candidate: RTCIceCandidateInit;
  };
  "call:connected": {
    callId: string;
  };
  "call:end": {
    callId: string;
  };
}

export function sendCallEvent<K extends keyof CallCommandMap>(
  event: K,
  data: CallCommandMap[K],
): boolean {
  if (!socket?.connected) return false;

  socket.emit(String(event), data);
  return true;
}

/**
 * Upload file to backend
 */
export async function fetchChatImage(
  imageId: string,
  sessionToken: string,
  signal?: AbortSignal
): Promise<Blob> {
  if (!/^[a-fA-F0-9]{24}$/.test(imageId)) {
    throw new Error("Invalid image ID");
  }

  const response = await fetch(
    `${API_URL}/api/chat/images/${encodeURIComponent(imageId)}`,
    {
      headers: {
        Authorization: `Bearer ${sessionToken}`,
      },
      cache: "no-store",
      signal,
    }
  );

  if (!response.ok) {
    throw new Error(`Image load failed (${response.status})`);
  }

  const blob = await response.blob();

if (
  !["image/png", "image/jpeg", "image/gif", "image/webp"]
    .includes(blob.type) ||
  !blob.size ||
  blob.size > 5 * 1024 * 1024
) {
  throw new Error("Invalid image response");
}

return blob;
}

export async function saveChatBlob(
  blob: Blob,
  fileName: string,
): Promise<void> {
  const safeName = fileName
    .replace(/[/\\\u0000-\u001f\u007f]/g, "_")
    .slice(0, 120) || "attachment";

  const file = new File([blob], safeName, {
    type: blob.type || "application/octet-stream",
  });

  if (
    typeof navigator.canShare === "function" &&
    typeof navigator.share === "function" &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeName;
  link.target = "_blank";
  link.rel = "noopener";
  document.body.appendChild(link);

  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export async function fetchChatAttachment(
  attachmentId: string,
  kind: "file" | "video" | "voice",
  sessionToken: string,
  signal?: AbortSignal,
): Promise<Blob> {
  if (!/^[a-fA-F0-9]{24}$/.test(attachmentId)) {
    throw new Error("Invalid attachment ID");
  }

  const response = await fetch(
    `${API_URL}/api/chat/attachments/${encodeURIComponent(attachmentId)}`,
    {
      headers: {
        Authorization: `Bearer ${sessionToken}`,
      },
      cache: "no-store",
      signal,
    },
  );

  if (!response.ok) {
    throw new Error(`Attachment load failed (${response.status})`);
  }

  const blob = await response.blob();

const allowedTypes = kind === "video"
  ? ["video/mp4", "video/webm"]
  : kind === "voice"
    ? ["audio/webm", "audio/mp4", "audio/ogg", "audio/wav"]
    : ["application/octet-stream"];

const maxSize = (kind === "voice" ? 5 : 25) * 1024 * 1024;

if (
  !blob.size ||
  blob.size > maxSize ||
  !allowedTypes.includes(blob.type)
) {
  throw new Error("Invalid attachment response");
}

return blob;
}

export async function uploadChatAttachment(
  recipient: string,
  kind: "file" | "video" | "voice",
  file: File,
  sessionToken: string,
  options?: { accountConversation?: boolean; signal?: AbortSignal },
): Promise<{
  attachmentId: string;
  kind: "file" | "video" | "voice";
  fileName: string;
  mimeType: string;
  fileSize: number;
}> {
  const maxSize = (kind === "voice" ? 5 : 25) * 1024 * 1024;

if (!file.size || file.size > maxSize) {
  throw new Error(
    kind === "voice"
      ? "Voice message must be between 1 byte and 5 MB"
      : "Attachment must be between 1 byte and 25 MB",
  );
}

  const formData = new FormData();
  formData.append(options?.accountConversation ? "conversationId" : "recipient", recipient);
  formData.append("kind", kind);
  formData.append("file", file);

  const response = await fetch(`${API_URL}/api/chat/attachments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
    body: formData,
    signal: options?.signal,
  });

  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new Error(
      typeof details?.error === "string"
        ? details.error
        : `Attachment upload failed (${response.status})`,
    );
  }

  const result = await response.json();

  if (
    !result ||
    typeof result !== "object" ||
    typeof result.attachmentId !== "string" ||
    !/^[a-fA-F0-9]{24}$/.test(result.attachmentId) ||
    result.kind !== kind ||
    typeof result.fileName !== "string" ||
    typeof result.mimeType !== "string" ||
    !Number.isFinite(result.fileSize) ||
    result.fileSize <= 0 ||
    result.fileSize > maxSize
  ) {
    throw new Error("Invalid attachment upload response");
  }

  return {
    attachmentId: result.attachmentId,
    kind,
    fileName: result.fileName,
    mimeType: result.mimeType,
    fileSize: result.fileSize,
  };
}

export async function uploadChatImage(
  recipient: string,
  file: File,
  sessionToken: string,
  options?: { accountConversation?: boolean; signal?: AbortSignal },
): Promise<{
  imageId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}> {
  if (!file.size || file.size > 5 * 1024 * 1024) {
    throw new Error("Image must be between 1 byte and 5 MB");
  }

  const formData = new FormData();
  formData.append(options?.accountConversation ? "conversationId" : "recipient", recipient);
  formData.append("file", file);

  const response = await fetch(`${API_URL}/api/chat/images`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
    body: formData,
    signal: options?.signal,
  });

  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new Error(
      details?.error || `Image upload failed (${response.status})`
    );
  }

  const result = await response.json();

  if (
    typeof result.imageId !== "string" ||
    !/^[a-fA-F0-9]{24}$/.test(result.imageId) ||
    typeof result.fileName !== "string" ||
    typeof result.mimeType !== "string" ||
    typeof result.fileSize !== "number"
  ) {
    throw new Error("Invalid image upload response");
  }

  return result;
}
export async function uploadFile(userId: string, file: File) {
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(`${API_URL}/api/upload/${userId}`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) throw new Error("File upload failed");
  return response.json();
}

export function createAccountChatSocket(sessionToken: string) {
  return io(WS_URL.replace(/\/$/, "") + "/chat", {
    auth: { sessionToken }, autoConnect: false, forceNew: true, reconnectionAttempts: 5,
  });
}

export class AccountChatError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export async function requestAccountChat(
  sessionToken: string,
  signal: AbortSignal,
  request: { conversationId?: string; username?: string } = {},
): Promise<unknown> {
  const suffix = request.conversationId ? "/" + encodeURIComponent(request.conversationId) : "";
  const response = await fetch(API_URL + "/api/chat/conversations" + suffix, {
    method: request.username === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer " + sessionToken, "Content-Type": "application/json" },
    body: request.username === undefined ? undefined : JSON.stringify({ username: request.username }),
    cache: "no-store",
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new AccountChatError(
      typeof data?.code === "string" ? data.code : "CHAT_UNAVAILABLE",
      typeof data?.error === "string" ? data.error : "Conversation request failed.",
    );
  }
  return data;
}

export function createAccountEmailSocket(sessionToken: string) {
  return io(WS_URL.replace(/\/$/, "") + "/email", {
    auth: { sessionToken },
    autoConnect: false,
    forceNew: true,
    reconnectionAttempts: 5,
  });
}

export class AccountMailboxError extends Error {
  constructor(readonly code: string) {
    super("Account mailbox is unavailable");
  }
}

export async function getAccountMailbox(sessionToken: string, signal: AbortSignal): Promise<unknown[]> {
  const response = await fetch(API_URL + "/api/emails", {
    headers: { Authorization: "Bearer " + sessionToken },
    cache: "no-store",
    signal,
  });
  const data = await response.json();
  if (!response.ok) throw new AccountMailboxError(data?.code ?? "EMAIL_UNAVAILABLE");
  // Accept only snapshots marked as account-scoped by the email API.
  if (data?.legacyHistory?.code !== "ACCOUNT_MIGRATION_REQUIRED") {
    throw new AccountMailboxError("ACCOUNT_MIGRATION_REQUIRED");
  }
  if (!Array.isArray(data.emails)) throw new Error("Invalid account email response");
  return data.emails;
}

export async function getInternalEmails(
  sessionToken: string,
): Promise<Record<string, unknown>[]> {
  if (!sessionToken) {
    throw new Error("Please sign in before loading email.");
  }

  const response = await fetch(`${API_URL}/api/emails`, {
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Unable to load email.");
  }

  const data = await response.json();

  if (
    !data ||
    !Array.isArray(data.emails) ||
    !data.emails.every(
      (email: unknown) =>
        email !== null &&
        typeof email === "object" &&
        !Array.isArray(email),
    )
  ) {
    throw new Error("Invalid email response.");
  }

  return data.emails;
}

export async function sendInternalEmail(
  sessionToken: string,
  email: {
    id: string;
    recipient: string;
    subject: string;
    body: string;
    attachmentId?: string;
    attachmentName?: string;
    attachmentSize?: number;
  },
): Promise<Record<string, unknown>> {
  if (!sessionToken) {
    throw new Error("Please sign in before sending email.");
  }

  const response = await fetch(`${API_URL}/api/emails/internal`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(email),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : "Unable to send email.",
    );
  }

  if (
    !data?.email ||
    typeof data.email !== "object" ||
    Array.isArray(data.email)
  ) {
    throw new Error("Invalid email response.");
  }

  return data.email;
}

export async function sendExternalEmail(
  sessionToken: string,
  email: {
    id: string;
    recipient: string;
    subject: string;
    body: string;
    attachmentId?: string;
  },
): Promise<Record<string, unknown>> {
  if (!sessionToken) {
    throw new Error("Please sign in before sending email.");
  }

  const response = await fetch(`${API_URL}/api/emails/external`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(email),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : "Unable to submit external email.",
    );
  }

  if (
    !data?.email ||
    typeof data.email !== "object" ||
    Array.isArray(data.email)
  ) {
    throw new Error("Invalid external email response.");
  }

  return data.email;
}

async function updateInternalEmail(
  sessionToken: string,
  id: string,
  action: "read" | "delete",
): Promise<void> {
  if (!sessionToken) {
    throw new Error("Please sign in before updating email.");
  }

  if (!/^[a-f0-9]{24}$/i.test(id)) {
    throw new Error("Invalid email ID.");
  }

  const path =
    action === "read"
      ? `/api/emails/${id}/read`
      : `/api/emails/${id}`;

  const response = await fetch(`${API_URL}${path}`, {
    method: action === "read" ? "PATCH" : "DELETE",
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });

  const data = await response.json().catch(() => null);

  if (!response.ok || data?.success !== true) {
    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : "Unable to update email.",
    );
  }
}

export function markInternalEmailRead(
  sessionToken: string,
  id: string,
): Promise<void> {
  return updateInternalEmail(sessionToken, id, "read");
}

export function deleteInternalEmail(
  sessionToken: string,
  id: string,
): Promise<void> {
  return updateInternalEmail(sessionToken, id, "delete");
}

export async function uploadEmailAttachment(
  sessionToken: string,
  recipient: string,
  file: File,
): Promise<{
  attachmentId: string;
  attachmentName: string;
  attachmentSize: number;
}> {
  if (!sessionToken) {
    throw new Error("Please sign in before uploading an attachment.");
  }

  if (file.size === 0 || file.size > 10 * 1024 * 1024) {
    throw new Error("Email attachment must be between 1 byte and 10 MB.");
  }

  const formData = new FormData();
  formData.append("recipient", recipient);
  formData.append("file", file);

  const response = await fetch(`${API_URL}/api/emails/attachments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
    body: formData,
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : "Unable to upload email attachment.",
    );
  }

  if (
    typeof data?.attachmentId !== "string" ||
    !/^[a-f0-9]{24}$/i.test(data.attachmentId) ||
    typeof data.attachmentName !== "string" ||
    !data.attachmentName.trim() ||
    data.attachmentName.length > 120 ||
    typeof data.attachmentSize !== "number" ||
    !Number.isSafeInteger(data.attachmentSize) ||
    data.attachmentSize !== file.size
  ) {
    throw new Error("Invalid email attachment response.");
  }

  return {
    attachmentId: data.attachmentId,
    attachmentName: data.attachmentName,
    attachmentSize: data.attachmentSize,
  };
}

export async function downloadEmailAttachment(
  sessionToken: string,
  emailId: string,
): Promise<Blob> {
  if (!sessionToken) {
    throw new Error("Please sign in before downloading an attachment.");
  }

  if (!/^[a-f0-9]{24}$/i.test(emailId)) {
    throw new Error("Invalid email ID.");
  }

  const response = await fetch(
    `${API_URL}/api/emails/${emailId}/attachment`,
    {
      headers: {
        Authorization: `Bearer ${sessionToken}`,
      },
      cache: "no-store",
    },
  );

  if (!response.ok) {
    const data = await response.json().catch(() => null);

    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : "Unable to download email attachment.",
    );
  }

  const blob = await response.blob();

  if (blob.size === 0 || blob.size > 10 * 1024 * 1024) {
    throw new Error("Invalid email attachment size.");
  }

  return blob;
}

export function createAccountGroupSocket(sessionToken: string) {
  return io(WS_URL.replace(/\/$/, "") + "/groups", {
    auth: { sessionToken }, autoConnect: false, forceNew: true, reconnectionAttempts: 5,
  });
}

export async function requestAccountGroup(
  sessionToken: string, signal: AbortSignal, path = "",
  method: "GET" | "POST" | "DELETE" = "GET", body?: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(API_URL + "/api/groups" + path, {
    method, signal, cache: "no-store",
    headers: { Authorization: "Bearer " + sessionToken, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new AccountChatError(
    data?.code ?? (response.status === 404 ? "GROUP_NOT_FOUND" : "GROUP_UNAVAILABLE"),
    data?.error ?? "Group request failed.",
  );
  return data;
}

export interface GroupRecord {
  id: string;
  name: string;
  ownerUsername: string;
  members: string[];
  enhancedGroups?: boolean;
  moderationEnabled?: boolean;
  mentionAlerts?: boolean;
  topics?: GroupTopic[];
  adminsOnly?: boolean;
  photoId?: string | null;
  muted?: boolean;
  pinned?: GroupMessageReference | null;
  admins?: string[];
  createdAt: number;
  updatedAt: number;
  unreadCount: number;
  state?: "active" | "archived";
}

export type GroupTopic = { id: string; title: string; closed: boolean };
type GroupPoll = GroupTopic & { options: string[]; choice: number | null; totals: number[] };
type GroupEvent = GroupTopic & { startsAt: number; attending: boolean; attendees: number };

export type GroupReportReason = "spam" | "abuse" | "other";
export type GroupModeration = {
  rules: string;
  slowModeSeconds: number;
  restrictedUntil: number | null;
  restrictions?: { username: string; until: number }[];
  reports?: { id: string; reporter: string; reason: GroupReportReason; at: number; message: GroupMessageReference }[];
  audit?: { action: string; actor: string; at: number; target?: string }[];
};

export interface GroupManagement {
  id: string;
  name: string;
  description: string;
  owner: string;
  members: { username: string; role: "owner" | "admin" | "member" }[];
  ownRole: "owner" | "admin" | "member";
  canManage: boolean;
  canLeave: boolean;
  enhancedGroups?: boolean;
  moderation?: GroupModeration;
  mentionAlerts?: boolean;
  canShare?: boolean;
  adminsCanShare?: boolean;
  inviteExpiresAt?: number | null;
  inviteGeneration?: string | null;
  joinRequests?: string[];
  planning?: { topics: GroupTopic[]; polls: GroupPoll[]; events: GroupEvent[] };
  adminsOnly?: boolean;
  photoId?: string | null;
  muted?: boolean;
  invitations: string[];
  offer: { id: string; fromAccountId: string; toAccountId: string } | null;
  revision: number;
}

export type GroupReportedContent = Pick<GroupMessageRecord, "groupId" | "text" | "kind" | "mediaId" | "fileName">;

export function getGroupReportedContent(token: string, groupId: string, reportId: string, signal: AbortSignal) {
  return groupRequest<{ message: GroupReportedContent }>(
    `/api/groups/${groupId}/reports/${reportId}`, token, "GET", undefined, signal);
}

export function getGroupManagement(token: string, groupId: string, signal: AbortSignal) {
  return groupRequest<{ group: GroupManagement }>(`/api/groups/${groupId}/management`, token, "GET", undefined, signal);
}

export function manageGroup(token: string, groupId: string, action: string, data = {}, signal?: AbortSignal) {
  return groupRequest<{ group: GroupManagement | null; invitationUrl?: string }>(`/api/groups/${groupId}/management`, token, "POST", { ...data, action }, signal);
}

export function getGroupInvitations(token: string, signal: AbortSignal) {
  return groupRequest<{ invitations: { id: string; name: string; owner: string }[] }>(
    "/api/group-management/invitations", token, "GET", undefined, signal);
}


export function requestGroupJoin(token: string, invitation: string, signal: AbortSignal) {
  return groupRequest<{ pending: boolean }>(
    "/api/group-management/join-request", token, "POST", { invitation }, signal);
}

export type GroupHistoryFilter = "search" | "media" | "files" | "links";

export function getFilteredGroupHistory(token: string, groupId: string, filter: GroupHistoryFilter, query: string,
  before: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({ filter });
  if (filter === "search") params.set("q", query);
  if (before) params.set("before", before);
  return groupRequest<{ messages: GroupMessageRecord[]; nextCursor: string | null }>(
    `/api/groups/${groupId}/messages?${params}`, token, "GET", undefined, signal);
}

export type GroupMediaKind = "image" | "file" | "video" | "voice";

export type GroupActivityAction = "details" | "accept-invite" | "leave" | "remove" | "promote" | "demote" | "accept-ownership" | "approve-join";

export type GroupReaction = "like" | "heart" | "laugh";
export type GroupMessageReference = { id: string; senderUsername: string };

export interface GroupMessageRecord {
  id: string;
  groupId: string;
  senderUsername: string;
  kind: "text" | GroupMediaKind;
  activity?: { action: GroupActivityAction; target?: string };
  replyTo?: GroupMessageReference;
  mentions?: string[];
  reactions?: Partial<Record<GroupReaction, string[]>>;
  reactionRevision?: number;
  topicId?: string;
  text: string;
  at: number;
  readBy: string[];
  mediaId?: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
}

export interface GroupHistoryPage {
  group: GroupRecord;
  messages: GroupMessageRecord[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface GroupReadReceipt {
  groupId: string;
  username: string;
  messageIds: string[];
}

async function groupRequest<T>(
  path: string,
  sessionToken: string,
  method: "GET" | "POST" = "GET",
  body?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  if (!sessionToken) throw new Error("Authentication required");

  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal,
  });

  const result: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const error =
      result &&
      typeof result === "object" &&
      "error" in result &&
      typeof result.error === "string"
        ? result.error
        : `Group request failed (${response.status})`;

    const code = result && typeof result === "object" && "code" in result ? result.code : undefined;
    throw Object.assign(new Error(error), { code });
  }

  if (!result || typeof result !== "object") {
    throw new Error("Invalid group response");
  }

  return result as T;
}

export function getGroups(
  sessionToken: string,
  signal?: AbortSignal,
): Promise<{ groups: GroupRecord[] }> {
  return groupRequest("/api/groups", sessionToken, "GET", undefined, signal);
}

export function createGroup(
  sessionToken: string,
  name: string,
  members: string[],
): Promise<{ group: GroupRecord }> {
  return groupRequest("/api/groups", sessionToken, "POST", {
    name,
    members,
  });
}

export function getGroupMessages(
  sessionToken: string,
  groupId: string,
  before?: string,
  signal?: AbortSignal,
  topicId?: string,
): Promise<GroupHistoryPage> {
  const params = new URLSearchParams();
  if (before) params.set("before", before);
  if (topicId) params.set("topic", topicId);
  const query = params.size ? "?" + params : "";

  return groupRequest(
    `/api/groups/${encodeURIComponent(groupId)}/messages${query}`,
    sessionToken,
    "GET",
    undefined,
    signal,
  );
}

export function sendGroupMessage(
  sessionToken: string,
  groupId: string,
  id: string,
  text: string,
  replyTo?: GroupMessageReference,
  topicId?: string,
): Promise<{ message: GroupMessageRecord }> {
  return groupRequest(
    `/api/groups/${encodeURIComponent(groupId)}/messages`,
    sessionToken,
    "POST",
    { id, kind: "text", text, replyTo, topicId },
  );
}

export function changeGroupMessageInteraction(token: string, groupId: string, action: "react" | "pin" | "unpin",
  target: GroupMessageReference, reaction?: GroupReaction | null) {
  return groupRequest<{ message?: GroupMessageRecord; pinned?: GroupMessageReference | null }>(
    `/api/groups/${groupId}/interactions`, token, "POST", { action, target, reaction });
}

export function markGroupMessagesRead(
  sessionToken: string,
  groupId: string,
  messageIds: string[],
): Promise<GroupReadReceipt & { success: boolean }> {
  return groupRequest(
    `/api/groups/${encodeURIComponent(groupId)}/read`,
    sessionToken,
    "POST",
    { messageIds },
  );
}

export interface GroupEventMap {
  "group:updated": GroupRecord;
  "group:access-revoked": { groupId: string };
  "group:invited": undefined;
  "group:message": { message: GroupMessageRecord };
  "group:mention": { groupId: string };
  "group:read": GroupReadReceipt;
  connect: undefined;
}

const groupListeners = new Map<
  keyof GroupEventMap,
  Set<(data: unknown) => void>
>();

export function onGroupEvent<K extends keyof GroupEventMap>(
  event: K,
  callback: (data: GroupEventMap[K]) => void,
): () => void {
  const listener = (data: unknown) => {
    callback(data as GroupEventMap[K]);
  };

  const listeners =
    groupListeners.get(event) ?? new Set<(data: unknown) => void>();

  groupListeners.set(event, listeners);
  listeners.add(listener);

  const attachedSocket = socket;
  attachedSocket?.on(String(event), listener);

  return () => {
    listeners.delete(listener);
    attachedSocket?.off(String(event), listener);

    if (socket !== attachedSocket) {
      socket?.off(String(event), listener);
    }

    if (listeners.size === 0 && groupListeners.get(event) === listeners) {
      groupListeners.delete(event);
    }
  };
}

export interface GroupMediaRecord {
  mediaId: string;
  groupId: string;
  kind: GroupMediaKind;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

function groupMediaTypes(kind: GroupMediaKind): string[] {
  switch (kind) {
    case "image":
      return ["image/png", "image/jpeg", "image/gif", "image/webp"];
    case "video":
      return ["video/mp4", "video/webm"];
    case "voice":
      return ["audio/webm", "audio/mp4", "audio/ogg", "audio/wav"];
    case "file":
      return ["application/octet-stream"];
  }
}

export async function uploadGroupMedia(
  sessionToken: string,
  groupId: string,
  kind: GroupMediaKind,
  file: File,
  signal?: AbortSignal,
): Promise<GroupMediaRecord> {
  if (!sessionToken) throw new Error("Authentication required");
  if (!/^[a-f0-9]{24}$/.test(groupId)) {
    throw new Error("Invalid group ID");
  }

  const maxSize =
    (kind === "image" || kind === "voice" ? 5 : 25) * 1024 * 1024;

  if (!file.size || file.size > maxSize) {
    throw new Error(
      `Media must be between 1 byte and ${maxSize / 1024 / 1024} MB`,
    );
  }

  const formData = new FormData();
  formData.append("kind", kind);
  formData.append("file", file);

  const response = await fetch(
    `${API_URL}/api/groups/${encodeURIComponent(groupId)}/media`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: formData,
      signal,
    },
  );

  const result = await response.json().catch(() => null);

  if (!response.ok) {
    throw Object.assign(new Error(
      typeof result?.error === "string"
        ? result.error
        : `Media upload failed (${response.status})`,
    ), { code: result?.code });
  }

  if (
    !result ||
    typeof result.mediaId !== "string" ||
    !/^[a-f0-9]{24}$/.test(result.mediaId) ||
    result.groupId !== groupId ||
    result.kind !== kind ||
    typeof result.fileName !== "string" ||
    !groupMediaTypes(kind).includes(result.mimeType) ||
    !Number.isSafeInteger(result.fileSize) ||
    result.fileSize <= 0 ||
    result.fileSize > maxSize
  ) {
    throw new Error("Invalid media upload response");
  }

  return result;
}

export async function fetchGroupMedia(
  sessionToken: string,
  groupId: string,
  mediaId: string,
  kind: GroupMediaKind,
  signal?: AbortSignal,
): Promise<Blob> {
  if (!sessionToken) throw new Error("Authentication required");
  if (
    !/^[a-f0-9]{24}$/.test(groupId) ||
    !/^[a-f0-9]{24}$/.test(mediaId)
  ) {
    throw new Error("Invalid media details");
  }

  const response = await fetch(
    `${API_URL}/api/groups/${encodeURIComponent(groupId)}/media/${encodeURIComponent(mediaId)}`,
    {
      headers: { Authorization: `Bearer ${sessionToken}` },
      cache: "no-store",
      signal,
    },
  );

  if (!response.ok) {
    throw new Error(`Media load failed (${response.status})`);
  }

  const blob = await response.blob();
  const maxSize =
    (kind === "image" || kind === "voice" ? 5 : 25) * 1024 * 1024;

  if (
    !blob.size ||
    blob.size > maxSize ||
    !groupMediaTypes(kind).includes(blob.type)
  ) {
    throw new Error("Invalid media response");
  }

  return blob;
}

export function sendGroupMediaMessage(
  sessionToken: string,
  groupId: string,
  id: string,
  media: GroupMediaRecord,
  text = "",
  replyTo?: GroupMessageReference,
  topicId?: string,
): Promise<{ message: GroupMessageRecord }> {
  if (media.groupId !== groupId) {
    throw new Error("Media belongs to a different group");
  }

  return groupRequest(
    `/api/groups/${encodeURIComponent(groupId)}/messages`,
    sessionToken,
    "POST",
    {
      id,
      kind: media.kind,
      text,
      mediaId: media.mediaId,
      replyTo,
      topicId,
    },
  );
}

export interface GroupCallSnapshot {
  callId: string;
  groupId: string;
  groupName: string;
  hostUsername: string;
  kind: "voice" | "video";
  participants: string[];
  maxParticipants: number;
}

export interface GroupCallSignal {
  callId: string;
  from: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface GroupCallEventMap {
  "group-call:incoming": GroupCallSnapshot;
  "group-call:started": GroupCallSnapshot;
  "group-call:joined": GroupCallSnapshot;
  "group-call:participant-joined": GroupCallSnapshot & {
    username: string;
  };
  "group-call:participant-left": GroupCallSnapshot & {
    username: string;
    reason: string;
  };
  "group-call:signal": GroupCallSignal;
  "group-call:answered-elsewhere": { callId: string };
  "group-call:left": {
    callId: string;
    groupId: string;
    reason: string;
  };
  "group-call:ended": {
    callId: string;
    groupId: string;
    reason: string;
  };
  "group-call:error": {
    callId?: string;
    reason: string;
  };
  disconnect: string;
}

const groupCallListeners = new Map<
  keyof GroupCallEventMap,
  Set<(data: unknown) => void>
>();

export function onGroupCallEvent<K extends keyof GroupCallEventMap>(
  event: K,
  callback: (data: GroupCallEventMap[K]) => void,
): () => void {
  const listener = (data: unknown) => {
    callback(data as GroupCallEventMap[K]);
  };

  const listeners =
    groupCallListeners.get(event) ?? new Set<(data: unknown) => void>();

  groupCallListeners.set(event, listeners);
  listeners.add(listener);

  const attachedSocket = socket;
  attachedSocket?.on(String(event), listener);

  return () => {
    listeners.delete(listener);
    attachedSocket?.off(String(event), listener);

    if (socket !== attachedSocket) {
      socket?.off(String(event), listener);
    }

    if (
      listeners.size === 0 &&
      groupCallListeners.get(event) === listeners
    ) {
      groupCallListeners.delete(event);
    }
  };
}

interface GroupCallOutgoingEvents {
  "group-call:start": {
    callId: string;
    groupId: string;
    kind: "voice" | "video";
  };
  "group-call:join": { callId: string };
  "group-call:leave": { callId: string };
  "group-call:signal": {
    callId: string;
    to: string;
    description?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
  };
}

export function sendGroupCallEvent<K extends keyof GroupCallOutgoingEvents>(
  event: K,
  data: GroupCallOutgoingEvents[K],
): boolean {
  if (!socket?.connected) return false;
  socket.emit(event, data);
  return true;
}

export function formatPstnQuotaReset(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  }).format(timestamp) + " UTC";
}

export interface PreparedPstnCall {
  attemptId: string;
  phone: string;
  token: string;
  expiresAt: number;
  maxDurationSeconds: number;
  quotaResetsAt?: number;
}

export async function preparePstnCall(
  sessionToken: string,
  phone: string,
  requestId: string,
  signal?: AbortSignal,
): Promise<PreparedPstnCall> {
  if (!sessionToken) {
    throw new Error("Please sign in before making a phone call.");
  }

  const response = await fetch(`${API_URL}/api/calls/pstn/prepare`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ phone, requestId }),
    cache: "no-store",
    signal,
  });

  const data: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      data &&
      typeof data === "object" &&
      "error" in data &&
      typeof data.error === "string"
        ? data.error
        : "Unable to prepare the phone call.";
    const reset = data && typeof data === "object" && "quotaResetsAt" in data
      ? data.quotaResetsAt
      : undefined;
    throw new Error(typeof reset === "number" && Number.isSafeInteger(reset)
      ? `${message} Resets at ${formatPstnQuotaReset(reset)}.`
      : message);
  }

  if (!data || typeof data !== "object") {
    throw new Error("Invalid phone call response.");
  }

  const call = data as Record<string, unknown>;

  if (
    typeof call.attemptId !== "string" ||
    !/^oc_[a-f0-9]{32}$/.test(call.attemptId) ||
    typeof call.phone !== "string" ||
    normalizePstnPhone(call.phone) !== call.phone ||
    typeof call.token !== "string" ||
    call.token.length > 10000 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(call.token) ||
    typeof call.expiresAt !== "number" ||
    !Number.isSafeInteger(call.expiresAt) ||
    call.expiresAt <= Date.now() ||
    typeof call.maxDurationSeconds !== "number" ||
    !Number.isInteger(call.maxDurationSeconds) ||
    call.maxDurationSeconds < 1 ||
    call.maxDurationSeconds > 120
  ) {
    throw new Error("Invalid phone call response.");
  }

  return {
    attemptId: call.attemptId,
    phone: call.phone,
    token: call.token,
    expiresAt: call.expiresAt,
    maxDurationSeconds: call.maxDurationSeconds,
    quotaResetsAt: typeof call.quotaResetsAt === "number" && Number.isSafeInteger(call.quotaResetsAt)
      ? call.quotaResetsAt
      : undefined,
  };
}

export interface InvoiceDraftStateRecord {
  blob: Record<string, unknown> | null;
  revision: number;
}

export async function getInvoiceDraftState(
  sessionToken: string,
  signal?: AbortSignal,
  accountScoped = false,
): Promise<InvoiceDraftStateRecord> {
  if (!sessionToken.trim()) {
    throw new Error("An authenticated session is required");
  }

  const response = await fetch(
    `${API_URL}/api/state/connect.invoice-drafts`,
    {
      headers: {
        Authorization: `Bearer ${sessionToken}`,
      },
      cache: "no-store",
      signal,
    },
  );

  if (!response.ok) {
    throw new Error(
      `Draft load failed (${response.status})`,
    );
  }

  const payload: unknown = await response.json();

  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw new Error("Invalid draft state response");
  }

  const record = payload as Record<string, unknown>;
  if (accountScoped && (record.legacyHistory as { code?: string } | undefined)?.code !== "ACCOUNT_MIGRATION_REQUIRED") {
    throw new Error("ACCOUNT_MIGRATION_REQUIRED");
  }
  const revision = record.revision;
  const blob = record.blob;

  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  ) {
    throw new Error("Invalid draft state revision");
  }

  if (blob === null && revision === 0) {
    return { blob: null, revision: 0 };
  }

  if (
    revision === 0 ||
    !blob ||
    typeof blob !== "object" ||
    Array.isArray(blob)
  ) {
    throw new Error("Invalid stored draft state");
  }

  return {
    blob: blob as Record<string, unknown>,
    revision,
  };
}

export class InvoiceDraftConflictError extends Error {
  constructor() {
    super("Drafts changed. Reload before saving.");
    this.name = "InvoiceDraftConflictError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export async function saveInvoiceDraftState(
  blob: Record<string, unknown>,
  expectedRevision: number,
  sessionToken: string,
  signal?: AbortSignal,
): Promise<number> {
  if (!sessionToken.trim()) {
    throw new Error("An authenticated session is required");
  }

  if (
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    expectedRevision >= Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("Invalid expected draft revision");
  }

  const response = await fetch(
    `${API_URL}/api/state/connect.invoice-drafts`,
    {
      method: "PUT",
      signal,
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        blob,
        expectedRevision,
      }),
    },
  );

  if (response.status === 409) {
    throw new InvoiceDraftConflictError();
  }

  if (response.status !== 200) {
    throw new Error(
      `Draft save failed (${response.status})`,
    );
  }

  const payload: unknown = await response.json();

  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw new Error("Invalid draft save response");
  }

  const revision = (
    payload as Record<string, unknown>
  ).revision;

  if (
    typeof revision !== "number" ||
    revision !== expectedRevision + 1
  ) {
    throw new Error("Unexpected saved draft revision");
  }

  return revision;
}

export async function requestPrivateData(
  sessionToken: string, signal: AbortSignal, path: "/contacts" | "/profile" | "/contact-requests" | `/contact-requests/${string}`,
  method: "GET" | "PUT" | "POST" = "GET", body?: Record<string, unknown>,
): Promise<{ profile?: unknown; contacts?: unknown; requests?: unknown; state?: string }> {
  const response = await fetch(API_URL + "/api" + path, {
    method, signal, cache: "no-store",
    headers: { Authorization: "Bearer " + sessionToken, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "Private data request failed.");
  if (method !== "POST" && data?.legacyHistory?.code !== "ACCOUNT_MIGRATION_REQUIRED") {
    throw new Error("ACCOUNT_MIGRATION_REQUIRED");
  }
  return data;
}
