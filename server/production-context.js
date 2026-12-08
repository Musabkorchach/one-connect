import { productionHostingOrigin, productionPiNetOrigin } from "../lib/production-origins.mjs";

export function productionSettings(env) {
  if (env.ONECONNECT_DEPLOYMENT !== "production") return null;
  const { ONECONNECT_PRODUCTION_MONGODB_URI: mongoUri, ONECONNECT_PRODUCTION_ORIGIN: origin } = env;
  if (!mongoUri || mongoUri === env.MONGODB_URI) {
    throw new Error("Production requires a dedicated MongoDB connection.");
  }
  if (!origin || origin !== new URL(origin).origin || !origin.startsWith("https://")) {
    throw new Error("Production requires a dedicated HTTPS frontend origin.");
  }
  const verifiedOrigins = [productionHostingOrigin, productionPiNetOrigin];
  const origins = verifiedOrigins.includes(origin) ? verifiedOrigins : [origin];
  return { mongoUri, origin, origins, database: "oneconnect_production" };
}

// Production exposes these account routes by default.
const accountRoutes = [
  ["GET", /^\/health$/],
  ["POST", /^\/api\/auth\/(verify|logout)$/],
  ["POST", /^\/api\/account\/deletion\/(challenge|confirm)$/],
  ["GET", /^\/api\/calls\/(ice-servers|history)$/],
  ["GET,PUT", /^\/api\/profile$/],
  ["GET,POST", /^\/api\/contacts$/],
  ["GET,POST", /^\/api\/contact-requests$/],
  ["GET", /^\/api\/contact-requests\/peer\/[a-z0-9._-]{1,32}$/i],
  ["POST", /^\/api\/contact-requests\/[a-f0-9]{24}\/respond$/i],
  ["GET,PUT", /^\/api\/state\/connect\.(profile|contacts|calls|emails|invoice-drafts)$/],
  ["GET", /^\/api\/invoices$/],
  ["GET,PATCH", /^\/api\/invoices\/INV-[0-9a-f]{20}$/i],
  ["GET", /^\/api\/invoices\/verify\/INV-[0-9a-f]{20}$/i],
  ["POST", /^\/api\/invoices\/(issue|shared)$/],
  ["GET,POST", /^\/api\/chat\/conversations$/],
  ["GET", /^\/api\/chat\/conversations\/[a-f\d]{64}$/i],
  ["POST", /^\/api\/chat\/(attachments|images)$/],
  ["GET", /^\/api\/chat\/(attachments|images)\/[a-f\d]{24}$/i],
  ["DELETE", /^\/api\/chat\/messages\/[^/]+\/[^/]+$/],
  ["GET,POST", /^\/api\/groups$/],
  ["GET", /^\/api\/groups\/invitations$/],
  ["GET,POST", /^\/api\/groups\/[a-f\d]{24}\/messages$/i],
  ["POST", /^\/api\/groups\/[a-f\d]{24}\/(read|leave|invitations|media)$/i],
  ["POST", /^\/api\/groups\/[a-f\d]{24}\/invitations\/(accept|decline)$/i],
  ["DELETE", /^\/api\/groups\/[a-f\d]{24}\/(members|invitations)\/[^/]+$/i],
  ["POST", /^\/api\/groups\/[a-f\d]{24}\/ownership-offers(?:\/[a-f\d]{24}\/(accept|decline))?$/i],
  ["GET", /^\/api\/groups\/[a-f\d]{24}\/media\/[a-f\d]{24}$/i],
  ["GET", /^\/api\/emails$/],
  ["POST", /^\/api\/emails\/(internal|attachments)$/],
  ["GET", /^\/api\/emails\/[^/]+\/attachment$/],
  ["PATCH", /^\/api\/emails\/[^/]+\/read$/],
  ["DELETE", /^\/api\/emails\/[^/]+$/],
];

export const mailgunInboundPath = "/api/emails/external/inbound";

export function restrictProductionRoutes(req, res, next, externalEmailEnabled = false) {
  const method = req.method === "HEAD" ? "GET" : req.method;
  const externalEmailRoute = externalEmailEnabled && method === "POST" &&
    (req.path === "/api/emails/external" || req.path === mailgunInboundPath);
  if (externalEmailRoute || accountRoutes.some(([methods, route]) => methods.split(",").includes(method) && route.test(req.path))) {
    next();
  } else {
    res.sendStatus(404);
  }
}
