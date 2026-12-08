import { productionPiNetOrigin } from "../production-origins.mjs";

const parameter = "pi-card";

export function readPiCard(search: string): string | null {
  const values = new URLSearchParams(search).getAll(parameter);
  const username = values[0];
  return values.length === 1 && validUsername(username) ? username : null;
}

export function piCardUrl(username: string): string | null {
  if (!validUsername(username)) return null;
  const url = new URL(productionPiNetOrigin);
  url.searchParams.set(parameter, username);
  return url.href;
}

function validUsername(username: string | undefined): username is string {
  return typeof username === "string" && /^[a-z0-9._-]{1,32}$/i.test(username);
}
