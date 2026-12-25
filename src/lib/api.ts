import type {
  AgnesRegion,
  ImageModelId,
  ImageRatio,
  ImageResponseFormat,
  ImageSizeTier,
  TempUploadHost,
  VideoJobRequestSnapshot,
  VideoModelId,
} from '../types/agnes';

export class AgnesApiError extends Error {
  status: number;
  retryAfterSeconds?: number;
  code?: string;
  url?: string;
  contentType?: string;
  field?: string;

  constructor(
    message: string,
    status: number,
    options?: {
      retryAfterSeconds?: number;
      code?: string;
      url?: string;
      contentType?: string;
      field?: string;
    }
  ) {
    super(message);
    this.name = 'AgnesApiError';
    this.status = status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.code = options?.code;
    this.url = options?.url;
    this.contentType = options?.contentType;
    this.field = options?.field;
  }
}

function buildHeaders(apiKey: string, region: AgnesRegion, withJson = false): HeadersInit {
  const headers: Record<string, string> = {
    'x-agnes-api-key': apiKey.trim(),
    'x-agnes-region': region,
    Accept: 'application/json',
  };
  if (withJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const asNumber = Number(headerValue);
  if (Number.isFinite(asNumber) && asNumber > 0) return Math.ceil(asNumber);
  const asDate = Date.parse(headerValue);
  if (Number.isFinite(asDate)) {
    const diffSec = Math.ceil((asDate - Date.now()) / 1000);
    return diffSec > 0 ? diffSec : undefined;
  }
  return undefined;
}

function extractErrorDetails(
  payload: unknown,
  status: number
): { message: string; code?: string; url?: string; contentType?: string; field?: string } {
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (obj.error && typeof obj.error === 'object') {
      const errObj = obj.error as Record<string, unknown>;
      const msg = typeof errObj.message === 'string' ? errObj.message : undefined;
      const code = typeof errObj.code === 'string' ? errObj.code : undefined;
      const url = typeof errObj.url === 'string' ? errObj.url : undefined;
      const contentType = typeof errObj.contentType === 'string' ? errObj.contentType : undefined;
      const field = typeof errObj.field === 'string' ? errObj.field : undefined;
      if (msg) return { message: msg, code, url, contentType, field };
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return { message: obj.message.trim() };
    }
    if (typeof obj.detail === 'string' && obj.detail.trim()) {
      return { message: obj.detail.trim() };
    }
  }
  if (status === 401) return { message: 'Invalid API key. Check your key in the Key Manager.' };
  if (status === 403) return { message: 'Access denied for this model or endpoint.' };
  if (status === 429) return { message: 'Rate limit reached. Please wait a moment and try again.' };
  if (status === 504) return { message: 'Request timed out waiting for Agnes AI.' };
  if (status >= 500) return { message: `Agnes AI server error (HTTP ${status}). Please retry shortly.` };
  return { message: `Request failed (HTTP ${status}).` };
}

async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!res.ok) {
    const { message, code, url, contentType, field } = extractErrorDetails(data, res.status);
    throw new AgnesApiError(message, res.status, {
      retryAfterSeconds: parseRetryAfter(res.headers.get('retry-after')),
      code,
      url,
      contentType,
      field,
    });
  }
  return data as T;
}

export interface TestKeyResult {
  outcome: 'connected' | 'invalid' | 'warning';
  message: string;
  models: string[];
}

export async function testAgnesKey(apiKey: string, region: AgnesRegion): Promise<TestKeyResult> {
  try {
    const res = await fetch('/api/agnes/models', {
      method: 'GET',
      headers: buildHeaders(apiKey, region),
    });

    if (res.status === 401) {
      return {
        outcome: 'invalid',
        message: 'Invalid API key (HTTP 401). Double-check the key copied from Agnes AI.',
        models: [],
      };
    }

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (res.ok) {
      const list =
        parsed && typeof parsed === 'object' && Array.isArray((parsed as { data?: unknown[] }).data)
          ? (parsed as { data: Array<{ id?: unknown }> }).data
              .map((m) => (typeof m?.id === 'string' ? m.id : ''))
              .filter(Boolean)
          : [];
      return {
        outcome: 'connected',
        message:
          list.length > 0
            ? `Connected — ${list.length} model${list.length === 1 ? '' : 's'} visible on this endpoint.`
            : 'Connected to Agnes AI.',
        models: list,
      };
    }

    const { message } = extractErrorDetails(parsed, res.status);
    return {
      outcome: 'warning',
      message: `Models check returned HTTP ${res.status} (${message}). Your key is saved — generation endpoints may still work.`,
      models: [],
    };
  } catch {
    return {
      outcome: 'warning',
      message: 'Could not reach the models check right now. Your key is saved and you can still try generating.',
      models: [],
    };
  }
}

export interface GenerateImageParams {
  model: ImageModelId;
  prompt: string;
  size: ImageSizeTier;
  ratio: ImageRatio;
  responseFormat: ImageResponseFormat;
  images?: string[];
}

export interface GenerateImageResult {
  src: string;
  isBase64: boolean;
}

export async function generateImage(
  apiKey: string,
  region: AgnesRegion,
  params: GenerateImageParams
): Promise<GenerateImageResult> {
  const extraBody: Record<string, unknown> = {
    response_format: params.responseFormat,
  };
  if (params.images && params.images.length > 0) {
    extraBody.image = params.images;
  }

  const res = await fetch('/api/agnes/images', {
    method: 'POST',
    headers: buildHeaders(apiKey, region, true),
    body: JSON.stringify({
      model: params.model,
      prompt: params.prompt.trim(),
      size: params.size,
      ratio: params.ratio,
      extra_body: extraBody,
    }),
  });

  const data = await parseResponse<{
    data?: Array<{ url?: string; b64_json?: string }>;
    error?: { message?: string; code?: string } | null;
  }>(res);

  if (data?.error && typeof data.error === 'object') {
    throw new AgnesApiError(data.error.message || 'Image generation failed.', 400, {
      code: data.error.code,
    });
  }

  const first = data?.data?.[0];
  if (first?.url && typeof first.url === 'string') {
    return { src: first.url, isBase64: false };
  }
  if (first?.b64_json && typeof first.b64_json === 'string') {
    const clean = first.b64_json.startsWith('data:image/')
      ? first.b64_json
      : `data:image/png;base64,${first.b64_json}`;
    return { src: clean, isBase64: true };
  }

  throw new AgnesApiError('Agnes AI returned no image URL or Base64 data.', 502);
}

export interface CreateVideoResponse {
  videoId: string;
  status: string;
}

export async function createVideoJob(
  apiKey: string,
  region: AgnesRegion,
  payload: VideoJobRequestSnapshot
): Promise<CreateVideoResponse> {
  const body: Record<string, unknown> = {
    model: payload.model,
    prompt: payload.prompt.trim(),
    mode: payload.mode,
    seconds: String(payload.seconds),
    size: payload.size,
    n: 1,
  };

  // Omit aspect_ratio in keyframe mode; keep it for text and reference modes
  if (payload.mode !== 'keyframe') {
    body.aspect_ratio = payload.aspect_ratio;
  }

  if (payload.mode === 'keyframe') {
    if (payload.first_frame?.trim()) body.first_frame = payload.first_frame.trim();
    if (payload.last_frame?.trim()) body.last_frame = payload.last_frame.trim();
  } else if (payload.mode === 'reference') {
    if (payload.images && payload.images.length > 0) body.images = payload.images;
    if (payload.audios && payload.audios.length > 0) body.audios = payload.audios;
    if (payload.model === 'agnes-video-2.5' && payload.videos && payload.videos.length > 0) {
      body.videos = payload.videos;
    }
  }

  const res = await fetch('/api/agnes/videos', {
    method: 'POST',
    headers: buildHeaders(apiKey, region, true),
    body: JSON.stringify(body),
  });

  const data = await parseResponse<Record<string, unknown>>(res);

  if (data?.error && typeof data.error === 'object') {
    const errObj = data.error as { message?: string; code?: string };
    throw new AgnesApiError(errObj.message || 'Video submission failed.', 400, {
      code: errObj.code,
    });
  }

  const videoId =
    typeof data.video_id === 'string' && data.video_id.trim() ? data.video_id.trim() : '';

  if (!videoId) {
    throw new AgnesApiError(
      'Agnes AI did not return a video_id for polling. Please inspect your request and try again.',
      502
    );
  }

  const status = typeof data.status === 'string' ? data.status : 'queued';
  return { videoId, status };
}

export interface VideoStatusResponse {
  status: string;
  progress: number;
  url?: string;
  error?: { code?: string; message?: string } | null;
}

export async function pollVideoJobStatus(
  apiKey: string,
  region: AgnesRegion,
  videoId: string,
  modelName: VideoModelId
): Promise<VideoStatusResponse> {
  const qs = new URLSearchParams({
    video_id: videoId,
    model_name: modelName,
  });

  const res = await fetch(`/api/agnes/videos/status?${qs.toString()}`, {
    method: 'GET',
    headers: buildHeaders(apiKey, region),
  });

  const data = await parseResponse<Record<string, unknown>>(res);

  let errorObj: { code?: string; message?: string } | null = null;
  if (data.error !== null && data.error !== undefined) {
    if (typeof data.error === 'object') {
      const e = data.error as Record<string, unknown>;
      errorObj = {
        code: typeof e.code === 'string' ? e.code : undefined,
        message: typeof e.message === 'string' ? e.message : 'Video rendering failed.',
      };
    } else if (typeof data.error === 'string' && data.error.trim()) {
      errorObj = { message: data.error.trim() };
    }
  }

  const rawStatus = typeof data.status === 'string' ? data.status.toLowerCase().trim() : 'processing';
  const rawProgress = typeof data.progress === 'number' ? data.progress : Number(data.progress ?? 0);
  const progress = Number.isFinite(rawProgress)
    ? Math.max(0, Math.min(100, Math.round(rawProgress > 0 && rawProgress <= 1 ? rawProgress * 100 : rawProgress)))
    : 0;

  let url: string | undefined;
  if (typeof data.url === 'string' && data.url.trim()) {
    url = data.url.trim();
  } else if (data.metadata && typeof data.metadata === 'object') {
    const metaUrl = (data.metadata as Record<string, unknown>).url;
    if (typeof metaUrl === 'string' && metaUrl.trim()) {
      url = metaUrl.trim();
    }
  }

  return { status: rawStatus, progress, url, error: errorObj };
}

export async function enhancePrompt(
  apiKey: string,
  region: AgnesRegion,
  prompt: string,
  kind: 'image' | 'video',
  model: string
): Promise<{ enhancedPrompt: string; model: string }> {
  const res = await fetch('/api/agnes/enhance', {
    method: 'POST',
    headers: buildHeaders(apiKey, region, true),
    body: JSON.stringify({
      prompt: prompt.trim(),
      kind,
      model: model.trim() || 'agnes-2.5-flash',
    }),
  });
  return parseResponse<{ enhancedPrompt: string; model: string }>(res);
}

export interface TempUploadResult {
  url: string;
  host: TempUploadHost;
  expiresNote: string;
  contentType?: string;
}

export async function uploadTempMedia(
  fileOrBlob: Blob,
  filename: string,
  imgbbApiKey?: string
): Promise<TempUploadResult> {
  const form = new FormData();
  form.append('file', fileOrBlob, filename);

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (imgbbApiKey && imgbbApiKey.trim()) {
    headers['x-imgbb-api-key'] = imgbbApiKey.trim();
  }

  const res = await fetch('/api/upload-temp', {
    method: 'POST',
    headers,
    body: form,
  });

  const data = await parseResponse<TempUploadResult>(res);
  if (!data?.url || !isPublicHttpsUrl(data.url)) {
    throw new AgnesApiError('Upload did not return a valid HTTPS URL.', 502);
  }
  return data;
}

export interface VerifyMediaResult {
  ok: boolean;
  status?: number;
  contentType?: string;
  error?: string;
}

export async function verifyMediaUrl(
  url: string,
  kind: 'image' | 'audio'
): Promise<VerifyMediaResult> {
  try {
    const res = await fetch('/api/agnes/verify-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ url: url.trim(), kind }),
    });
    const data = (await res.json()) as VerifyMediaResult;
    return data;
  } catch {
    return { ok: false, error: 'Could not run URL check right now.' };
  }
}

const VIDEO_IMAGE_MIN_PX = 256;
const VIDEO_IMAGE_MAX_SIDE = 2048;
// Keep strictly under 4 MB so multipart/form-data stays comfortably below Vercel's 4.5 MB body limit
const VIDEO_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const SERVERLESS_AUDIO_MAX_BYTES = 4 * 1024 * 1024;
export const IMAGE_REQUEST_MAX_JSON_BYTES = 3.8 * 1024 * 1024;

function canvasHasTransparency(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 4096)));
    const { data } = ctx.getImageData(0, 0, width, height);
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const alpha = data[(y * width + x) * 4 + 3];
        if (alpha < 250) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export async function prepareImageForVideoUpload(
  fileOrBlob: Blob,
  originalName: string
): Promise<{ blob: Blob; filename: string; width: number; height: number; resized: boolean }> {
  const rawType = (fileOrBlob.type || '').toLowerCase();
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(rawType)) {
    throw new Error('Only JPEG, PNG, and WebP images are supported for Agnes Video.');
  }

  const objectUrl = URL.createObjectURL(fileOrBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image.'));
      el.src = objectUrl;
    });

    const origW = img.naturalWidth;
    const origH = img.naturalHeight;

    if (origW < VIDEO_IMAGE_MIN_PX || origH < VIDEO_IMAGE_MIN_PX) {
      throw new Error(
        `Image is ${origW}×${origH} px. Agnes Video requires both width and height to be at least ${VIDEO_IMAGE_MIN_PX} px.`
      );
    }

    let targetW = origW;
    let targetH = origH;
    let resized = false;
    if (origW > VIDEO_IMAGE_MAX_SIDE || origH > VIDEO_IMAGE_MAX_SIDE) {
      const scale = Math.min(VIDEO_IMAGE_MAX_SIDE / origW, VIDEO_IMAGE_MAX_SIDE / origH);
      targetW = Math.max(VIDEO_IMAGE_MIN_PX, Math.round(origW * scale));
      targetH = Math.max(VIDEO_IMAGE_MIN_PX, Math.round(origH * scale));
      resized = true;
    }

    const stem = originalName.replace(/\.[^.]+$/, '') || 'frame';

    // Draw once at target dimensions to check whether transparency is actually present
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = targetW;
    probeCanvas.height = targetH;
    const probeCtx = probeCanvas.getContext('2d');
    if (!probeCtx) {
      throw new Error('Canvas is unavailable in this browser.');
    }
    probeCtx.drawImage(img, 0, 0, targetW, targetH);

    const needsAlpha =
      (rawType === 'image/png' || rawType === 'image/webp') &&
      canvasHasTransparency(probeCtx, targetW, targetH);

    // If PNG/WebP with real transparency is already small and within 2048px, keep as PNG
    if (needsAlpha && !resized && fileOrBlob.size <= VIDEO_IMAGE_MAX_BYTES) {
      const pngBlob = await new Promise<Blob | null>((resolve) =>
        probeCanvas.toBlob(resolve, 'image/png')
      );
      if (pngBlob && pngBlob.size <= VIDEO_IMAGE_MAX_BYTES) {
        return {
          blob: pngBlob,
          filename: `${stem}.png`,
          width: targetW,
          height: targetH,
          resized: false,
        };
      }
    }

    // If already JPEG, within 2048px, and well under 4.5 MB, keep original untouched
    if (
      !needsAlpha &&
      (rawType === 'image/jpeg' || rawType === 'image/jpg') &&
      !resized &&
      fileOrBlob.size <= VIDEO_IMAGE_MAX_BYTES
    ) {
      return {
        blob: fileOrBlob,
        filename: `${stem}.jpg`,
        width: targetW,
        height: targetH,
        resized: false,
      };
    }

    // Encode PNG if transparency is truly needed (stepping down dimensions if > 4.5 MB),
    // otherwise JPEG quality 0.9 stepping down only if needed to stay under 4.5 MB.
    let currentW = targetW;
    let currentH = targetH;
    let outBlob: Blob | null = null;

    if (needsAlpha) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const canvas = document.createElement('canvas');
        canvas.width = currentW;
        canvas.height = currentH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas is unavailable in this browser.');
        ctx.drawImage(img, 0, 0, currentW, currentH);
        const png = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/png')
        );
        if (png && png.size <= VIDEO_IMAGE_MAX_BYTES) {
          return {
            blob: png,
            filename: `${stem}.png`,
            width: currentW,
            height: currentH,
            resized: currentW !== origW || currentH !== origH,
          };
        }
        if (currentW > 512 && currentH > 512) {
          currentW = Math.max(VIDEO_IMAGE_MIN_PX, Math.round(currentW * 0.78));
          currentH = Math.max(VIDEO_IMAGE_MIN_PX, Math.round(currentH * 0.78));
        }
      }
    }

    currentW = targetW;
    currentH = targetH;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = currentW;
      canvas.height = currentH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable in this browser.');
      // Fill white behind any alpha before JPEG encode to avoid black background
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, currentW, currentH);
      ctx.drawImage(img, 0, 0, currentW, currentH);

      const quality = Math.max(0.48, 0.9 - attempt * 0.07);
      outBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality)
      );
      if (outBlob && outBlob.size <= VIDEO_IMAGE_MAX_BYTES) {
        return {
          blob: outBlob,
          filename: `${stem}.jpg`,
          width: currentW,
          height: currentH,
          resized: currentW !== origW || currentH !== origH || rawType !== 'image/jpeg',
        };
      }
      if (attempt >= 2 && currentW > 512 && currentH > 512) {
        currentW = Math.max(VIDEO_IMAGE_MIN_PX, Math.round(currentW * 0.78));
        currentH = Math.max(VIDEO_IMAGE_MIN_PX, Math.round(currentH * 0.78));
      }
    }

    throw new Error('Could not compress image under the 4 MB serverless upload limit. Try a smaller photo.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function dataUriToBlob(dataUri: string): Promise<Blob> {
  const res = await fetch(dataUri);
  if (!res.ok) {
    throw new Error('Could not read Base64 image data.');
  }
  return res.blob();
}

export function buildDownloadProxyUrl(remoteUrl: string, filename?: string): string {
  const qs = new URLSearchParams({ url: remoteUrl });
  if (filename) qs.set('filename', filename);
  return `/api/agnes/download?${qs.toString()}`;
}

export function triggerImageDownload(src: string, isBase64: boolean, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = isBase64 ? src : buildDownloadProxyUrl(src, filename);
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function triggerVideoDownload(remoteUrl: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = buildDownloadProxyUrl(remoteUrl, filename);
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function isPublicHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function estimateJsonByteLength(value: unknown): number {
  const json = JSON.stringify(value);
  return new TextEncoder().encode(json).length;
}

export function estimateImageRequestBytes(params: GenerateImageParams): number {
  const extraBody: Record<string, unknown> = {
    response_format: params.responseFormat,
  };
  if (params.images && params.images.length > 0) {
    extraBody.image = params.images;
  }
  return estimateJsonByteLength({
    model: params.model,
    prompt: params.prompt.trim(),
    size: params.size,
    ratio: params.ratio,
    extra_body: extraBody,
  });
}

async function renderCompressedDataUri(
  sourceUrl: string,
  maxDimension: number,
  quality: number,
  maxTargetChars: number,
  allowPng: boolean
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode the selected image.'));
    el.src = sourceUrl;
  });

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (width > maxDimension || height > maxDimension) {
    const scale = Math.min(maxDimension / width, maxDimension / height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas is unavailable in this browser.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  if (allowPng) {
    const pngUri = canvas.toDataURL('image/png');
    if (pngUri.length <= maxTargetChars) return pngUri;
  }

  // Adaptive JPEG compression loop until it fits within target character/byte budget
  let best = canvas.toDataURL('image/jpeg', quality);
  if (best.length <= maxTargetChars) return best;

  let curW = width;
  let curH = height;
  for (let step = 0; step < 6; step += 1) {
    const nextQuality = Math.max(0.42, quality - step * 0.08);
    if (step >= 2 && (curW > 480 || curH > 480)) {
      curW = Math.max(320, Math.round(curW * 0.78));
      curH = Math.max(320, Math.round(curH * 0.78));
      canvas.width = curW;
      canvas.height = curH;
      const retryCtx = canvas.getContext('2d');
      if (retryCtx) {
        retryCtx.fillStyle = '#FFFFFF';
        retryCtx.fillRect(0, 0, curW, curH);
        retryCtx.drawImage(img, 0, 0, curW, curH);
      }
    }
    best = canvas.toDataURL('image/jpeg', nextQuality);
    if (best.length <= maxTargetChars) return best;
  }

  return best;
}

export async function compressImageToDataUri(
  file: File,
  maxDimension = 1536,
  quality = 0.84,
  maxTargetBytes = 1.6 * 1024 * 1024
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (PNG, JPEG, or WebP).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const allowPng = file.type === 'image/png' && file.size < 900 * 1024;
    return await renderCompressedDataUri(
      objectUrl,
      maxDimension,
      quality,
      Math.max(120_000, Math.floor(maxTargetBytes)),
      allowPng
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressDataUriToBudget(
  dataUri: string,
  maxTargetBytes: number
): Promise<string> {
  if (!dataUri.startsWith('data:image/')) return dataUri;
  if (dataUri.length <= maxTargetBytes) return dataUri;
  return renderCompressedDataUri(
    dataUri,
    1280,
    0.78,
    Math.max(100_000, Math.floor(maxTargetBytes)),
    false
  );
}

export async function fitImageValuesToPayloadBudget(
  values: string[],
  overheadBytes: number,
  maxTotalBytes = IMAGE_REQUEST_MAX_JSON_BYTES
): Promise<{ values: string[]; compressed: boolean; totalBytes: number; overBudget: boolean }> {
  const dataIndices: number[] = [];
  let urlBytes = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (values[i].startsWith('data:image/')) {
      dataIndices.push(i);
    } else {
      urlBytes += values[i].length + 4;
    }
  }

  const computeTotal = (arr: string[]) =>
    overheadBytes + arr.reduce((sum, item) => sum + item.length + 4, 0);

  let working = [...values];
  let totalBytes = computeTotal(working);
  if (totalBytes <= maxTotalBytes || dataIndices.length === 0) {
    return { values: working, compressed: false, totalBytes, overBudget: totalBytes > maxTotalBytes };
  }

  const availableForData = Math.max(
    180_000,
    maxTotalBytes - overheadBytes - urlBytes - dataIndices.length * 16
  );
  const perImageBudget = Math.floor(availableForData / dataIndices.length);
  let compressed = false;

  for (const idx of dataIndices) {
    const current = working[idx];
    if (current.length > perImageBudget) {
      try {
        working[idx] = await compressDataUriToBudget(current, perImageBudget);
        compressed = true;
      } catch {
        // Leave item unchanged if browser cannot re-encode it
      }
    }
  }

  totalBytes = computeTotal(working);
  return {
    values: working,
    compressed,
    totalBytes,
    overBudget: totalBytes > maxTotalBytes,
  };
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatDurationClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}
