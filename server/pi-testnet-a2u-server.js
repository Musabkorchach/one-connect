import "dotenv/config";
import { once } from "node:events";
import { MongoClient } from "mongodb";
import { a2uConsentSettings } from "./pi-testnet-a2u-consent.js";
import { createA2uConsentApp } from "./pi-testnet-a2u-app.js";

let mongo;
let server;
try {
  const settings = a2uConsentSettings(process.env);
  if (!settings) throw new Error("The A2U consent Testnet deployment mode is required.");

  mongo = new MongoClient(settings.uri);
  if (mongo.options.dbName !== settings.database) {
    throw new Error("The A2U consent URI must name its dedicated Testnet database.");
  }
  await mongo.connect();
  const app = createA2uConsentApp({ settings, db: mongo.db(settings.database) });
  server = app.listen(process.env.PORT || 3001);
  await once(server, "listening");
  console.log("A2U consent Testnet API listening");
} catch {
  process.exitCode = 1;
  console.error("A2U consent Testnet API failed to start.");
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  if (mongo) await mongo.close().catch(() => {});
}
