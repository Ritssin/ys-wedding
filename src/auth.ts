export type Role = "guest" | "admin";

export interface Session {
  role: Role;
  exp: number;
}

const COOKIE = "ys_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 90;
const MAX_CODE_LENGTH = 128;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/") + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Hash both sides so the comparison does not leak length or contents. */
export async function secretsMatch(provided: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (left: ArrayBuffer, right: ArrayBuffer) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(providedHash, expectedHash);
  }
  const left = new Uint8Array(providedHash);
  const right = new Uint8Array(expectedHash);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

export async function roleForCode(
  code: string,
  guestCode: string,
  adminCode: string,
): Promise<Role | null> {
  const trimmed = code.trim();
  if (!guestCode || !adminCode) return null;
  if (trimmed.length === 0 || trimmed.length > MAX_CODE_LENGTH) return null;
  const [admin, guest] = await Promise.all([
    secretsMatch(trimmed, adminCode),
    secretsMatch(trimmed, guestCode),
  ]);
  if (admin) return "admin";
  if (guest) return "guest";
  return null;
}

async function sign(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return bytesToBase64Url(new Uint8Array(signature));
}

export async function mintSessionToken(role: Role, adminCode: string, now = Date.now()): Promise<string> {
  const payload = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({ r: role, e: Math.floor(now / 1000) + SESSION_TTL_SECONDS }),
    ),
  );
  const signature = await sign(adminCode, payload);
  return `${payload}.${signature}`;
}

export function sessionCookie(token: string, secure: boolean, maxAge = SESSION_TTL_SECONDS): string {
  const parts = [
    `${COOKIE}=${token}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(secure: boolean): string {
  return sessionCookie("", secure, 0);
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const key = part.slice(0, separator).trim();
    if (key !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return null;
}

export async function readSession(request: Request, adminCode: string, now = Date.now()): Promise<Session | null> {
  if (!adminCode) return null;
  const token = readCookie(request, COOKIE);
  if (!token || token.length > 512) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || token.lastIndexOf(".") !== dot) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = await sign(adminCode, payload);
  if (!(await secretsMatch(signature, expected))) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payload)));
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as { r?: unknown; e?: unknown };
    if (record.r !== "guest" && record.r !== "admin") return null;
    if (typeof record.e !== "number" || !Number.isFinite(record.e)) return null;
    if (record.e * 1000 <= now) return null;
    return { role: record.r, exp: record.e };
  } catch {
    return null;
  }
}
