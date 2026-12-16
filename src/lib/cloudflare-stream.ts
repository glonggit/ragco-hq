import "server-only";
import { createSign } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

// Cloudflare Stream: webinar video hosting. Server-only; the API token never
// reaches the browser. Videos are uploaded with "require signed URLs", so they
// play only through short-lived links the portal signs for signed-in members.
//
// Vercel environment variables (Settings → Environment Variables):
//   CLOUDFLARE_ACCOUNT_ID         – Account ID from the Cloudflare dashboard
//   CLOUDFLARE_STREAM_API_TOKEN   – API token with "Stream: Edit" (sensitive)
// The signing key (for making playback links without calling Cloudflare each
// time) is created from Admin → Import → Webinars and kept in the database,
// readable only by the server. Until then, links come from Cloudflare's API and
// list pages show no previews.

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
const API_TOKEN = process.env.CLOUDFLARE_STREAM_API_TOKEN ?? "";
const SIGNING_SETTING = "cloudflare_stream_signing_key";

/** Longest recording expected; Cloudflare reserves this much storage until the upload finishes. */
const MAX_DURATION_SECONDS = 3 * 60 * 60;
const LINK_HOURS = 4;

export function streamConfigured() {
  return Boolean(ACCOUNT_ID && API_TOKEN);
}
type SigningKey = { id: string; pem: string };
let cachedKey: { key: SigningKey | null; at: number } | null = null;

/** The account's signing key, if one was set up (cached for 5 minutes). */
export async function signingKey(): Promise<SigningKey | null> {
  if (cachedKey && Date.now() - cachedKey.at < 5 * 60_000) return cachedKey.key;
  const { data } = await createAdminClient().rpc("get_private_setting", { p_key: SIGNING_SETTING });
  let key: SigningKey | null = null;
  try {
    const parsed = data ? (JSON.parse(data as string) as SigningKey) : null;
    if (parsed?.id && parsed?.pem) key = parsed;
  } catch {
    key = null;
  }
  cachedKey = { key, at: Date.now() };
  return key;
}

const api = (path: string) => `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/stream${path}`;

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!streamConfigured()) throw new Error("Cloudflare Stream isn't connected yet.");
  const res = await fetch(api(path), {
    ...init,
    headers: { Authorization: `Bearer ${API_TOKEN}`, ...(init.headers ?? {}) },
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as { success?: boolean; result?: T; errors?: { message: string }[] } | null;
  if (!res.ok || !body?.success) {
    throw new Error(`Cloudflare: ${body?.errors?.map((e) => e.message).join("; ") || `${res.status} ${res.statusText}`}`);
  }
  return body.result as T;
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/**
 * A one-time, resumable (tus) upload slot. The admin's browser sends the file
 * straight to Cloudflare, so large recordings never pass through the portal.
 */
export async function createUpload(sizeBytes: number, name: string): Promise<{ uid: string; uploadUrl: string }> {
  if (!streamConfigured()) throw new Error("Cloudflare Stream isn't connected yet.");
  const metadata = [`name ${b64(name.slice(0, 200))}`, "requiresignedurls", `maxDurationSeconds ${b64(String(MAX_DURATION_SECONDS))}`].join(",");
  const res = await fetch(api("?direct_user=true"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(sizeBytes),
      "Upload-Metadata": metadata,
    },
    cache: "no-store",
  });
  const uploadUrl = res.headers.get("location");
  if (!res.ok || !uploadUrl) {
    const text = await res.text().catch(() => "");
    throw new Error(`Cloudflare didn't accept the upload (${res.status}). ${text.slice(0, 200)}`);
  }
  // The video id comes back in a header; the upload URL ends with it too.
  const uid = res.headers.get("stream-media-id") ?? new URL(uploadUrl).pathname.split("/").filter(Boolean).at(-1) ?? "";
  if (!/^[a-f0-9]{32}$/i.test(uid)) throw new Error("Cloudflare didn't return a video id.");
  return { uid, uploadUrl };
}

export type StreamVideo = {
  state: "uploading" | "processing" | "ready" | "failed";
  durationSeconds: number | null;
  host: string | null;
  message: string | null;
};

/** Where a video is after upload: still encoding, ready, or failed. */
export async function getVideo(uid: string): Promise<StreamVideo> {
  const v = await call<{
    readyToStream: boolean;
    duration: number;
    status?: { state?: string; errorReasonText?: string };
    playback?: { hls?: string };
    preview?: string;
  }>(`/${encodeURIComponent(uid)}`);
  const state = v.status?.state ?? "";
  const link = v.playback?.hls || v.preview || "";
  return {
    state: v.readyToStream ? "ready" : state === "error" ? "failed" : state === "pendingupload" ? "uploading" : "processing",
    durationSeconds: v.duration > 0 ? Math.round(v.duration) : null,
    host: link ? new URL(link).host : null,
    message: v.status?.errorReasonText || null,
  };
}

export async function deleteVideo(uid: string) {
  await call(`/${encodeURIComponent(uid)}`, { method: "DELETE" }).catch(() => undefined);
}

/** Signs a playback token locally (RS256), as Cloudflare's signing-key docs describe. */
export function signLocally(key: SigningKey, uid: string, expiresAt: number) {
  const header = b64url(JSON.stringify({ alg: "RS256", kid: key.id }));
  const payload = b64url(JSON.stringify({ sub: uid, kid: key.id, exp: expiresAt }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  const pem = Buffer.from(key.pem, "base64").toString("utf8");
  return `${header}.${payload}.${b64url(signer.sign(pem))}`;
}

/**
 * A playback token valid for a few hours. Call only after an RLS-checked query
 * has confirmed the viewer may watch this webinar.
 */
export async function playbackToken(uid: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + LINK_HOURS * 3600;
  const key = await signingKey();
  if (key) return signLocally(key, uid, exp);
  const result = await call<{ token: string }>(`/${encodeURIComponent(uid)}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exp }),
  });
  return result.token;
}

export const playerUrl = (host: string, token: string) => `https://${host}/${token}/iframe?preload=metadata`;
export const thumbnailUrl = (host: string, token: string) => `https://${host}/${token}/thumbnails/thumbnail.jpg?time=30s&height=360`;

/** Creates a signing key on the account and keeps it server-side. Ragco admins only (checked by the caller). */
export async function setUpSigningKey() {
  const key = await call<SigningKey>("/keys", { method: "POST" });
  const { error } = await createAdminClient().rpc("set_private_setting", {
    p_key: SIGNING_SETTING,
    p_value: JSON.stringify({ id: key.id, pem: key.pem }),
  });
  if (error) throw new Error(error.message);
  cachedKey = null;
}
