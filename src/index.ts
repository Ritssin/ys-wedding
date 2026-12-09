import {
  clearSessionCookie,
  mintSessionToken,
  readSession,
  roleForCode,
  sessionCookie,
  type Role,
  type Session,
} from "./auth";
import { FUNCTIONS, isFunctionId, suggestedFunctionId } from "./functions";
import { FEATURED_LIMIT, nextLike, parseVibrancy } from "./gallery";
import { errorJson, HttpError, json } from "./http";
import { detectImage } from "./images";

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const MAX_THUMB_BYTES = 2 * 1024 * 1024;
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const PAGE_SIZE = 40;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const HTML_CSP = [
  "default-src 'self'",
  "img-src 'self' blob: data:",
  "style-src 'self'",
  "font-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

interface PhotoRow {
  id: string;
  function_id: string;
  uploader: string | null;
  content_type: string;
  width: number | null;
  height: number | null;
  has_thumb: number;
  created_at: number;
  vibrancy: number;
  like_count: number;
  pinned: number;
  liked: number;
}

function albumConfigured(env: Env): boolean {
  return Boolean(env.GUEST_CODE && env.ADMIN_CODE);
}

function secureRequest(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

async function requireSession(request: Request, env: Env): Promise<Session> {
  if (!albumConfigured(env)) {
    throw new HttpError(503, "The album isn't open yet.");
  }
  const session = await readSession(request, env.ADMIN_CODE);
  if (!session) throw new HttpError(401, "Enter the guest code to open the album.");
  return session;
}

function publicFunctions() {
  return FUNCTIONS.map(({ id, label, when, venue }) => ({ id, label, when, venue }));
}

async function handleAuth(request: Request, env: Env): Promise<Response> {
  if (!albumConfigured(env)) throw new HttpError(503, "The album isn't open yet.");
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > 2048) throw new HttpError(413, "That request is too large.");
  const text = await request.text();
  if (text.length > 2048) throw new HttpError(413, "That request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "The request could not be read.");
  }
  const code = body && typeof body === "object" && "code" in body ? (body as { code?: unknown }).code : "";
  if (typeof code !== "string") throw new HttpError(400, "Enter the guest code.");
  const role = await roleForCode(code, env.GUEST_CODE, env.ADMIN_CODE);
  if (!role) {
    console.log(JSON.stringify({ message: "auth_failed" }));
    throw new HttpError(401, "That code isn't recognised.");
  }
  const token = await mintSessionToken(role, env.ADMIN_CODE);
  console.log(JSON.stringify({ message: "auth_ok", role }));
  return json(
    { ok: true, role },
    200,
    { "Set-Cookie": sessionCookie(token, secureRequest(request)) },
  );
}

function handleLogout(request: Request): Response {
  return json({ ok: true }, 200, {
    "Set-Cookie": clearSessionCookie(secureRequest(request)),
  });
}

async function handleSession(request: Request, env: Env): Promise<Response> {
  if (!albumConfigured(env)) {
    return json({ authenticated: false, configured: false });
  }
  const session = await readSession(request, env.ADMIN_CODE);
  if (!session) return json({ authenticated: false, configured: true });
  return json({
    authenticated: true,
    configured: true,
    role: session.role,
    functions: publicFunctions(),
    suggested: suggestedFunctionId(new Date()),
  });
}

const PHOTO_COLUMNS = `p.id, p.function_id, p.uploader, p.content_type, p.width, p.height,
  p.has_thumb, p.created_at, p.vibrancy, p.like_count, p.pinned,
  CASE WHEN l.device_id IS NOT NULL THEN 1 ELSE 0 END AS liked`;

function photoJson(row: PhotoRow) {
  return {
    id: row.id,
    functionId: row.function_id,
    uploader: row.uploader,
    contentType: row.content_type,
    width: row.width,
    height: row.height,
    hasThumb: row.has_thumb === 1,
    createdAt: row.created_at,
    vibrancy: Number(row.vibrancy),
    likeCount: Number(row.like_count) || 0,
    pinned: row.pinned === 1,
    liked: row.liked === 1,
  };
}

function deviceIdFrom(value: string | null): string {
  if (!value || !UUID.test(value)) return "";
  return value.toLowerCase();
}

async function listPhotos(url: URL, env: Env): Promise<Response> {
  const functionId = url.searchParams.get("function") ?? "";
  if (!isFunctionId(functionId)) throw new HttpError(400, "Choose a celebration to view.");
  const cursor = decodeCursor(url.searchParams.get("cursor"));
  const deviceId = deviceIdFrom(url.searchParams.get("device"));
  const rows = await env.DB.prepare(
    `SELECT ${PHOTO_COLUMNS}
     FROM photos p
     LEFT JOIN likes l ON l.photo_id = p.id AND l.device_id = ?6
     WHERE p.function_id = ?1
       AND (?2 = 0 OR p.created_at < ?3 OR (p.created_at = ?3 AND p.id < ?4))
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT ?5`,
  )
    .bind(functionId, cursor ? 1 : 0, cursor?.createdAt ?? 0, cursor?.id ?? "", PAGE_SIZE + 1, deviceId)
    .all<PhotoRow>();
  const page = rows.results.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  const nextCursor = rows.results.length > PAGE_SIZE && last ? `${last.created_at}_${last.id}` : null;
  return json({ photos: page.map(photoJson), nextCursor });
}

async function photoCounts(env: Env): Promise<Response> {
  const result = await env.DB.prepare(
    "SELECT function_id, COUNT(*) AS n FROM photos GROUP BY function_id",
  ).all<{ function_id: string; n: number }>();
  const counts: Record<string, number> = {};
  for (const item of FUNCTIONS) counts[item.id] = 0;
  for (const row of result.results) {
    if (isFunctionId(row.function_id)) counts[row.function_id] = Number(row.n) || 0;
  }
  return json({ counts });
}

async function featuredPhotos(url: URL, env: Env): Promise<Response> {
  const functionId = url.searchParams.get("function") ?? "";
  if (!isFunctionId(functionId)) throw new HttpError(400, "Choose a celebration to view.");
  const deviceId = deviceIdFrom(url.searchParams.get("device"));
  const rows = await env.DB.prepare(
    `SELECT ${PHOTO_COLUMNS}
     FROM photos p
     LEFT JOIN likes l ON l.photo_id = p.id AND l.device_id = ?2
     WHERE p.function_id = ?1
     ORDER BY p.pinned DESC,
              CASE WHEN p.like_count > 0 THEN 1 ELSE 0 END DESC,
              p.like_count DESC,
              p.vibrancy DESC,
              p.created_at DESC
     LIMIT ?3`,
  )
    .bind(functionId, deviceId, FEATURED_LIMIT)
    .all<PhotoRow>();
  return json({ photos: rows.results.map(photoJson) });
}

function decodeCursor(value: string | null): { createdAt: number; id: string } | null {
  if (!value) return null;
  const splitAt = value.indexOf("_");
  if (splitAt <= 0) return null;
  const createdAt = Number(value.slice(0, splitAt));
  const id = value.slice(splitAt + 1);
  if (!Number.isFinite(createdAt) || !UUID.test(id)) return null;
  return { createdAt, id };
}

function cleanUploader(value: File | string | null): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : null;
}

function cleanOriginalName(value: string): string {
  const base = value.split(/[/\\]/).pop() ?? "photo";
  const cleaned = base.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 120);
  return cleaned || "photo";
}

function optionalDimension(value: File | string | null): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20000) return null;
  return parsed;
}

async function readImageFile(entry: File | string | null, maxBytes: number, label: string): Promise<Uint8Array | null> {
  if (entry === null) return null;
  if (!(entry instanceof File)) throw new HttpError(400, `The ${label} could not be read.`);
  if (entry.size === 0) return null;
  if (entry.size > maxBytes) {
    throw new HttpError(413, `That ${label} is too large. Please keep it under ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
  }
  return new Uint8Array(await entry.arrayBuffer());
}

async function uploadPhoto(request: Request, env: Env, role: Role): Promise<Response> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, "That upload is too large.");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, "The upload could not be read.");
  }
  const functionId = form.get("functionId");
  if (typeof functionId !== "string" || !isFunctionId(functionId)) {
    throw new HttpError(400, "Choose which celebration this photo is from.");
  }
  const fileEntry = form.get("file");
  const originalName = fileEntry instanceof File ? cleanOriginalName(fileEntry.name) : "photo";
  const full = await readImageFile(fileEntry, MAX_UPLOAD_BYTES, "photo");
  if (!full) throw new HttpError(400, "Choose a photo to share.");
  const contentType = detectImage(full);
  if (!contentType) {
    throw new HttpError(400, "Please share a JPEG, PNG, WebP, GIF, or HEIC photo.");
  }
  const thumb = await readImageFile(form.get("thumb"), MAX_THUMB_BYTES, "preview");
  const hasThumb = Boolean(thumb && detectImage(thumb) === "image/jpeg");
  const uploader = cleanUploader(form.get("uploader"));
  const width = optionalDimension(form.get("width"));
  const height = optionalDimension(form.get("height"));
  const vibrancyValue = form.get("vibrancy");
  let vibrancy: number;
  try {
    vibrancy = parseVibrancy(typeof vibrancyValue === "string" ? vibrancyValue : null);
  } catch {
    throw new HttpError(400, "That colour score is not valid.");
  }
  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const fullKey = `photos/${id}/full`;
  const thumbKey = `photos/${id}/thumb`;

  await env.PHOTOS.put(fullKey, full, {
    httpMetadata: { contentType },
    customMetadata: {
      functionId,
      createdAt: String(createdAt),
      hasThumb: hasThumb ? "1" : "0",
    },
  });
  if (hasThumb && thumb) {
    await env.PHOTOS.put(thumbKey, thumb, {
      httpMetadata: { contentType: "image/jpeg" },
    });
  }

  try {
    const saved = await env.DB.prepare(
      `INSERT INTO photos
        (id, function_id, uploader, content_type, original_name, bytes, width, height, has_thumb, created_at, vibrancy)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    )
      .bind(
        id,
        functionId,
        uploader,
        contentType,
        originalName,
        full.byteLength,
        width,
        height,
        hasThumb ? 1 : 0,
        createdAt,
        vibrancy,
      )
      .run();
    if (!saved.success) throw new Error("D1 insert was not successful");
  } catch (error) {
    await env.PHOTOS.delete(fullKey);
    if (hasThumb) await env.PHOTOS.delete(thumbKey);
    throw error;
  }

  console.log(
    JSON.stringify({
      message: "photo_uploaded",
      id,
      functionId,
      bytes: full.byteLength,
      contentType,
      role,
      hasThumb,
    }),
  );
  return json(
    {
      photo: {
        id,
        functionId,
        uploader,
        contentType,
        width,
        height,
        hasThumb,
        createdAt,
        vibrancy,
        likeCount: 0,
        pinned: false,
        liked: false,
      },
    },
    201,
  );
}

function contentDisposition(name: string): string {
  const fallback = name.replace(/[^\w.\- ]+/g, "").trim() || "photo";
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function readPhoto(
  request: Request,
  env: Env,
  id: string,
  kind: "full" | "thumb",
  download: boolean,
): Promise<Response> {
  if (!UUID.test(id)) throw new HttpError(404, "That photo could not be found.");
  const object = await env.PHOTOS.get(`photos/${id}/${kind}`);
  if (!object) throw new HttpError(404, "That photo could not be found.");
  const headers = new Headers();
  headers.set("Content-Type", object.httpMetadata?.contentType || "application/octet-stream");
  headers.set("Content-Length", String(object.size));
  headers.set("Cache-Control", "private, max-age=86400");
  headers.set("CDN-Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("Referrer-Policy", "no-referrer");
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  if (download) {
    const row = await env.DB.prepare("SELECT original_name FROM photos WHERE id = ?1")
      .bind(id)
      .first<{ original_name: string | null }>();
    headers.set("Content-Disposition", contentDisposition(row?.original_name || "photo"));
  }
  if (object.httpEtag && request.headers.get("If-None-Match") === object.httpEtag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(object.body, { status: 200, headers });
}

async function deletePhoto(env: Env, id: string, role: Role): Promise<Response> {
  if (role !== "admin") throw new HttpError(403, "Only the hosts can remove a photo.");
  if (!UUID.test(id)) throw new HttpError(404, "That photo could not be found.");
  const existing = await env.DB.prepare("SELECT id FROM photos WHERE id = ?1").bind(id).first();
  if (!existing) throw new HttpError(404, "That photo could not be found.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM likes WHERE photo_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM photos WHERE id = ?1").bind(id),
  ]);
  await env.PHOTOS.delete([`photos/${id}/full`, `photos/${id}/thumb`]);
  console.log(JSON.stringify({ message: "photo_deleted", id }));
  return json({ ok: true });
}

async function readJsonObject(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "That request is too large.");
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, "That request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "The request could not be read.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "The request could not be read.");
  }
  return body as Record<string, unknown>;
}

async function toggleLike(request: Request, env: Env, id: string): Promise<Response> {
  if (!UUID.test(id)) throw new HttpError(404, "That photo could not be found.");
  const body = await readJsonObject(request, 256);
  const deviceId = typeof body.deviceId === "string" ? deviceIdFrom(body.deviceId) : "";
  if (!deviceId) throw new HttpError(400, "This phone could not be recognised.");
  const photo = await env.DB.prepare("SELECT like_count FROM photos WHERE id = ?1")
    .bind(id)
    .first<{ like_count: number }>();
  if (!photo) throw new HttpError(404, "That photo could not be found.");
  const existing = await env.DB.prepare(
    "SELECT 1 AS n FROM likes WHERE photo_id = ?1 AND device_id = ?2",
  )
    .bind(id, deviceId)
    .first();
  const next = nextLike(Boolean(existing), Number(photo.like_count) || 0);
  if (next.liked) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO likes (photo_id, device_id, created_at) VALUES (?1, ?2, ?3)").bind(
        id,
        deviceId,
        Date.now(),
      ),
      env.DB.prepare("UPDATE photos SET like_count = like_count + 1 WHERE id = ?1").bind(id),
    ]);
  } else {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM likes WHERE photo_id = ?1 AND device_id = ?2").bind(id, deviceId),
      env.DB.prepare("UPDATE photos SET like_count = MAX(0, like_count - 1) WHERE id = ?1").bind(id),
    ]);
  }
  const fresh = await env.DB.prepare("SELECT like_count FROM photos WHERE id = ?1")
    .bind(id)
    .first<{ like_count: number }>();
  return json({ liked: next.liked, likeCount: Number(fresh?.like_count) || 0 });
}

async function setPinned(request: Request, env: Env, id: string, role: Role): Promise<Response> {
  if (role !== "admin") throw new HttpError(403, "Only the hosts can feature a photo.");
  if (!UUID.test(id)) throw new HttpError(404, "That photo could not be found.");
  const body = await readJsonObject(request, 128);
  if (typeof body.pinned !== "boolean") throw new HttpError(400, "Say whether this photo should be pinned.");
  const existing = await env.DB.prepare("SELECT id FROM photos WHERE id = ?1").bind(id).first();
  if (!existing) throw new HttpError(404, "That photo could not be found.");
  await env.DB.prepare("UPDATE photos SET pinned = ?2 WHERE id = ?1").bind(id, body.pinned ? 1 : 0).run();
  return json({ pinned: body.pinned });
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const { pathname } = url;
  if (pathname === "/api/auth" && request.method === "POST") return handleAuth(request, env);
  if (pathname === "/api/logout" && request.method === "POST") return handleLogout(request);
  if (pathname === "/api/session" && request.method === "GET") return handleSession(request, env);

  const session = await requireSession(request, env);
  if (pathname === "/api/photos/counts" && request.method === "GET") return photoCounts(env);
  if (pathname === "/api/photos/featured" && request.method === "GET") return featuredPhotos(url, env);
  if (pathname === "/api/photos" && request.method === "GET") return listPhotos(url, env);
  if (pathname === "/api/photos" && request.method === "POST") return uploadPhoto(request, env, session.role);

  const likeMatch = /^\/api\/photos\/([^/]+)\/like$/.exec(pathname);
  if (likeMatch && request.method === "POST") {
    return toggleLike(request, env, (likeMatch[1] ?? "").toLowerCase());
  }
  const pinMatch = /^\/api\/photos\/([^/]+)\/pin$/.exec(pathname);
  if (pinMatch && request.method === "POST") {
    return setPinned(request, env, (pinMatch[1] ?? "").toLowerCase(), session.role);
  }

  const match = /^\/api\/photos\/([^/]+)\/(full|thumb)$/.exec(pathname);
  if (match && request.method === "GET") {
    const kind = match[2] === "thumb" ? "thumb" : "full";
    return readPhoto(request, env, (match[1] ?? "").toLowerCase(), kind, url.searchParams.get("download") === "1");
  }
  const deleteMatch = /^\/api\/photos\/([^/]+)$/.exec(pathname);
  if (deleteMatch && request.method === "DELETE") {
    return deletePhoto(env, (deleteMatch[1] ?? "").toLowerCase(), session.role);
  }
  throw new HttpError(404, "Not found.");
}

async function exchangeCodeLink(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (request.method !== "GET" || !url.searchParams.has("code")) return null;
  const code = url.searchParams.get("code") ?? "";
  url.searchParams.delete("code");
  const location = `${url.pathname}${url.search}`;
  const headers = new Headers({
    Location: location || "/",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
  if (albumConfigured(env)) {
    const role = await roleForCode(code, env.GUEST_CODE, env.ADMIN_CODE);
    if (role) {
      headers.set("Set-Cookie", sessionCookie(await mintSessionToken(role, env.ADMIN_CODE), secureRequest(request)));
    }
    console.log(JSON.stringify({ message: "code_link", accepted: Boolean(role) }));
  }
  return new Response(null, { status: 302, headers });
}

async function serveAsset(request: Request, env: Env): Promise<Response> {
  const response = await env.ASSETS.fetch(request);
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  const type = headers.get("Content-Type") ?? "";
  if (type.includes("text/html")) {
    headers.set("Content-Security-Policy", HTML_CSP);
    headers.set("Cache-Control", "no-cache");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    try {
      const exchanged = await exchangeCodeLink(request, env, url);
      if (exchanged) return exchanged;
      if (url.pathname.startsWith("/api/")) return await handleApi(request, env, url);
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Not found." }, 404);
      }
      return await serveAsset(request, env);
    } catch (error) {
      return errorJson(error);
    }
  },
} satisfies ExportedHandler<Env>;
