import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';

const IS_VERCEL = Boolean(process.env.VERCEL);

// Strict allowlist of Agnes AI API endpoints
const ALLOWED_ENDPOINTS: Record<'global' | 'cn', { origin: string; baseUrl: string }> = {
  global: {
    origin: 'https://apihub.agnes-ai.com',
    baseUrl: 'https://apihub.agnes-ai.com/v1',
  },
  cn: {
    origin: 'https://api.agnes-ai.cn',
    baseUrl: 'https://api.agnes-ai.cn/v1',
  },
};

const ALLOWED_IMAGE_MODELS = new Set([
  'agnes-image-2.5-flash',
  'agnes-image-2.1-flash',
  'agnes-image-2.0-flash',
]);

const ALLOWED_IMAGE_SIZES = new Set(['1K', '2K', '3K', '4K']);

const ALLOWED_IMAGE_RATIOS = new Set([
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
]);

const ALLOWED_VIDEO_MODELS = new Set(['agnes-video-2.5-flash', 'agnes-video-2.5']);
const ALLOWED_VIDEO_MODES = new Set(['text', 'keyframe', 'reference']);
const ALLOWED_VIDEO_SECONDS = new Set(['4', '5', '6', '7', '8', '9', '10', '11', '12']);
const ALLOWED_VIDEO_SIZES_FLASH = new Set(['720P']);
const ALLOWED_VIDEO_SIZES_PRO = new Set(['720P', '1080P', '1K', '2K']);
const ALLOWED_VIDEO_RATIOS = new Set(['16:9', '4:3', '3:4', '1:1', '21:9', '9:16']);

const IMAGE_TIMEOUT_MS = 240_000; // 4 minutes (within Vercel maxDuration 300s)
const VIDEO_CREATE_TIMEOUT_MS = 60_000;
const VIDEO_STATUS_TIMEOUT_MS = 25_000;
const MODELS_TIMEOUT_MS = 20_000;
const ENHANCE_TIMEOUT_MS = 45_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const UPLOAD_HOST_TIMEOUT_MS = 25_000;
const MEDIA_CHECK_TIMEOUT_MS = 10_000;
const MAX_DOWNLOAD_BYTES = 150 * 1024 * 1024; // 150 MB streamed
const MAX_DOWNLOAD_REDIRECTS = 3;

// Stay comfortably below Vercel's 4.5 MB serverless request body limit
const MAX_TEMP_UPLOAD_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_TEMP_UPLOAD_AUDIO_BYTES = 4 * 1024 * 1024; // 4 MB on serverless proxy
const MAX_TEMP_UPLOAD_LOCAL_AUDIO_BYTES = 50 * 1024 * 1024; // 50 MB local dev
const PIXELVAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB keyless limit
const MAX_TEMP_UPLOAD_TOTAL_BYTES = IS_VERCEL
  ? 4.4 * 1024 * 1024
  : MAX_TEMP_UPLOAD_LOCAL_AUDIO_BYTES;
const JSON_BODY_LIMIT = IS_VERCEL ? '4.4mb' : '12mb';

const UPLOAD_MIME_NORMALIZE: Record<string, { mime: string; kind: 'image' | 'audio'; ext: string }> = {
  'image/jpeg': { mime: 'image/jpeg', kind: 'image', ext: 'jpg' },
  'image/jpg': { mime: 'image/jpeg', kind: 'image', ext: 'jpg' },
  'image/png': { mime: 'image/png', kind: 'image', ext: 'png' },
  'image/webp': { mime: 'image/webp', kind: 'image', ext: 'webp' },
  'audio/mpeg': { mime: 'audio/mpeg', kind: 'audio', ext: 'mp3' },
  'audio/mp3': { mime: 'audio/mpeg', kind: 'audio', ext: 'mp3' },
  'audio/wav': { mime: 'audio/wav', kind: 'audio', ext: 'wav' },
  'audio/wave': { mime: 'audio/wav', kind: 'audio', ext: 'wav' },
  'audio/x-wav': { mime: 'audio/wav', kind: 'audio', ext: 'wav' },
  'audio/mp4': { mime: 'audio/mp4', kind: 'audio', ext: 'm4a' },
  'audio/m4a': { mime: 'audio/mp4', kind: 'audio', ext: 'm4a' },
  'audio/x-m4a': { mime: 'audio/mp4', kind: 'audio', ext: 'm4a' },
  'audio/ogg': { mime: 'audio/ogg', kind: 'audio', ext: 'ogg' },
};

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/mpeg': 'mpeg',
};

const tempUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.floor(MAX_TEMP_UPLOAD_TOTAL_BYTES),
    files: 1,
  },
});

// Lightweight per-IP in-memory rate limiter (burst protection per warm instance)
interface RateBucket {
  count: number;
  resetAt: number;
}

const RATE_WINDOW_MS = 60_000;
const RATE_MAP_MAX_ENTRIES = 5_000;
const rateBuckets = new Map<string, RateBucket>();

function getClientIp(req: Request): string {
  const forwarded = req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function getRateLimitRule(pathname: string): { bucket: string; max: number } {
  if (pathname === '/health' || pathname === '/agnes/videos/status') {
    return { bucket: 'poll', max: 180 };
  }
  if (pathname === '/agnes/download' || pathname === '/agnes/verify-media') {
    return { bucket: 'media', max: 90 };
  }
  if (
    pathname === '/upload-temp' ||
    pathname === '/agnes/images' ||
    pathname === '/agnes/videos' ||
    pathname === '/agnes/enhance'
  ) {
    return { bucket: 'gen', max: 40 };
  }
  return { bucket: 'default', max: 120 };
}

function pruneRateBuckets(now: number): void {
  if (rateBuckets.size < RATE_MAP_MAX_ENTRIES) return;
  for (const [key, entry] of rateBuckets.entries()) {
    if (entry.resetAt <= now) {
      rateBuckets.delete(key);
    }
  }
  if (rateBuckets.size >= RATE_MAP_MAX_ENTRIES) {
    const overflow = rateBuckets.size - Math.floor(RATE_MAP_MAX_ENTRIES * 0.8);
    let removed = 0;
    for (const key of rateBuckets.keys()) {
      rateBuckets.delete(key);
      removed += 1;
      if (removed >= overflow) break;
    }
  }
}

function apiRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  pruneRateBuckets(now);

  const ip = getClientIp(req);
  const { bucket, max } = getRateLimitRule(req.path);
  const key = `${ip}:${bucket}`;
  let entry = rateBuckets.get(key);

  if (!entry || entry.resetAt <= now) {
    entry = { count: 1, resetAt: now + RATE_WINDOW_MS };
    rateBuckets.set(key, entry);
  } else {
    entry.count += 1;
  }

  const remaining = Math.max(0, max - entry.count);
  res.setHeader('X-RateLimit-Limit', String(max));
  res.setHeader('X-RateLimit-Remaining', String(remaining));

  if (entry.count > max) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: {
        message: 'Too many requests from this IP. Please wait a moment and try again.',
      },
    });
    return;
  }

  next();
}

// Same-origin guard so external websites cannot hijack this deployment's proxy routes
function sameOriginMiddleware(req: Request, res: Response, next: NextFunction): void {
  const originHeader = req.header('origin');
  const secFetchSite = (req.header('sec-fetch-site') || '').trim().toLowerCase();

  if (secFetchSite === 'cross-site' && req.path !== '/agnes/download') {
    res.status(403).json({
      error: { message: 'Cross-site requests to this proxy are not allowed.' },
    });
    return;
  }

  if (originHeader) {
    const rawOrigin = originHeader.trim();
    if (rawOrigin === 'null') {
      res.status(403).json({
        error: { message: 'Requests from opaque origins are not allowed.' },
      });
      return;
    }

    let originHost = '';
    try {
      originHost = new URL(rawOrigin).host.toLowerCase();
    } catch {
      res.status(403).json({
        error: { message: 'Invalid Origin header.' },
      });
      return;
    }

    const allowedHosts = new Set<string>();
    const forwardedHost = req.header('x-forwarded-host');
    if (forwardedHost) {
      const first = forwardedHost.split(',')[0]?.trim().toLowerCase();
      if (first) allowedHosts.add(first);
    }
    const hostHeader = req.header('host');
    if (hostHeader) {
      allowedHosts.add(hostHeader.trim().toLowerCase());
    }

    if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
      res.status(403).json({
        error: { message: 'Cross-origin requests to this proxy are not allowed.' },
      });
      return;
    }
  }

  next();
}

function resolveEndpoint(req: Request): { origin: string; baseUrl: string } | null {
  const rawRegion = (req.header('x-agnes-region') || 'global').trim().toLowerCase();
  if (rawRegion === 'global') return ALLOWED_ENDPOINTS.global;
  if (rawRegion === 'cn') return ALLOWED_ENDPOINTS.cn;
  return null;
}

function extractHeaderKey(req: Request, headerName: string, maxLen = 512): string | null {
  const raw = req.header(headerName);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

function extractApiKey(req: Request): string | null {
  return extractHeaderKey(req, 'x-agnes-api-key', 512);
}

function scrubSecrets(message: string, secret?: string): string {
  let out = message;
  if (secret && secret.length >= 6) {
    out = out.split(secret).join('[redacted]');
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-~+/]+=*/gi, 'Bearer [redacted]');
  out = out.replace(/(x-agnes-api-key|x-imgbb-api-key)\s*[:=]\s*[^\s,;]+/gi, '$1: [redacted]');
  out = out.replace(/\bsk-[A-Za-z0-9._\-]{8,}\b/g, 'sk-[redacted]');
  out = out.replace(/([?&]key=)[^&\s]+/gi, '$1[redacted]');
  return out;
}

function isValidHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 4096) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}

function isValidImageInput(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (isValidHttpsUrl(trimmed)) return true;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(trimmed);
}

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIPv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().split('%')[0];
  if (ip === '::' || ip === '::1' || ip === '0:0:0:0:0:0:0:0' || ip === '0:0:0:0:0:0:0:1') {
    return true;
  }
  if (ip.startsWith('::ffff:')) {
    const suffix = ip.slice('::ffff:'.length);
    if (net.isIPv4(suffix)) {
      return isPrivateOrReservedIPv4(suffix);
    }
    const hexParts = suffix.split(':');
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0], 16);
      const lo = Number.parseInt(hexParts[1], 16);
      if (Number.isInteger(hi) && Number.isInteger(lo) && hi >= 0 && hi <= 0xffff && lo >= 0 && lo <= 0xffff) {
        const mapped = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIPv4(mapped);
      }
    }
    return true;
  }
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
  if (/^fe[89ab]/i.test(ip)) return true;
  if (ip.startsWith('ff')) return true;
  if (ip.startsWith('2001:db8:') || ip.startsWith('2001:0db8:')) return true;
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateOrReservedIPv4(ip);
  if (family === 6) return isPrivateOrReservedIPv6(ip);
  return true;
}

async function assertSafeDownloadUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || rawUrl.length > 4096) {
    throw new Error('Invalid or overly long download URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Malformed download URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are allowed for media downloads.');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname === 'ip6-localhost' ||
    hostname === 'ip6-loopback' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Downloads from local or internal hosts are blocked.');
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Downloads from private or reserved IP addresses are blocked.');
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('Could not resolve media host.');
  }
  if (!records || records.length === 0) {
    throw new Error('Media host returned no DNS records.');
  }
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Media host resolved to a private or reserved network address.');
    }
  }
  return parsed;
}

function sanitizeFilename(raw: string | undefined, mimeType: string): string {
  const ext = MIME_TO_EXT[mimeType] || (mimeType.startsWith('video/') ? 'mp4' : 'png');
  const fallback = `agnes-media.${ext}`;
  if (!raw) return fallback;
  const cleaned = path.basename(raw).trim().replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 100);
  if (!cleaned) return fallback;
  return cleaned.includes('.') ? cleaned : `${cleaned}.${ext}`;
}

function sanitizeUploadFilename(raw: string | undefined, fallbackExt: string): string {
  const base = raw ? path.basename(raw).trim() : '';
  const withoutExt = base.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+/, '').slice(0, 60);
  const stem = withoutExt || `agnes-upload-${Date.now()}`;
  return `${stem}.${fallbackExt}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface MediaVerifyResult {
  ok: boolean;
  status?: number;
  contentType?: string;
  reason?: string;
}

function isExpectedMediaContentType(rawContentType: string, kind: 'image' | 'audio'): boolean {
  const mime = rawContentType.toLowerCase().split(';')[0].trim();
  if (!mime || mime === 'text/html' || mime === 'application/xhtml+xml') {
    return false;
  }
  if (kind === 'image') {
    return mime.startsWith('image/') && mime !== 'image/svg+xml';
  }
  return mime.startsWith('audio/') || mime === 'video/mp4';
}

async function fetchMediaCheckHop(
  url: string,
  method: 'HEAD' | 'GET',
  timeoutMs: number
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'User-Agent': 'AgnesCreatorStudio/1.0',
      Accept: '*/*',
    };
    if (method === 'GET') {
      headers.Range = 'bytes=0-1023';
    }
    return await fetch(url, {
      method,
      headers,
      redirect: 'manual',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function verifyRemoteMediaUrl(
  rawUrl: string,
  kind: 'image' | 'audio'
): Promise<MediaVerifyResult> {
  if (typeof rawUrl === 'string' && rawUrl.trim().toLowerCase().startsWith('data:')) {
    return {
      ok: false,
      contentType: 'data-uri',
      reason: 'Base64 data: URIs are not accepted by Agnes Video API. Upload from device or use a public HTTPS URL.',
    };
  }

  let startUrl: URL;
  try {
    startUrl = await assertSafeDownloadUrl(rawUrl);
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Invalid or blocked URL.',
    };
  }

  const runProbe = async (method: 'HEAD' | 'GET'): Promise<MediaVerifyResult> => {
    let current = startUrl;
    for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop += 1) {
      let res: globalThis.Response;
      try {
        res = await fetchMediaCheckHop(current.toString(), method, MEDIA_CHECK_TIMEOUT_MS);
      } catch (err) {
        const isAbort =
          err instanceof Error &&
          (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
        return {
          ok: false,
          reason: isAbort ? 'Timed out after 10s checking media URL.' : 'Could not reach media URL.',
        };
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location || hop === MAX_DOWNLOAD_REDIRECTS) {
          return { ok: false, status: res.status, reason: 'Too many or invalid redirects.' };
        }
        try {
          current = await assertSafeDownloadUrl(new URL(location, current).toString());
        } catch (err) {
          return {
            ok: false,
            status: res.status,
            reason: err instanceof Error ? err.message : 'Redirect target blocked.',
          };
        }
        continue;
      }

      const rawCt = (res.headers.get('content-type') || '').trim();
      const mime = rawCt.toLowerCase().split(';')[0].trim();
      await res.body?.cancel().catch(() => {});

      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          contentType: mime || undefined,
          reason: `Returned HTTP ${res.status}${mime ? ` (${mime})` : ''}.`,
        };
      }

      if (mime === 'text/html' || mime === 'application/xhtml+xml') {
        return {
          ok: false,
          status: res.status,
          contentType: mime,
          reason: `Returned a web page (${mime}) instead of a direct ${kind} file.`,
        };
      }

      if (!isExpectedMediaContentType(rawCt, kind)) {
        return {
          ok: false,
          status: res.status,
          contentType: mime || 'unknown',
          reason: `Expected ${kind}/* Content-Type, but got "${mime || 'missing'}".`,
        };
      }

      return { ok: true, status: res.status, contentType: mime };
    }
    return { ok: false, reason: 'Too many redirects.' };
  };

  // Try HEAD first; fall back to small ranged GET if HEAD fails, is blocked, or lacks valid media headers
  const headResult = await runProbe('HEAD');
  if (headResult.ok) return headResult;

  return runProbe('GET');
}

async function uploadToImgbb(
  buffer: Buffer,
  filename: string,
  imgbbKey: string
): Promise<string> {
  const url = `https://api.imgbb.com/1/upload?expiration=3600&key=${encodeURIComponent(imgbbKey)}`;
  const form = new FormData();
  form.append('image', buffer.toString('base64'));
  form.append('name', filename.replace(/\.[^.]+$/, '').slice(0, 64));

  const upstream = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      body: form,
    },
    UPLOAD_HOST_TIMEOUT_MS
  );

  const rawText = await upstream.text();
  let parsed: { data?: { url?: string }; error?: { message?: string } } | null = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = null;
  }

  if (!upstream.ok) {
    const errMsg = parsed?.error?.message
      ? scrubSecrets(parsed.error.message, imgbbKey)
      : `ImgBB returned HTTP ${upstream.status}.`;
    throw new Error(errMsg);
  }

  // Strictly extract json.data.url (direct i.ibb.co image link, NEVER url_viewer)
  const directUrl = typeof parsed?.data?.url === 'string' ? parsed.data.url.trim() : '';
  if (!isValidHttpsUrl(directUrl)) {
    throw new Error('ImgBB did not return a direct HTTPS image URL in data.url.');
  }
  return directUrl;
}

async function uploadToPixelvault(
  buffer: Buffer,
  mimeType: string,
  filename: string
): Promise<string> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
  form.append('file', blob, filename);

  // Keyless anonymous upload — explicitly NO Authorization header
  const upstream = await fetchWithTimeout(
    'https://api.pixelvault.dev/v1/images',
    {
      method: 'POST',
      body: form,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AgnesCreatorStudio/1.0',
      },
    },
    UPLOAD_HOST_TIMEOUT_MS
  );

  const rawText = await upstream.text();
  let parsed: { data?: { url?: string }; error?: { message?: string } | string; message?: string } | null = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = null;
  }

  if (!upstream.ok) {
    const detail =
      typeof parsed?.error === 'string'
        ? parsed.error
        : parsed?.error?.message || parsed?.message || '';
    if (upstream.status === 429) {
      throw new Error('Shared hourly rate limit hit (20 uploads/hr per IP). Add a free ImgBB key in Settings.');
    }
    throw new Error(`HTTP ${upstream.status}${detail ? ` (${detail.slice(0, 140)})` : ''}`);
  }

  const directUrl = typeof parsed?.data?.url === 'string' ? parsed.data.url.trim() : '';
  if (!isValidHttpsUrl(directUrl)) {
    throw new Error('PixelVault did not return a valid HTTPS URL in data.url.');
  }
  return directUrl;
}

async function uploadToLitterbox(
  buffer: Buffer,
  mimeType: string,
  filename: string
): Promise<string> {
  const form = new FormData();
  form.append('reqtype', 'fileupload');
  form.append('time', '1h');
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
  form.append('fileToUpload', blob, filename);

  const upstream = await fetchWithTimeout(
    'https://litterbox.catbox.moe/resources/internals/api.php',
    {
      method: 'POST',
      body: form,
      headers: {
        'User-Agent': 'AgnesCreatorStudio/1.0',
      },
    },
    UPLOAD_HOST_TIMEOUT_MS
  );

  const text = (await upstream.text()).trim();
  if (!upstream.ok) {
    throw new Error(`Litterbox returned HTTP ${upstream.status}.`);
  }
  if (!text.startsWith('https://') || /\s/.test(text) || !isValidHttpsUrl(text)) {
    throw new Error('Litterbox returned an unexpected non-HTTPS response.');
  }
  return text;
}

async function sendUpstreamJson(
  res: Response,
  upstream: globalThis.Response,
  apiKey: string
): Promise<void> {
  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter) {
    res.setHeader('Retry-After', retryAfter);
  }
  const contentType = upstream.headers.get('content-type') || '';
  const rawText = await upstream.text();

  if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawText);
      if (upstream.ok) {
        res.status(upstream.status).json(parsed);
        return;
      }
      const safeJson = JSON.parse(scrubSecrets(JSON.stringify(parsed), apiKey));
      res.status(upstream.status).json(safeJson);
      return;
    } catch {
      // Fall through to plain text wrapper
    }
  }

  const safeText = scrubSecrets(rawText.slice(0, 600), apiKey);
  if (upstream.ok) {
    res.status(upstream.status).json({ message: safeText || 'OK' });
  } else {
    res.status(upstream.status).json({
      error: {
        message: safeText || `Upstream returned HTTP ${upstream.status}`,
        status: upstream.status,
      },
    });
  }
}

function handleProxyError(res: Response, err: unknown, apiKey: string, timeoutLabel: string): void {
  const isAbort =
    err instanceof Error && (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
  if (isAbort) {
    res.status(504).json({
      error: { message: `Request timed out after ${timeoutLabel}. Please try again.` },
    });
    return;
  }
  const msg = err instanceof Error ? scrubSecrets(err.message, apiKey) : 'Upstream request failed.';
  console.error('[agnes-proxy] upstream error:', msg);
  res.status(502).json({
    error: { message: 'Could not reach Agnes AI API. Check your endpoint setting and try again.' },
  });
}

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  next();
});

app.use('/api', sameOriginMiddleware);
app.use('/api', apiRateLimitMiddleware);

// Mount multipart upload route BEFORE express.json so FormData streams cleanly
app.post('/api/upload-temp', (req: Request, res: Response) => {
  tempUpload.single('file')(req, res, async (multerErr: unknown) => {
    if (multerErr) {
      if (multerErr instanceof multer.MulterError) {
        if (multerErr.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: {
              message: IS_VERCEL
                ? 'File exceeds the 4 MB serverless upload limit. Paste a direct public HTTPS URL instead.'
                : 'File exceeds the upload limit.',
            },
          });
          return;
        }
        res.status(400).json({
          error: { message: `Upload error: ${multerErr.message}` },
        });
        return;
      }
      res.status(400).json({ error: { message: 'Could not parse uploaded file.' } });
      return;
    }

    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ error: { message: 'No file received in the "file" field.' } });
      return;
    }

    const rawMime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
    const spec = UPLOAD_MIME_NORMALIZE[rawMime];
    if (!spec) {
      res.status(415).json({
        error: {
          message:
            'Unsupported file type. Upload JPEG, PNG, or WebP images, or MP3, WAV, M4A/MP4, or OGG audio.',
        },
      });
      return;
    }

    if (spec.kind === 'image' && file.buffer.length > MAX_TEMP_UPLOAD_IMAGE_BYTES) {
      res.status(413).json({
        error: {
          message: 'Images must be under 4 MB for serverless uploads. Try a smaller or more compressed photo.',
        },
      });
      return;
    }

    if (spec.kind === 'audio' && file.buffer.length > MAX_TEMP_UPLOAD_AUDIO_BYTES && IS_VERCEL) {
      res.status(413).json({
        error: {
          message: 'Audio files over 4 MB cannot be uploaded through the serverless proxy. Paste a direct public HTTPS URL instead.',
        },
      });
      return;
    }

    const safeName = sanitizeUploadFilename(file.originalname, spec.ext);
    const imgbbKey = extractHeaderKey(req, 'x-imgbb-api-key', 256);
    const failures: Array<{ host: string; reason: string }> = [];

    const tryHost = async (
      host: 'imgbb' | 'pixelvault' | 'litterbox',
      expiresNote: string,
      uploader: () => Promise<string>
    ): Promise<boolean> => {
      try {
        const uploadedUrl = await uploader();
        const check = await verifyRemoteMediaUrl(uploadedUrl, spec.kind);
        if (!check.ok) {
          const reason = check.reason || `Failed ${spec.kind}/* verification.`;
          failures.push({ host, reason: `Self-check failed: ${reason}` });
          console.warn(`[upload-temp] ${host} failed self-check:`, scrubSecrets(reason, imgbbKey || undefined));
          return false;
        }
        res.json({
          url: uploadedUrl,
          host,
          expiresNote,
          contentType: check.contentType,
        });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? scrubSecrets(err.message, imgbbKey || undefined) : 'Upload failed.';
        failures.push({ host, reason: msg });
        console.warn(`[upload-temp] ${host} failed:`, msg);
        return false;
      }
    };

    if (spec.kind === 'image') {
      // 1. ImgBB if user supplied an API key
      if (imgbbKey) {
        const ok = await tryHost('imgbb', 'ImgBB · 1h link', () =>
          uploadToImgbb(file.buffer, safeName, imgbbKey)
        );
        if (ok) return;
      }

      // 2. Primary keyless host: PixelVault (under 5 MB)
      if (file.buffer.length <= PIXELVAULT_MAX_IMAGE_BYTES) {
        const ok = await tryHost('pixelvault', 'PixelVault · temp link', () =>
          uploadToPixelvault(file.buffer, spec.mime, safeName)
        );
        if (ok) return;
      } else {
        failures.push({
          host: 'pixelvault',
          reason: 'Image exceeds PixelVault 5 MB keyless limit.',
        });
      }

      // 3. Fallback: Litterbox (1h)
      const litterboxOk = await tryHost('litterbox', 'Litterbox · 1h link', () =>
        uploadToLitterbox(file.buffer, spec.mime, safeName)
      );
      if (litterboxOk) return;
    } else {
      // Audio: Litterbox (PixelVault /v1/audio requires an API key)
      const litterboxOk = await tryHost('litterbox', 'Litterbox · 1h link', () =>
        uploadToLitterbox(file.buffer, spec.mime, safeName)
      );
      if (litterboxOk) return;
    }

    const details = failures.map((f) => `${f.host}: ${f.reason}`).join(' | ');
    res.status(502).json({
      error: {
        message: `All temporary upload hosts failed (${details}). Paste a direct HTTPS ${spec.kind} URL manually or add a free ImgBB API key in Settings.`,
        failures,
      },
    });
  });
});

// Support compressed Base64 Data URI reference images for Image-to-Image while respecting serverless limits
app.use(express.json({ limit: JSON_BODY_LIMIT }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// 1. Test Key / List Models
app.get('/api/agnes/models', async (req: Request, res: Response) => {
  const endpoint = resolveEndpoint(req);
  if (!endpoint) {
    res.status(400).json({ error: { message: 'Unsupported API endpoint region.' } });
    return;
  }
  const apiKey = extractApiKey(req);
  if (!apiKey) {
    res.status(401).json({ error: { message: 'Missing Agnes AI API key.' } });
    return;
  }
  try {
    const upstream = await fetchWithTimeout(
      `${endpoint.baseUrl}/models`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
      },
      MODELS_TIMEOUT_MS
    );
    await sendUpstreamJson(res, upstream, apiKey);
  } catch (err) {
    handleProxyError(res, err, apiKey, '20 seconds');
  }
});

// 2. Image Generation (SYNCHRONOUS)
app.post('/api/agnes/images', async (req: Request, res: Response) => {
  const endpoint = resolveEndpoint(req);
  if (!endpoint) {
    res.status(400).json({ error: { message: 'Unsupported API endpoint region.' } });
    return;
  }
  const apiKey = extractApiKey(req);
  if (!apiKey) {
    res.status(401).json({ error: { message: 'Missing Agnes AI API key.' } });
    return;
  }

  const body = req.body as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: { message: 'Invalid JSON request body.' } });
    return;
  }

  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (!ALLOWED_IMAGE_MODELS.has(model)) {
    res.status(400).json({ error: { message: 'Unsupported image model.' } });
    return;
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt || prompt.length > 8000) {
    res.status(400).json({ error: { message: 'Prompt must be between 1 and 8000 characters.' } });
    return;
  }

  const size = typeof body.size === 'string' ? body.size.trim() : '1K';
  if (!ALLOWED_IMAGE_SIZES.has(size)) {
    res.status(400).json({
      error: { message: 'Image size must be a resolution tier: "1K", "2K", "3K", or "4K".' },
    });
    return;
  }

  const ratio = typeof body.ratio === 'string' ? body.ratio.trim() : '16:9';
  if (!ALLOWED_IMAGE_RATIOS.has(ratio)) {
    res.status(400).json({ error: { message: 'Unsupported image aspect ratio.' } });
    return;
  }

  const rawExtra =
    body.extra_body && typeof body.extra_body === 'object'
      ? (body.extra_body as Record<string, unknown>)
      : {};
  const responseFormat = rawExtra.response_format === 'b64_json' ? 'b64_json' : 'url';

  const extraBody: Record<string, unknown> = {
    response_format: responseFormat,
  };

  if (rawExtra.image !== undefined) {
    if (!Array.isArray(rawExtra.image)) {
      res.status(400).json({ error: { message: 'extra_body.image must be an array of image strings.' } });
      return;
    }
    if (rawExtra.image.length > 8) {
      res.status(400).json({ error: { message: 'Up to 8 reference images are supported.' } });
      return;
    }
    if (rawExtra.image.length > 0) {
      const cleanedImages: string[] = [];
      for (const item of rawExtra.image) {
        if (!isValidImageInput(item)) {
          res.status(400).json({
            error: {
              message: 'Each reference image must be a public HTTPS URL or a PNG/JPEG/WebP Base64 Data URI.',
            },
          });
          return;
        }
        cleanedImages.push(item.trim());
      }
      extraBody.image = cleanedImages;
    }
  }

  const outboundPayload = {
    model,
    prompt,
    size,
    ratio,
    extra_body: extraBody,
  };

  try {
    const upstream = await fetchWithTimeout(
      `${endpoint.baseUrl}/images/generations`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(outboundPayload),
      },
      IMAGE_TIMEOUT_MS
    );
    await sendUpstreamJson(res, upstream, apiKey);
  } catch (err) {
    handleProxyError(res, err, apiKey, '4 minutes');
  }
});

// 3. Video Generation (ASYNCHRONOUS create)
app.post('/api/agnes/videos', async (req: Request, res: Response) => {
  const endpoint = resolveEndpoint(req);
  if (!endpoint) {
    res.status(400).json({ error: { message: 'Unsupported API endpoint region.' } });
    return;
  }
  const apiKey = extractApiKey(req);
  if (!apiKey) {
    res.status(401).json({ error: { message: 'Missing Agnes AI API key.' } });
    return;
  }

  const body = req.body as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: { message: 'Invalid JSON request body.' } });
    return;
  }

  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (!ALLOWED_VIDEO_MODELS.has(model)) {
    res.status(400).json({ error: { message: 'Unsupported video model.' } });
    return;
  }
  const isFlash = model === 'agnes-video-2.5-flash';

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt || prompt.length > 8000) {
    res.status(400).json({ error: { message: 'Prompt must be between 1 and 8000 characters.' } });
    return;
  }

  const mode = typeof body.mode === 'string' ? body.mode.trim() : '';
  if (!ALLOWED_VIDEO_MODES.has(mode)) {
    res.status(400).json({ error: { message: 'Video mode must be "text", "keyframe", or "reference".' } });
    return;
  }

  const seconds = typeof body.seconds === 'string' ? body.seconds.trim() : String(body.seconds ?? '5');
  if (!ALLOWED_VIDEO_SECONDS.has(seconds)) {
    res.status(400).json({ error: { message: 'Duration (seconds) must be between "4" and "12".' } });
    return;
  }

  const size = typeof body.size === 'string' ? body.size.trim() : '720P';
  const allowedSizes = isFlash ? ALLOWED_VIDEO_SIZES_FLASH : ALLOWED_VIDEO_SIZES_PRO;
  if (!allowedSizes.has(size)) {
    res.status(400).json({
      error: {
        message: isFlash
          ? 'agnes-video-2.5-flash only supports "720P".'
          : 'Video size must be "720P", "1080P", "1K", or "2K".',
      },
    });
    return;
  }

  const aspectRatio = typeof body.aspect_ratio === 'string' ? body.aspect_ratio.trim() : '16:9';
  if (mode !== 'keyframe' && !ALLOWED_VIDEO_RATIOS.has(aspectRatio)) {
    res.status(400).json({ error: { message: 'Unsupported video aspect ratio.' } });
    return;
  }

  const outboundPayload: Record<string, unknown> = {
    model,
    prompt,
    mode,
    seconds,
    size,
    n: 1,
  };

  // Agnes Video 2.5 rejects aspect_ratio in keyframe mode; send it for text and reference modes
  if (mode !== 'keyframe') {
    outboundPayload.aspect_ratio = aspectRatio;
  }

  const mediaToVerify: Array<{ url: string; kind: 'image' | 'audio'; label: string }> = [];

  if (mode === 'keyframe') {
    const firstFrame = typeof body.first_frame === 'string' ? body.first_frame.trim() : '';
    const lastFrame = typeof body.last_frame === 'string' ? body.last_frame.trim() : '';
    if (!firstFrame && !lastFrame) {
      res.status(400).json({
        error: { message: 'Keyframe mode requires at least a first_frame or last_frame HTTPS URL.' },
      });
      return;
    }
    if (firstFrame) {
      if (firstFrame.toLowerCase().startsWith('data:')) {
        res.status(400).json({
          error: {
            message: 'first_frame cannot be a Base64 data: URI. Upload from device or use a public HTTPS image link.',
            url: 'data:...',
            contentType: 'data-uri',
          },
        });
        return;
      }
      if (!isValidHttpsUrl(firstFrame)) {
        res.status(400).json({ error: { message: 'first_frame must be a valid public HTTPS URL.', url: firstFrame } });
        return;
      }
      outboundPayload.first_frame = firstFrame;
      mediaToVerify.push({ url: firstFrame, kind: 'image', label: 'first_frame' });
    }
    if (lastFrame) {
      if (lastFrame.toLowerCase().startsWith('data:')) {
        res.status(400).json({
          error: {
            message: 'last_frame cannot be a Base64 data: URI. Upload from device or use a public HTTPS image link.',
            url: 'data:...',
            contentType: 'data-uri',
          },
        });
        return;
      }
      if (!isValidHttpsUrl(lastFrame)) {
        res.status(400).json({ error: { message: 'last_frame must be a valid public HTTPS URL.', url: lastFrame } });
        return;
      }
      outboundPayload.last_frame = lastFrame;
      mediaToVerify.push({ url: lastFrame, kind: 'image', label: 'last_frame' });
    }
  } else if (mode === 'reference') {
    const maxImages = isFlash ? 5 : 8;
    const rawImages = Array.isArray(body.images)
      ? body.images.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean)
      : [];
    const rawAudios = Array.isArray(body.audios)
      ? body.audios.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean)
      : [];
    const rawVideos = Array.isArray(body.videos)
      ? body.videos.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean)
      : [];

    if (rawImages.length === 0 && rawAudios.length === 0) {
      res.status(400).json({
        error: { message: 'Reference mode requires at least one public HTTPS image or audio URL.' },
      });
      return;
    }
    if (rawImages.length > maxImages) {
      res.status(400).json({
        error: { message: `${model} supports at most ${maxImages} reference images.` },
      });
      return;
    }
    if (rawAudios.length > 3) {
      res.status(400).json({ error: { message: 'Up to 3 reference audio URLs are supported.' } });
      return;
    }
    if (isFlash && rawVideos.length > 0) {
      res.status(400).json({
        error: { message: 'agnes-video-2.5-flash does not support reference video URLs.' },
      });
      return;
    }
    if (!isFlash && rawVideos.length > 1) {
      res.status(400).json({
        error: { message: 'agnes-video-2.5 supports at most 1 reference video URL.' },
      });
      return;
    }

    const dataUriImg = rawImages.find((u) => u.toLowerCase().startsWith('data:'));
    if (dataUriImg) {
      res.status(400).json({
        error: {
          message: 'Reference images cannot be Base64 data: URIs. Upload from device or paste a public HTTPS link.',
          url: 'data:...',
          contentType: 'data-uri',
        },
      });
      return;
    }
    const badImg = rawImages.find((u) => !isValidHttpsUrl(u));
    if (badImg) {
      res.status(400).json({ error: { message: 'All reference image URLs must be valid HTTPS links.', url: badImg } });
      return;
    }
    const badAud = rawAudios.find((u) => !isValidHttpsUrl(u));
    if (badAud) {
      res.status(400).json({ error: { message: 'All reference audio URLs must be valid HTTPS links.', url: badAud } });
      return;
    }
    const badVid = rawVideos.find((u) => !isValidHttpsUrl(u));
    if (badVid) {
      res.status(400).json({ error: { message: 'Reference video URL must be a valid HTTPS link.', url: badVid } });
      return;
    }

    if (rawImages.length > 0) {
      outboundPayload.images = rawImages;
      rawImages.forEach((url, idx) =>
        mediaToVerify.push({ url, kind: 'image', label: `images[${idx}]` })
      );
    }
    if (rawAudios.length > 0) {
      outboundPayload.audios = rawAudios;
      rawAudios.forEach((url, idx) =>
        mediaToVerify.push({ url, kind: 'audio', label: `audios[${idx}]` })
      );
    }
    if (!isFlash && rawVideos.length > 0) outboundPayload.videos = rawVideos;
  }

  // Pre-flight verification on every image/audio URL so we never waste a video queue attempt
  if (mediaToVerify.length > 0) {
    const checks = await Promise.all(
      mediaToVerify.map(async (item) => ({
        item,
        result: await verifyRemoteMediaUrl(item.url, item.kind),
      }))
    );
    const failedCheck = checks.find((c) => !c.result.ok);
    if (failedCheck) {
      const { item, result } = failedCheck;
      res.status(400).json({
        error: {
          message: `Pre-flight check failed for ${item.label}: ${result.reason || 'Invalid media URL.'}`,
          url: item.url,
          contentType: result.contentType || 'unknown',
          status: result.status,
          field: item.label,
        },
      });
      return;
    }
  }

  try {
    const upstream = await fetchWithTimeout(
      `${endpoint.baseUrl}/videos`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(outboundPayload),
      },
      VIDEO_CREATE_TIMEOUT_MS
    );
    await sendUpstreamJson(res, upstream, apiKey);
  } catch (err) {
    handleProxyError(res, err, apiKey, '60 seconds');
  }
});

// 3b. Lightweight Media URL Pre-Flight Check (for inline Video Studio validation)
app.post('/api/agnes/verify-media', async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
    return;
  }
  const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
  const kind = body.kind === 'audio' ? 'audio' : 'image';
  if (!rawUrl) {
    res.status(400).json({ ok: false, error: 'Missing media URL.' });
    return;
  }
  const result = await verifyRemoteMediaUrl(rawUrl, kind);
  res.json({
    ok: result.ok,
    status: result.status,
    contentType: result.contentType,
    error: result.reason,
  });
});

// 4. Video Status Polling (root /agnesapi, NOT under /v1)
app.get('/api/agnes/videos/status', async (req: Request, res: Response) => {
  const endpoint = resolveEndpoint(req);
  if (!endpoint) {
    res.status(400).json({ error: { message: 'Unsupported API endpoint region.' } });
    return;
  }
  const apiKey = extractApiKey(req);
  if (!apiKey) {
    res.status(401).json({ error: { message: 'Missing Agnes AI API key.' } });
    return;
  }

  const videoId = typeof req.query.video_id === 'string' ? req.query.video_id.trim() : '';
  const modelName = typeof req.query.model_name === 'string' ? req.query.model_name.trim() : '';

  if (!videoId || videoId.length > 256 || !/^[a-zA-Z0-9._:-]+$/.test(videoId)) {
    res.status(400).json({ error: { message: 'Valid video_id query parameter is required.' } });
    return;
  }
  if (!modelName || !ALLOWED_VIDEO_MODELS.has(modelName)) {
    res.status(400).json({ error: { message: 'Valid model_name query parameter is required.' } });
    return;
  }

  const pollUrl = new URL('/agnesapi', endpoint.origin);
  pollUrl.searchParams.set('video_id', videoId);
  pollUrl.searchParams.set('model_name', modelName);

  try {
    const upstream = await fetchWithTimeout(
      pollUrl.toString(),
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
      },
      VIDEO_STATUS_TIMEOUT_MS
    );
    await sendUpstreamJson(res, upstream, apiKey);
  } catch (err) {
    handleProxyError(res, err, apiKey, '25 seconds');
  }
});

// 5. Built-in Prompt Enhancer
app.post('/api/agnes/enhance', async (req: Request, res: Response) => {
  const endpoint = resolveEndpoint(req);
  if (!endpoint) {
    res.status(400).json({ error: { message: 'Unsupported API endpoint region.' } });
    return;
  }
  const apiKey = extractApiKey(req);
  if (!apiKey) {
    res.status(401).json({ error: { message: 'Missing Agnes AI API key.' } });
    return;
  }

  const body = req.body as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: { message: 'Invalid JSON request body.' } });
    return;
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt || prompt.length > 4000) {
    res.status(400).json({ error: { message: 'Prompt must be between 1 and 4000 characters.' } });
    return;
  }

  const kind = body.kind === 'video' ? 'video' : 'image';
  const rawModel = typeof body.model === 'string' ? body.model.trim() : '';
  const model = rawModel || 'agnes-2.5-flash';
  if (!/^[a-zA-Z0-9._:/-]{2,100}$/.test(model)) {
    res.status(400).json({ error: { message: 'Invalid prompt enhancer model ID.' } });
    return;
  }

  const systemInstruction =
    kind === 'video'
      ? 'You are an expert AI video prompt director. Rewrite the user prompt into one vivid, coherent, production-ready video generation prompt describing subject, continuous motion, camera movement, lighting, atmosphere, and pacing. Keep it under 120 words. Return only the enhanced prompt text with no quotes, labels, or preamble.'
      : 'You are an expert AI image prompt director. Rewrite the user prompt into one vivid, coherent, production-ready image generation prompt describing subject, composition, framing, lighting, materials/texture, color grading, and mood. Keep it under 110 words. Return only the enhanced prompt text with no quotes, labels, or preamble.';

  try {
    const upstream = await fetchWithTimeout(
      `${endpoint.baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: prompt },
          ],
          temperature: 0.7,
          max_tokens: 300,
        }),
      },
      ENHANCE_TIMEOUT_MS
    );

    if (!upstream.ok) {
      await sendUpstreamJson(res, upstream, apiKey);
      return;
    }

    const data = (await upstream.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const enhanced = data?.choices?.[0]?.message?.content?.trim();
    if (!enhanced) {
      res.status(502).json({
        error: { message: 'Enhancer returned an empty response. Try another model in Settings.' },
      });
      return;
    }
    const cleaned = enhanced.replace(/^["'`]+|["'`]+$/g, '').trim();
    res.json({ enhancedPrompt: cleaned, model });
  } catch (err) {
    handleProxyError(res, err, apiKey, '45 seconds');
  }
});

// 6. Safe Streaming Media Download Proxy (NO Authorization header forwarded, strict SSRF protection)
app.get('/api/agnes/download', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const rawFilename = typeof req.query.filename === 'string' ? req.query.filename : undefined;
  const isInline = req.query.inline === '1';

  if (!rawUrl) {
    res.status(400).json({ error: { message: 'Missing required url query parameter.' } });
    return;
  }

  const controller = new AbortController();
  let timerCleared = false;
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  const stopTimer = () => {
    if (!timerCleared) {
      timerCleared = true;
      clearTimeout(timer);
    }
  };

  let activeStream: Readable | null = null;
  res.on('close', () => {
    stopTimer();
    if (!res.writableEnded) {
      controller.abort();
      activeStream?.destroy();
    }
  });
  res.on('finish', stopTimer);

  try {
    let currentUrl = await assertSafeDownloadUrl(rawUrl);
    let upstream: globalThis.Response | null = null;

    for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop += 1) {
      const attempt = await fetch(currentUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime,*/*;q=0.1',
          'User-Agent': 'AgnesCreatorStudio/1.0',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (attempt.status >= 300 && attempt.status < 400) {
        const location = attempt.headers.get('location');
        await attempt.body?.cancel().catch(() => {});
        if (!location || hop === MAX_DOWNLOAD_REDIRECTS) {
          stopTimer();
          res.status(502).json({ error: { message: 'Too many or invalid redirects while downloading media.' } });
          return;
        }
        const nextHref = new URL(location, currentUrl).toString();
        currentUrl = await assertSafeDownloadUrl(nextHref);
        continue;
      }

      upstream = attempt;
      break;
    }

    if (!upstream) {
      stopTimer();
      res.status(502).json({ error: { message: 'Unable to fetch media file.' } });
      return;
    }

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      stopTimer();
      res.status(upstream.status).json({
        error: {
          message:
            upstream.status === 403 || upstream.status === 404
              ? 'Media link has expired or is no longer available.'
              : `Media host returned HTTP ${upstream.status}.`,
        },
      });
      return;
    }

    const rawContentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const mimeType = rawContentType.split(';')[0].trim();
    const isAllowedMedia =
      (mimeType.startsWith('image/') && mimeType !== 'image/svg+xml') ||
      mimeType.startsWith('video/');

    if (!isAllowedMedia) {
      await upstream.body?.cancel().catch(() => {});
      stopTimer();
      res.status(415).json({
        error: { message: 'Remote file is not a supported raster image or video format.' },
      });
      return;
    }

    const contentLengthHeader = upstream.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_DOWNLOAD_BYTES) {
        await upstream.body?.cancel().catch(() => {});
        stopTimer();
        res.status(413).json({ error: { message: 'Media file exceeds the 150 MB download limit.' } });
        return;
      }
      if (Number.isFinite(declaredLength) && declaredLength >= 0) {
        res.setHeader('Content-Length', String(declaredLength));
      }
    }

    const safeName = sanitizeFilename(rawFilename, mimeType);
    res.setHeader('Content-Type', mimeType);
    res.setHeader(
      'Content-Disposition',
      `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`
    );
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Accel-Buffering', 'no');

    if (!upstream.body) {
      stopTimer();
      res.end();
      return;
    }

    // Stream directly from upstream Web ReadableStream to Express response (avoids buffering >4.5 MB on Vercel)
    const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    activeStream = nodeStream;
    let totalBytes = 0;

    nodeStream.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_DOWNLOAD_BYTES) {
        stopTimer();
        controller.abort();
        nodeStream.destroy(new Error('Media file exceeded size limit.'));
      }
    });

    nodeStream.on('end', () => {
      stopTimer();
    });

    nodeStream.on('error', () => {
      stopTimer();
      if (!res.headersSent) {
        res.status(502).json({ error: { message: 'Download stream interrupted.' } });
      } else if (!res.writableEnded) {
        res.destroy();
      }
    });

    nodeStream.pipe(res);
  } catch (err) {
    stopTimer();
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
    if (res.headersSent) {
      if (!res.writableEnded) res.destroy();
      return;
    }
    if (isAbort) {
      res.status(504).json({ error: { message: 'Media download timed out.' } });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Download rejected.';
    const isBlocked =
      msg.includes('HTTPS') ||
      msg.includes('blocked') ||
      msg.includes('private') ||
      msg.includes('Malformed') ||
      msg.includes('credentials') ||
      msg.includes('Invalid');
    res.status(isBlocked ? 400 : 502).json({ error: { message: msg } });
  }
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: { message: 'API route not found.' } });
});

app.use('/api', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.too.large') {
    res.status(413).json({
      error: {
        message: 'Request payload is too large. Keep combined reference images under 3.8 MB or use public HTTPS URLs.',
      },
    });
    return;
  }
  if (err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 400) {
    res.status(400).json({ error: { message: 'Malformed JSON request body.' } });
    return;
  }
  next(err);
});

export default app;
