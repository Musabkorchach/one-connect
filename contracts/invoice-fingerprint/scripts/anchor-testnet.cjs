const { readFileSync } = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");

const address = "GCB27XVH7EXOCGMSF3TRBBN3CH6VLH77ZBNMPT2R37O7FHIGWDE7QIWO";
const networkPassphrase = "Pi Testnet";
const contractId = "CBTIDYK2HPNOXSTVAZDVD2HRIM2UCPGQOBASVD7UR57CYPQLNXBPGF3R";
const fingerprint = "a7a3db0f7aaa469b0c2270f2fa9e25e811e0407732af180188dc14c42c038c00";
const creationHash = "9b55705bd2ff1ae2d6f746d78ced11610edf8d596c9566ffb771822bd8af1696";
const maxFee = 1000000n;
const [sdkPath, mode] = process.argv.slice(2);

async function callRpc(method, params = {}) {
  const response = await fetch("https://rpc.testnet.minepi.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok || result.error || !result.result) throw new Error(`Pi Testnet RPC failed: ${method}`);
  return result.result;
}

async function main() {
  if (!["--simulate", "--submit"].includes(mode)) throw new Error("Specify --simulate or --submit.");
  const { Account, Contract, Keypair, TransactionBuilder, rpc, xdr, scValToNative } = require(sdkPath);
  const contract = new Contract(contractId);
  const digest = xdr.ScVal.scvBytes(Buffer.from(fingerprint, "hex"));
  const network = await callRpc("getNetwork");
  if (network.passphrase !== networkPassphrase) throw new Error("Unexpected network passphrase.");

  const created = await callRpc("getTransaction", { hash: creationHash });
  if (created.status !== "SUCCESS") throw new Error("Contract creation is not confirmed.");

  async function simulate(method) {
    const response = await fetch(`https://api.testnet.minepi.com/accounts/${address}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error("The funding account could not be loaded from Pi Testnet.");
    const account = await response.json();
    const unsigned = new TransactionBuilder(new Account(address, account.sequence), {
      fee: "100000", networkPassphrase,
    }).addOperation(contract.call(method, digest)).setTimeout(120).build();
    const simulation = rpc.parseRawSimulation(await callRpc("simulateTransaction", { transaction: unsigned.toXDR() }));
    if (!rpc.Api.isSimulationSuccess(simulation)) throw new Error(`Pi Testnet rejected the ${method} simulation.`);
    return { unsigned, simulation };
  }

  async function lookup() {
    const { simulation } = await simulate("lookup");
    return scValToNative(simulation.result.retval);
  }

  const previous = await lookup();
  if (previous != null) {
    console.log(`Verified first ledger: ${previous}`);
    console.log(`Fingerprint: ${fingerprint}`);
    return;
  }
  const { unsigned, simulation } = await simulate("anchor");
  const transaction = rpc.assembleTransaction(unsigned, simulation).build();
  console.log(`Simulated maximum fee: ${(Number(transaction.fee) / 1e7).toFixed(7)} Test-Pi`);
  if (mode === "--simulate") return;
  if (BigInt(transaction.fee) > maxFee) throw new Error("Fingerprint anchoring fee exceeds the limit of 0.1 Test-Pi.");

  const input = readFileSync(0);
  let signer;
  try {
    signer = Keypair.fromSecret(input.toString("utf8").trim());
  } catch {
    throw new Error("The test signing key is invalid.");
  } finally {
    input.fill(0);
  }
  if (signer.publicKey() !== address) throw new Error("The signing key does not match the verified test account.");

  transaction.sign(signer);
  const hash = transaction.hash().toString("hex");
  console.log(`Transaction ID: ${hash}`);
  const result = await callRpc("sendTransaction", { transaction: transaction.toXDR() });
  if (!["PENDING", "DUPLICATE"].includes(result.status)) {
    throw new Error(`Submission status: ${result.status}. Check the transaction ID before retrying.`);
  }

  for (let attempt = 0; attempt < 15; attempt++) {
    const receipt = await callRpc("getTransaction", { hash });
    if (receipt.status === "SUCCESS") {
      const ledger = await lookup();
      if (ledger == null) throw new Error("The transaction succeeded but the fingerprint has not been verified by lookup.");
      console.log(`Verified first ledger: ${ledger}`);
      console.log(`Fingerprint: ${fingerprint}`);
      return;
    }
    if (receipt.status === "FAILED") throw new Error("Pi Testnet recorded fingerprint anchoring as failed.");
    await delay(3500);
  }
  throw new Error("Confirmation is still pending. Check the transaction ID before retrying.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
