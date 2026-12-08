import { Address, StrKey, xdr } from "@stellar/stellar-sdk";

export function createInvoiceTestnetLookup(contractId, fetchRpc = fetch) {
  if (!StrKey.isValidContract(contractId)) throw new Error("Invalid Pi Testnet invoice contract ID");
  const contract = new Address(contractId).toScAddress();

  return async (fingerprint) => {
    if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error("Invalid invoice fingerprint");
    const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract,
      key: xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("Fingerprint"),
        xdr.ScVal.scvBytes(Buffer.from(fingerprint, "hex")),
      ]),
      durability: xdr.ContractDataDurability.persistent(),
    })).toXDR("base64");

    try {
      const response = await fetchRpc("https://rpc.testnet.minepi.com", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [key] } }),
        signal: AbortSignal.timeout(6000),
      });
      const { result } = await response.json();
      if (!response.ok || !Number.isSafeInteger(result?.latestLedger) ||
          (result.entries !== undefined && !Array.isArray(result.entries))) throw new Error("Invalid ledger response");
      const entry = result.entries?.[0];
      if (!entry) return { network: "pi-testnet", status: "unconfirmed" };
      if (result.entries.length !== 1 || entry.key !== key) throw new Error("Unexpected ledger key");
      const value = xdr.LedgerEntryData.fromXDR(entry.xdr, "base64").contractData().val();
      if (value.switch() !== xdr.ScValType.scvU32()) throw new Error("Unexpected invoice proof value");
      const ledger = value.u32();
      if (ledger < 1 || ledger > result.latestLedger) throw new Error("Invalid invoice proof ledger");
      return { network: "pi-testnet", status: "confirmed", ledger };
    } catch {
      return { network: "pi-testnet", status: "unavailable" };
    }
  };
}
