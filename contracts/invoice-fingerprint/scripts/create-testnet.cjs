const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");

const address = "GCB27XVH7EXOCGMSF3TRBBN3CH6VLH77ZBNMPT2R37O7FHIGWDE7QIWO";
const networkPassphrase = "Pi Testnet";
const wasmHash = "2778fdc1ad35b23fd5d12bd7b723e0270643c89b0273324a33c5cf0cc691193d";
const maxFee = 1000000n;
const salt = createHash("sha256").update("oneconnect-invoice-fingerprint:testnet:v1").digest();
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
  const { Account, Address, Keypair, Operation, StrKey, TransactionBuilder, rpc, xdr } = require(sdkPath);
  const issuer = new Address(address);
  const preimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({ address: issuer.toScAddress(), salt }),
  );
  const contractId = StrKey.encodeContract(createHash("sha256").update(
    xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
      networkId: createHash("sha256").update(networkPassphrase).digest(),
      contractIdPreimage: preimage,
    })).toXDR(),
  ).digest());
  console.log(`Expected contract ID: ${contractId}`);

  const network = await callRpc("getNetwork");
  if (network.passphrase !== networkPassphrase) throw new Error("Unexpected network passphrase.");

  const response = await fetch(`https://api.testnet.minepi.com/accounts/${address}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("The funding account could not be loaded from Pi Testnet.");
  const account = await response.json();
  const unsigned = new TransactionBuilder(new Account(address, account.sequence), {
    fee: "100000", networkPassphrase,
  }).addOperation(Operation.createCustomContract({
    address: issuer, wasmHash: Buffer.from(wasmHash, "hex"), salt, constructorArgs: [issuer.toScVal()],
  })).setTimeout(120).build();

  const simulation = rpc.parseRawSimulation(await callRpc("simulateTransaction", { transaction: unsigned.toXDR() }));
  if (!rpc.Api.isSimulationSuccess(simulation)) throw new Error("Pi Testnet did not accept the contract creation simulation.");
  const transaction = rpc.assembleTransaction(unsigned, simulation).build();
  console.log(`Simulated maximum fee: ${(Number(transaction.fee) / 1e7).toFixed(7)} Test-Pi`);
  if (mode === "--simulate") return;
  if (BigInt(transaction.fee) > maxFee) throw new Error("Contract creation fee exceeds the limit of 0.1 Test-Pi.");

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
      console.log(`Contract ID: ${contractId}`);
      return;
    }
    if (receipt.status === "FAILED") throw new Error("Pi Testnet recorded contract creation as failed.");
    await delay(3500);
  }
  throw new Error("Confirmation is still pending. Check the transaction ID before retrying.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
