// Check Stellar public StrKey version, canonical base32 length and CRC16-XModem locally.
function validPublicAddress(value) {
  if (typeof value !== "string" || !/^G[A-Z2-7]{55}$/.test(value)) return false;
  const bytes = [];
  let bits = 0, buffer = 0;
  for (const char of value) {
    buffer = (buffer << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 255);
    }
  }
  let crc = 0;
  for (const byte of bytes.slice(0, 33)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 32768 ? 0x1021 : 0)) & 65535;
  }
  return bytes[0] === 48 && crc === (bytes[33] | bytes[34] << 8);
}

// Only the new access token leaves the browser as a credential.
export async function freshRegistration(pi, expectedUid, verify, submit, pending) {
  console.info("A2U registration authentication requested");
  const { accessToken, user } = await pi.authenticate(["username", "payments", "wallet_address"], pending);
  if (!accessToken) return { state: "wallet_authorization_missing" };
  if (!expectedUid || user?.uid !== expectedUid) return { state: "identity_mismatch" };
  const address = user.wallet_address;
  const sdkWalletPresence = address === undefined ? "missing" : address === null ? "null" :
    address === "" ? "empty" : validPublicAddress(address) ? "present" : "invalid";
  console.info("A2U registration SDK wallet", sdkWalletPresence);
  const { sessionToken, walletDigest } = await verify(accessToken);
  let walletMismatch;
  if (sdkWalletPresence === "present" && walletDigest) {
    const bytes = new TextEncoder().encode(sessionToken + address);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    walletMismatch = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") !== walletDigest;
  }
  const state = await submit(sessionToken, { accessToken, sdkWalletPresence, walletMismatch });
  return { state, accessToken };
}

export async function onceAtATime(lock, task) {
  if (lock.current) return;
  lock.current = true;
  try { await task(); } finally { lock.current = false; }
}
