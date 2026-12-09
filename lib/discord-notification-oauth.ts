import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";

const API = "https://discord.com/api/v10";

function config() {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  const redirectUri = process.env.DISCORD_NOTIFICATION_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) throw new Error("Discord notification OAuth is not configured");
  const url = new URL(redirectUri);
  if (url.protocol !== "https:" || url.pathname !== "/api/discord/webhook/callback" || url.username || url.password || url.search || url.hash) throw new Error("Invalid callback configuration");
  return { clientId, clientSecret, redirectUri };
}

export function createOAuthState() {
  return randomBytes(32).toString("base64url");
}

export function matchesOAuthState(expected: string, received: string) {
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === 43 && a.length === b.length && timingSafeEqual(a, b);
}

export function notificationAuthorizeUrl(state: string) {
  const { clientId, redirectUri } = config();
  const url = new URL("https://discord.com/oauth2/authorize");
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: "code",
    scope: "identify guilds webhook.incoming", state, prompt: "consent",
  }).toString();
  return url.toString();
}

export async function exchangeNotificationCode(code: string): Promise<unknown> {
  const { clientId, clientSecret, redirectUri } = config();
  const response = await fetch(API + "/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret,
      redirect_uri: redirectUri, grant_type: "authorization_code", code }),
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Discord OAuth exchange failed");
  return response.json();
}

export async function discordIdentity(accessToken: string): Promise<unknown> {
  return discordGet("/users/@me", accessToken);
}

export async function discordGuilds(accessToken: string): Promise<unknown> {
  return discordGet("/users/@me/guilds?limit=200", accessToken);
}

async function discordGet(path: string, accessToken: string): Promise<unknown> {
  const response = await fetch(API + path, {
    headers: { Authorization: "Bearer " + accessToken },
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Discord authorization check failed");
  return response.json();
}
