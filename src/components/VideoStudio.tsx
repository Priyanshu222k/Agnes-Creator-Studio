import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  VIDEO_ASPECT_RATIOS,
  VIDEO_MODELS,
  VIDEO_PRO_PRICE_PER_SEC,
  type GeneratedImage,
  type StudioSettings,
  type TempUploadHost,
  type ToastItem,
  type VideoAspectRatio,
  type VideoJob,
  type VideoJobRequestSnapshot,
  type VideoMediaItem,
  type VideoMode,
  type VideoModelId,
  type VideoSizeTier,
} from '../types/agnes';
import {
  AgnesApiError,
  SERVERLESS_AUDIO_MAX_BYTES,
  createVideoJob,
  enhancePrompt,
  formatDurationClock,
  formatRelativeTime,
  isPublicHttpsUrl,
  prepareImageForVideoUpload,
  triggerVideoDownload,
  uploadTempMedia,
  verifyMediaUrl,
} from '../lib/api';
import { PaidConfirmModal } from './PaidConfirmModal';

interface VideoStudioProps {
  apiKey: string;
  imgbbKey: string;
  settings: StudioSettings;
  jobs: VideoJob[];
  incomingImage: GeneratedImage | null;
  onConsumeIncomingImage: () => void;
  onJobCreated: (videoId: string, request: VideoJobRequestSnapshot, status: string) => void;
  onJobFailed?: (
    request: VideoJobRequestSnapshot,
    errorMessage: string,
    details?: { url?: string; contentType?: string; status?: number }
  ) => void;
  onPauseJob: (videoId: string) => void;
  onResumeJob: (videoId: string) => void;
  onRemoveJob: (videoId: string) => void;
  onClearFinishedJobs: () => void;
  onOpenKeyModal: () => void;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

const DURATION_OPTIONS = ['4', '5', '6', '7', '8', '9', '10', '11', '12'] as const;

const EXAMPLE_VIDEO_PROMPTS = [
  'Slow dolly-in toward a steaming ceramic teacup on a rain-streaked wooden windowsill at dusk, soft warm indoor lamp reflection, gentle droplets sliding down the glass.',
  'Aerial tracking shot gliding smoothly over terraced emerald rice fields in morning mist, soft golden sunbeams drifting across the valley, tranquil pacing.',
  'Minimalist studio turntable rotation of a matte black mechanical watch, crisp sweeping rim light revealing brushed steel edges and moving second hand.',
];

const HOST_LABELS: Record<TempUploadHost, string> = {
  imgbb: 'imgbb',
  pixelvault: 'pixelvault',
  litterbox: 'litterbox',
};

interface KeyframeMeta {
  host?: TempUploadHost;
  label?: string;
  checkStatus?: 'idle' | 'checking' | 'ok' | 'error';
  checkError?: string;
  contentType?: string;
}

const AUDIO_ACCEPT = 'audio/mpeg,audio/wav,audio/mp4,audio/ogg,.mp3,.wav,.m4a,.ogg';
const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
]);

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function getHostnameLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.split('/').filter(Boolean).pop();
    return tail ? decodeURIComponent(tail).slice(0, 32) : parsed.hostname;
  } catch {
    return 'Media URL';
  }
}

export function VideoStudio({
  apiKey,
  imgbbKey,
  settings,
  jobs,
  incomingImage,
  onConsumeIncomingImage,
  onJobCreated,
  onJobFailed,
  onPauseJob,
  onResumeJob,
  onRemoveJob,
  onClearFinishedJobs,
  onOpenKeyModal,
  onToast,
}: VideoStudioProps) {
  const [model, setModel] = useState<VideoModelId>('agnes-video-2.5-flash');
  const [mode, setMode] = useState<VideoMode>('text');
  const [prompt, setPrompt] = useState('');
  const [previousPrompt, setPreviousPrompt] = useState<string | null>(null);
  const [seconds, setSeconds] = useState<string>('5');
  const [size, setSize] = useState<VideoSizeTier>('720P');
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>('16:9');

  // Keyframe URLs & temporary upload metadata
  const [firstFrame, setFirstFrame] = useState('');
  const [firstFrameMeta, setFirstFrameMeta] = useState<KeyframeMeta | null>(null);
  const [lastFrame, setLastFrame] = useState('');
  const [lastFrameMeta, setLastFrameMeta] = useState<KeyframeMeta | null>(null);
  const firstCheckSeqRef = useRef(0);
  const lastCheckSeqRef = useRef(0);
  const [uploadingFirst, setUploadingFirst] = useState(false);
  const [uploadingLast, setUploadingLast] = useState(false);

  // Reference mode media items + manual URL drafts
  const [refImages, setRefImages] = useState<VideoMediaItem[]>([]);
  const [refImageDraft, setRefImageDraft] = useState('');
  const [showRefImageInput, setShowRefImageInput] = useState(true);
  const [uploadingRefImages, setUploadingRefImages] = useState(false);

  const [refAudios, setRefAudios] = useState<VideoMediaItem[]>([]);
  const [refAudioDraft, setRefAudioDraft] = useState('');
  const [showRefAudioInput, setShowRefAudioInput] = useState(false);
  const [uploadingRefAudios, setUploadingRefAudios] = useState(false);

  const [refVideo, setRefVideo] = useState('');

  const [handoffWarning, setHandoffWarning] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [paidConfirmOpen, setPaidConfirmOpen] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const firstFrameInputRef = useRef<HTMLInputElement | null>(null);
  const lastFrameInputRef = useRef<HTMLInputElement | null>(null);
  const refImagesInputRef = useRef<HTMLInputElement | null>(null);
  const refAudiosInputRef = useRef<HTMLInputElement | null>(null);

  const modelSpec = VIDEO_MODELS.find((m) => m.id === model) || VIDEO_MODELS[0];
  const isFlash = model === 'agnes-video-2.5-flash';

  useEffect(() => {
    if (settings.freeOnly && model === 'agnes-video-2.5') {
      setModel('agnes-video-2.5-flash');
      setSize('720P');
    }
  }, [settings.freeOnly, model]);

  useEffect(() => {
    if (isFlash) {
      if (size !== '720P') setSize('720P');
      if (refVideo) setRefVideo('');
      if (refImages.length > 5) setRefImages((prev) => prev.slice(0, 5));
    }
  }, [isFlash, size, refVideo, refImages.length]);

  // Handle "Send to Video Studio" handoff (now supports auto-uploaded tempUploadUrl for Base64 images)
  useEffect(() => {
    if (!incomingImage) return;
    setMode('keyframe');
    if (incomingImage.prompt && !prompt.trim()) {
      setPrompt(incomingImage.prompt);
    }

    if (incomingImage.tempUploadUrl && isPublicHttpsUrl(incomingImage.tempUploadUrl)) {
      setFirstFrame(incomingImage.tempUploadUrl);
      setFirstFrameMeta({
        host: incomingImage.tempUploadHost,
        label: 'From Image Studio',
        checkStatus: 'ok',
      });
      setHandoffWarning(null);
      onToast({
        tone: 'success',
        title: 'Prefilled first frame',
        description: `Uploaded via ${incomingImage.tempUploadHost || 'temporary host'} and verified ready to animate.`,
      });
    } else if (!incomingImage.isBase64 && isPublicHttpsUrl(incomingImage.src)) {
      setFirstFrame(incomingImage.src);
      setFirstFrameMeta({ label: 'From Image Studio', checkStatus: 'checking' });
      setHandoffWarning(null);
      void runKeyframeVerify('first', incomingImage.src);
      onToast({
        tone: 'info',
        title: 'Prefilled first frame',
        description: 'Switched to Keyframe mode with your generated image URL.',
      });
    } else {
      setHandoffWarning(
        'Could not automatically upload this Base64 image to a temporary host. Upload it manually with "Upload from Device" below, paste a direct HTTPS link, or add an ImgBB API key in Settings.'
      );
    }
    onConsumeIncomingImage();
  }, [incomingImage, onConsumeIncomingImage, onToast, prompt]);

  const hasActiveJobs = jobs.some((j) => j.status === 'queued' || j.status === 'processing');
  useEffect(() => {
    if (!hasActiveJobs) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [hasActiveJobs]);

  const completedJobs = jobs.filter((j) => j.status === 'completed' && j.url);
  const featuredJob =
    completedJobs.find((j) => j.videoId === selectedJobId) || completedJobs[0] || null;

  const runKeyframeVerify = async (slot: 'first' | 'last', rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    const seqRef = slot === 'first' ? firstCheckSeqRef : lastCheckSeqRef;
    const setMeta = slot === 'first' ? setFirstFrameMeta : setLastFrameMeta;
    const seq = ++seqRef.current;

    if (!isPublicHttpsUrl(trimmed)) {
      setMeta((prev) => ({
        ...prev,
        checkStatus: 'error',
        checkError: trimmed.startsWith('data:')
          ? 'Base64 data URIs are not accepted — upload from device or paste an HTTPS URL.'
          : 'URL must start with https:// and be publicly accessible.',
      }));
      return;
    }

    setMeta((prev) => ({ ...prev, checkStatus: 'checking', checkError: undefined }));
    const result = await verifyMediaUrl(trimmed, 'image');
    if (seqRef.current !== seq) return;
    if (result.ok) {
      setMeta((prev) => ({
        ...prev,
        checkStatus: 'ok',
        checkError: undefined,
        contentType: result.contentType,
      }));
    } else {
      setMeta((prev) => ({
        ...prev,
        checkStatus: 'error',
        contentType: result.contentType,
        checkError:
          result.error ||
          `URL did not return valid image/* content${result.contentType ? ` (${result.contentType})` : ''}.`,
      }));
    }
  };

  // --- Keyframe Uploads ---
  const handleKeyframeUpload = async (slot: 'first' | 'last', files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const setBusy = slot === 'first' ? setUploadingFirst : setUploadingLast;
    setBusy(true);
    try {
      const prepared = await prepareImageForVideoUpload(file, file.name);
      const uploaded = await uploadTempMedia(prepared.blob, prepared.filename, imgbbKey);
      if (slot === 'first') {
        firstCheckSeqRef.current += 1;
        setFirstFrame(uploaded.url);
        setFirstFrameMeta({
          host: uploaded.host,
          label: file.name,
          checkStatus: 'ok',
          contentType: uploaded.contentType,
        });
        setHandoffWarning(null);
      } else {
        lastCheckSeqRef.current += 1;
        setLastFrame(uploaded.url);
        setLastFrameMeta({
          host: uploaded.host,
          label: file.name,
          checkStatus: 'ok',
          contentType: uploaded.contentType,
        });
      }
      onToast({
        tone: 'success',
        title: `${slot === 'first' ? 'First' : 'Last'} frame uploaded`,
        description: prepared.resized
          ? `Resized to ${prepared.width}×${prepared.height} px · verified on ${HOST_LABELS[uploaded.host]}.`
          : `Verified on ${HOST_LABELS[uploaded.host]} · ${uploaded.expiresNote}.`,
      });
    } catch (err) {
      onToast({
        tone: 'error',
        title: 'Image upload failed',
        description: err instanceof Error ? err.message : 'Could not upload frame.',
      });
    } finally {
      setBusy(false);
      if (slot === 'first' && firstFrameInputRef.current) firstFrameInputRef.current.value = '';
      if (slot === 'last' && lastFrameInputRef.current) lastFrameInputRef.current.value = '';
    }
  };

  // --- Reference Image Uploads ---
  const handleRefImagesUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = modelSpec.maxReferenceImages - refImages.length;
    if (remaining <= 0) {
      onToast({
        tone: 'warning',
        title: `Maximum ${modelSpec.maxReferenceImages} images`,
        description: `Remove a reference image before adding another for ${model}.`,
      });
      return;
    }

    const selected = Array.from(files).slice(0, remaining);
    if (files.length > remaining) {
      onToast({
        tone: 'info',
        title: `Uploading first ${remaining} image${remaining === 1 ? '' : 's'}`,
        description: `${model} supports up to ${modelSpec.maxReferenceImages} reference images.`,
      });
    }

    setUploadingRefImages(true);
    let successCount = 0;
    try {
      for (const file of selected) {
        try {
          const prepared = await prepareImageForVideoUpload(file, file.name);
          const uploaded = await uploadTempMedia(prepared.blob, prepared.filename, imgbbKey);
          setRefImages((prev) => {
            if (prev.length >= modelSpec.maxReferenceImages) return prev;
            return [
              ...prev,
              {
                id: makeId('rimg'),
                url: uploaded.url,
                source: 'upload',
                host: uploaded.host,
                label: prepared.resized
                  ? `${file.name} (${prepared.width}×${prepared.height})`
                  : file.name,
                checkStatus: 'ok',
                contentType: uploaded.contentType,
              },
            ];
          });
          successCount += 1;
        } catch (err) {
          onToast({
            tone: 'error',
            title: `Skipped ${file.name}`,
            description: err instanceof Error ? err.message : 'Upload failed.',
          });
        }
      }
      if (successCount > 0) {
        onToast({
          tone: 'success',
          title: `Uploaded ${successCount} image${successCount === 1 ? '' : 's'}`,
          description: 'Added as temporary public HTTPS reference link(s).',
        });
      }
    } finally {
      setUploadingRefImages(false);
      if (refImagesInputRef.current) refImagesInputRef.current.value = '';
    }
  };

  const handleAddRefImageUrl = () => {
    const trimmed = refImageDraft.trim();
    if (!trimmed) {
      setShowRefImageInput(true);
      return;
    }
    if (!isPublicHttpsUrl(trimmed)) {
      onToast({
        tone: 'warning',
        title: 'HTTPS URL required',
        description: 'Paste a public link starting with https://.',
      });
      return;
    }
    if (refImages.length >= modelSpec.maxReferenceImages) {
      onToast({
        tone: 'warning',
        title: `Maximum ${modelSpec.maxReferenceImages} images`,
        description: `Remove a reference image first for ${model}.`,
      });
      return;
    }
    if (refImages.some((item) => item.url === trimmed)) {
      setRefImageDraft('');
      return;
    }
    const newId = makeId('rimg');
    setRefImages((prev) => [
      ...prev,
      {
        id: newId,
        url: trimmed,
        source: 'url',
        label: getHostnameLabel(trimmed),
        checkStatus: 'checking',
      },
    ]);
    setRefImageDraft('');
    void verifyMediaUrl(trimmed, 'image').then((result) => {
      setRefImages((prev) =>
        prev.map((item) =>
          item.id !== newId
            ? item
            : result.ok
              ? {
                  ...item,
                  checkStatus: 'ok',
                  checkError: undefined,
                  contentType: result.contentType,
                }
              : {
                  ...item,
                  checkStatus: 'error',
                  contentType: result.contentType,
                  checkError:
                    result.error ||
                    `Did not return valid image/*${result.contentType ? ` (${result.contentType})` : ''}.`,
                }
        )
      );
    });
  };

  // --- Reference Audio Uploads ---
  const handleRefAudiosUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = 3 - refAudios.length;
    if (remaining <= 0) {
      onToast({
        tone: 'warning',
        title: 'Maximum 3 audio files',
        description: 'Remove an audio reference before uploading another.',
      });
      return;
    }

    const selected = Array.from(files).slice(0, remaining);
    if (files.length > remaining) {
      onToast({
        tone: 'info',
        title: `Uploading first ${remaining} audio file${remaining === 1 ? '' : 's'}`,
        description: 'Up to 3 reference audio links are supported.',
      });
    }

    setUploadingRefAudios(true);
    let successCount = 0;
    try {
      for (const file of selected) {
        const mime = (file.type || '').toLowerCase();
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const extAllowed = ['mp3', 'wav', 'm4a', 'mp4', 'ogg'].includes(ext);
        if (mime && !ALLOWED_AUDIO_MIMES.has(mime) && !extAllowed) {
          onToast({
            tone: 'error',
            title: `Skipped ${file.name}`,
            description: 'Only MP3, WAV, M4A/MP4, or OGG audio files are supported.',
          });
          continue;
        }
        if (file.size > SERVERLESS_AUDIO_MAX_BYTES) {
          onToast({
            tone: 'warning',
            title: `${file.name} exceeds 4 MB`,
            description:
              'Audio files over 4 MB exceed the serverless upload limit. Paste a direct public HTTPS audio URL instead.',
          });
          continue;
        }
        try {
          const uploaded = await uploadTempMedia(file, file.name);
          setRefAudios((prev) => {
            if (prev.length >= 3) return prev;
            return [
              ...prev,
              {
                id: makeId('raud'),
                url: uploaded.url,
                source: 'upload',
                host: uploaded.host,
                label: file.name,
                checkStatus: 'ok',
                contentType: uploaded.contentType,
              },
            ];
          });
          successCount += 1;
        } catch (err) {
          onToast({
            tone: 'error',
            title: `Skipped ${file.name}`,
            description: err instanceof Error ? err.message : 'Upload failed.',
          });
        }
      }
      if (successCount > 0) {
        onToast({
          tone: 'success',
          title: `Uploaded ${successCount} audio file${successCount === 1 ? '' : 's'}`,
          description: 'Added as temporary public HTTPS audio link(s).',
        });
      }
    } finally {
      setUploadingRefAudios(false);
      if (refAudiosInputRef.current) refAudiosInputRef.current.value = '';
    }
  };

  const handleAddRefAudioUrl = () => {
    const trimmed = refAudioDraft.trim();
    if (!trimmed) {
      setShowRefAudioInput(true);
      return;
    }
    if (!isPublicHttpsUrl(trimmed)) {
      onToast({
        tone: 'warning',
        title: 'HTTPS URL required',
        description: 'Paste a public audio link starting with https://.',
      });
      return;
    }
    if (refAudios.length >= 3) {
      onToast({
        tone: 'warning',
        title: 'Maximum 3 audio URLs',
        description: 'Remove an existing audio link first.',
      });
      return;
    }
    if (refAudios.some((item) => item.url === trimmed)) {
      setRefAudioDraft('');
      return;
    }
    const newId = makeId('raud');
    setRefAudios((prev) => [
      ...prev,
      {
        id: newId,
        url: trimmed,
        source: 'url',
        label: getHostnameLabel(trimmed),
        checkStatus: 'checking',
      },
    ]);
    setRefAudioDraft('');
    void verifyMediaUrl(trimmed, 'audio').then((result) => {
      setRefAudios((prev) =>
        prev.map((item) =>
          item.id !== newId
            ? item
            : result.ok
              ? {
                  ...item,
                  checkStatus: 'ok',
                  checkError: undefined,
                  contentType: result.contentType,
                }
              : {
                  ...item,
                  checkStatus: 'error',
                  contentType: result.contentType,
                  checkError:
                    result.error ||
                    `Did not return valid audio/*${result.contentType ? ` (${result.contentType})` : ''}.`,
                }
        )
      );
    });
  };

  const buildValidatedRequest = (): VideoJobRequestSnapshot | null => {
    if (!apiKey.trim()) {
      onToast({
        tone: 'info',
        title: 'API key required',
        description: 'Add your Agnes AI API key to submit video jobs.',
      });
      onOpenKeyModal();
      return null;
    }

    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      onToast({
        tone: 'warning',
        title: 'Prompt is empty',
        description: 'Describe the motion, subject, and scene for your video.',
      });
      return null;
    }

    const effectiveSize: VideoSizeTier = isFlash ? '720P' : size;
    const base: VideoJobRequestSnapshot = {
      model,
      prompt: cleanPrompt,
      mode,
      seconds: String(seconds),
      size: effectiveSize,
      ...(mode === 'keyframe' ? {} : { aspect_ratio: aspectRatio }),
    };

    if (mode === 'keyframe') {
      const f = firstFrame.trim();
      const l = lastFrame.trim();
      if (!f && !l) {
        onToast({
          tone: 'warning',
          title: 'Keyframe image required',
          description: 'Upload or paste at least a First Frame or Last Frame public HTTPS URL.',
        });
        return null;
      }
      if (f && !isPublicHttpsUrl(f)) {
        onToast({
          tone: 'warning',
          title: 'Invalid First Frame URL',
          description: 'Use a publicly accessible link starting with https://.',
        });
        return null;
      }
      if (l && !isPublicHttpsUrl(l)) {
        onToast({
          tone: 'warning',
          title: 'Invalid Last Frame URL',
          description: 'Use a publicly accessible link starting with https://.',
        });
        return null;
      }
      if (f) base.first_frame = f;
      if (l) base.last_frame = l;
    } else if (mode === 'reference') {
      const imgs = refImages.map((item) => item.url.trim()).filter(Boolean);
      const auds = refAudios.map((item) => item.url.trim()).filter(Boolean);
      const vids = !isFlash && refVideo.trim() ? [refVideo.trim()] : [];

      if (imgs.length === 0 && auds.length === 0) {
        onToast({
          tone: 'warning',
          title: 'Reference media required',
          description: 'Upload or add at least one public HTTPS image or audio URL.',
        });
        return null;
      }
      if (imgs.length > modelSpec.maxReferenceImages) {
        onToast({
          tone: 'warning',
          title: `Max ${modelSpec.maxReferenceImages} reference images`,
          description: `Remove extra images for ${model}.`,
        });
        return null;
      }
      if (auds.length > 3) {
        onToast({
          tone: 'warning',
          title: 'Max 3 reference audio URLs',
          description: 'Remove extra audio links before submitting.',
        });
        return null;
      }
      if ([...imgs, ...auds, ...vids].some((u) => !isPublicHttpsUrl(u))) {
        onToast({
          tone: 'warning',
          title: 'Invalid HTTPS URL',
          description: 'Every reference link must be a public https:// URL.',
        });
        return null;
      }
      if (imgs.length > 0) base.images = imgs;
      if (auds.length > 0) base.audios = auds;
      if (!isFlash && vids.length > 0) base.videos = vids;
    }

    return base;
  };

  const executeSubmit = async (payload: VideoJobRequestSnapshot) => {
    setSubmitting(true);
    try {
      const created = await createVideoJob(apiKey, settings.region, payload);
      onJobCreated(created.videoId, payload, created.status);
      onToast({
        tone: 'success',
        title: 'Video job queued',
        description: `Polling ${created.videoId} every 4 seconds. Saved locally so refreshing is safe.`,
      });
    } catch (err) {
      if (err instanceof AgnesApiError) {
        const isPreflight = Boolean(err.url || err.contentType || err.field);
        if (isPreflight) {
          onJobFailed?.(payload, err.message, {
            url: err.url,
            contentType: err.contentType,
            status: err.status,
          });
        }
        onToast({
          tone: err.status === 429 ? 'warning' : 'error',
          title:
            err.status === 401
              ? 'Invalid API key (401)'
              : err.status === 429
                ? 'Rate limit reached (429)'
                : isPreflight
                  ? 'Media URL check failed'
                  : `Submission failed (${err.status})`,
          description: err.message,
        });
      } else {
        onToast({
          tone: 'error',
          title: 'Submission failed',
          description: 'Could not submit video job. Check your connection and retry.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerateClick = () => {
    const payload = buildValidatedRequest();
    if (!payload) return;
    if (payload.model === 'agnes-video-2.5') {
      if (settings.freeOnly) {
        onToast({
          tone: 'warning',
          title: 'Free Only mode is active',
          description: 'Turn off Free Only in the top bar or Settings to use agnes-video-2.5.',
        });
        return;
      }
      setPaidConfirmOpen(true);
      return;
    }
    void executeSubmit(payload);
  };

  const handleConfirmPaid = () => {
    setPaidConfirmOpen(false);
    const payload = buildValidatedRequest();
    if (payload) {
      void executeSubmit(payload);
    }
  };

  const handleEnhance = async () => {
    if (!apiKey.trim()) {
      onToast({
        tone: 'info',
        title: 'API key required',
        description: 'Add your Agnes AI API key to enhance prompts.',
      });
      onOpenKeyModal();
      return;
    }
    if (!prompt.trim()) {
      onToast({
        tone: 'warning',
        title: 'Enter a short prompt first',
        description: 'Write a brief scene idea before enhancing.',
      });
      return;
    }
    setEnhancing(true);
    try {
      const res = await enhancePrompt(
        apiKey,
        settings.region,
        prompt,
        'video',
        settings.enhancerModel
      );
      setPreviousPrompt(prompt);
      setPrompt(res.enhancedPrompt);
      onToast({
        tone: 'success',
        title: 'Prompt enhanced',
        description: `Refined with ${res.model}.`,
      });
    } catch (err) {
      const msg =
        err instanceof AgnesApiError ? err.message : 'Could not enhance prompt right now.';
      onToast({
        tone: 'error',
        title: 'Prompt enhancer failed',
        description:
          err instanceof AgnesApiError && (err.status === 404 || err.status === 400)
            ? `${msg} You can change the enhancer model ID in Settings.`
            : msg,
      });
    } finally {
      setEnhancing(false);
    }
  };

  const handleLoadRegenerate = (job: VideoJob) => {
    const req = job.request;
    if (req.model === 'agnes-video-2.5' && settings.freeOnly) {
      setModel('agnes-video-2.5-flash');
      setSize('720P');
      onToast({
        tone: 'info',
        title: 'Loaded onto free flash model',
        description: 'Free Only is enabled, so resolution was set to 720P.',
      });
    } else {
      setModel(req.model);
      setSize(req.size);
    }
    setMode(req.mode);
    setPrompt(req.prompt);
    setSeconds(String(req.seconds));
    if (req.aspect_ratio) {
      setAspectRatio(req.aspect_ratio);
    }
    setFirstFrame(req.first_frame || '');
    setFirstFrameMeta(null);
    setLastFrame(req.last_frame || '');
    setLastFrameMeta(null);
    setRefImages(
      (req.images || []).map((url) => ({
        id: makeId('rimg'),
        url,
        source: 'url',
        label: getHostnameLabel(url),
      }))
    );
    setRefAudios(
      (req.audios || []).map((url) => ({
        id: makeId('raud'),
        url,
        source: 'url',
        label: getHostnameLabel(url),
      }))
    );
    setRefVideo(req.videos?.[0] || '');
  };

  const handleCopyPrompt = async (job: VideoJob) => {
    try {
      await navigator.clipboard.writeText(job.prompt);
      setCopiedId(job.videoId);
      window.setTimeout(() => setCopiedId((c) => (c === job.videoId ? null : c)), 1800);
    } catch {
      onToast({ tone: 'error', title: 'Could not copy prompt' });
    }
  };

  const finishedCount = jobs.filter(
    (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'timed_out'
  ).length;

  const estimatedPaidCost = (
    (Number(seconds) || 5) * (VIDEO_PRO_PRICE_PER_SEC[size] ?? 0.04)
  ).toFixed(3);

  const anyUploading = uploadingFirst || uploadingLast || uploadingRefImages || uploadingRefAudios;

  return (
    <>
      <div className="mx-auto flex min-h-[calc(100dvh-5.5rem)] w-full max-w-[1600px] flex-col lg:min-h-[calc(100dvh-3.5rem)] lg:flex-row">
        {/* Left Controls Panel */}
        <aside className="w-full shrink-0 border-b border-white/[0.08] bg-[#0F1115] lg:w-[420px] lg:overflow-y-auto lg:border-r lg:border-b-0 xl:w-[460px]">
          <div className="space-y-6 p-4 pb-6 sm:p-5">
            {/* Model Selector */}
            <div>
              <span className="mb-2 block text-xs font-medium text-[#A1A8B3]">Model</span>
              <div className="divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.08] bg-[#0B0C0E]">
                {VIDEO_MODELS.map((spec) => {
                  const locked = spec.isPaid && settings.freeOnly;
                  const selected = model === spec.id;
                  return (
                    <button
                      key={spec.id}
                      type="button"
                      disabled={locked}
                      onClick={() => {
                        setModel(spec.id);
                        if (!spec.sizes.includes(size)) setSize('720P');
                      }}
                      className={`flex w-full items-start justify-between gap-3 px-3.5 py-3 text-left transition-colors ${
                        locked
                          ? 'cursor-not-allowed opacity-55'
                          : selected
                            ? spec.isPaid
                              ? 'bg-amber-500/[0.08]'
                              : 'bg-cyan-400/[0.08]'
                            : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-sm font-medium ${
                              selected ? 'text-[#F8FAFC]' : 'text-[#D1D5DB]'
                            }`}
                          >
                            {spec.name}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                              spec.isPaid
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {spec.badge}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-[#7D8590]">
                          {spec.id}
                          {locked ? ' · Locked by Free Only toggle' : ''}
                        </p>
                      </div>
                      {locked ? (
                        <Lock className="mt-1 h-4 w-4 shrink-0 text-amber-400/70" aria-hidden="true" />
                      ) : (
                        <span
                          aria-hidden="true"
                          className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? spec.isPaid
                                ? 'border-amber-400 bg-amber-400 text-[#110D04]'
                                : 'border-cyan-400 bg-cyan-400 text-[#081014]'
                              : 'border-white/20'
                          }`}
                        >
                          {selected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Generation Mode */}
            <div>
              <span className="mb-2 block text-xs font-medium text-[#A1A8B3]">Generation Mode</span>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/[0.08] bg-[#0B0C0E] p-1">
                {(
                  [
                    { id: 'text', label: 'Text' },
                    { id: 'keyframe', label: 'Keyframe' },
                    { id: 'reference', label: 'Reference' },
                  ] as const
                ).map((item) => {
                  const active = mode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMode(item.id)}
                      className={`h-9 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-[#1D2128] text-[#F8FAFC]'
                          : 'text-[#8B93A0] hover:text-[#E5E7EB]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Prompt */}
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label htmlFor="video-prompt-input" className="text-xs font-medium text-[#A1A8B3]">
                  Prompt
                </label>
                <div className="flex items-center gap-1.5">
                  {previousPrompt !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setPrompt(previousPrompt);
                        setPreviousPrompt(null);
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] px-2 text-[11px] font-medium text-[#A1A8B3] transition-colors hover:bg-white/[0.05] hover:text-[#F1F3F5]"
                    >
                      <Undo2 className="h-3 w-3" aria-hidden="true" />
                      Undo
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleEnhance}
                    disabled={enhancing || !prompt.trim()}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-cyan-400/30 bg-cyan-400/10 px-2.5 text-[11px] font-medium text-cyan-200 transition-colors hover:bg-cyan-400/20 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {enhancing ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                    )}
                    Enhance Prompt
                  </button>
                </div>
              </div>
              <textarea
                id="video-prompt-input"
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe subject, motion, camera movement, lighting, and pacing..."
                className="w-full resize-y rounded-lg border border-white/[0.1] bg-[#0B0C0E] p-3 text-sm leading-relaxed text-[#F1F3F5] placeholder-[#6B7280] transition-colors focus:border-cyan-400/70 focus:outline-none"
              />
            </div>

            {/* Handoff warning if Base64 auto-upload failed */}
            {handoffWarning && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/[0.08] p-3 text-xs leading-relaxed text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                <p className="flex-1">{handoffWarning}</p>
                <button
                  type="button"
                  onClick={() => setHandoffWarning(null)}
                  aria-label="Dismiss warning"
                  className="shrink-0 rounded p-0.5 text-amber-300/80 hover:text-amber-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Keyframe Mode Inputs (Upload from Device + Manual URL) */}
            {mode === 'keyframe' && (
              <div className="space-y-4 border-t border-white/[0.06] pt-5">
                {/* First Frame */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="first-frame-url" className="text-xs font-medium text-[#A1A8B3]">
                      First Frame
                    </label>
                    <button
                      type="button"
                      onClick={() => firstFrameInputRef.current?.click()}
                      disabled={uploadingFirst}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-cyan-400/35 bg-cyan-400/10 px-2.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-400/20 disabled:opacity-50"
                    >
                      {uploadingFirst ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {uploadingFirst ? 'Uploading…' : 'Upload from Device'}
                    </button>
                    <input
                      ref={firstFrameInputRef}
                      type="file"
                      accept={IMAGE_ACCEPT}
                      className="hidden"
                      onChange={(e) => void handleKeyframeUpload('first', e.target.files)}
                    />
                  </div>

                  {firstFrame.trim() && isPublicHttpsUrl(firstFrame) && (
                    <div className="space-y-1.5 rounded-lg border border-white/[0.08] bg-[#0B0C0E] p-2">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={firstFrame}
                          alt="First frame preview"
                          referrerPolicy="no-referrer"
                          className="h-12 w-16 shrink-0 rounded bg-[#15181E] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#E5E7EB]">
                            {firstFrameMeta?.label || getHostnameLabel(firstFrame)}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                firstFrameMeta?.host
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-white/[0.08] text-[#A1A8B3]'
                              }`}
                            >
                              {firstFrameMeta?.host ? HOST_LABELS[firstFrameMeta.host] : 'url'}
                            </span>
                            <a
                              href={firstFrame.trim()}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-cyan-300 hover:text-cyan-200 hover:underline"
                            >
                              Open URL
                              <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                            </a>
                            {firstFrameMeta?.checkStatus === 'checking' && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-[#8B93A0]">
                                <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                                Checking…
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            firstCheckSeqRef.current += 1;
                            setFirstFrame('');
                            setFirstFrameMeta(null);
                          }}
                          aria-label="Remove first frame"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8B93A0] hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {firstFrameMeta?.checkStatus === 'error' && firstFrameMeta.checkError && (
                        <p className="flex items-start gap-1.5 rounded bg-rose-500/10 px-2 py-1 text-[11px] leading-snug text-rose-300">
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="break-words">{firstFrameMeta.checkError}</span>
                        </p>
                      )}
                    </div>
                  )}

                  <input
                    id="first-frame-url"
                    type="url"
                    value={firstFrame}
                    onChange={(e) => {
                      firstCheckSeqRef.current += 1;
                      setFirstFrame(e.target.value);
                      setFirstFrameMeta(null);
                    }}
                    onBlur={(e) => {
                      if (e.target.value.trim()) void runKeyframeVerify('first', e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && firstFrame.trim()) {
                        e.preventDefault();
                        void runKeyframeVerify('first', firstFrame);
                      }
                    }}
                    placeholder="Or paste public https:// image URL"
                    className="h-9 w-full rounded-lg border border-white/[0.1] bg-[#0B0C0E] px-3 text-xs text-[#F1F3F5] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none"
                  />
                  {firstFrame.trim() && !isPublicHttpsUrl(firstFrame) && firstFrameMeta?.checkError && (
                    <p className="text-[11px] text-rose-300">{firstFrameMeta.checkError}</p>
                  )}
                </div>

                {/* Last Frame */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="last-frame-url" className="text-xs font-medium text-[#A1A8B3]">
                      Last Frame (optional)
                    </label>
                    <button
                      type="button"
                      onClick={() => lastFrameInputRef.current?.click()}
                      disabled={uploadingLast}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-cyan-400/35 bg-cyan-400/10 px-2.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-400/20 disabled:opacity-50"
                    >
                      {uploadingLast ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {uploadingLast ? 'Uploading…' : 'Upload from Device'}
                    </button>
                    <input
                      ref={lastFrameInputRef}
                      type="file"
                      accept={IMAGE_ACCEPT}
                      className="hidden"
                      onChange={(e) => void handleKeyframeUpload('last', e.target.files)}
                    />
                  </div>

                  {lastFrame.trim() && isPublicHttpsUrl(lastFrame) && (
                    <div className="space-y-1.5 rounded-lg border border-white/[0.08] bg-[#0B0C0E] p-2">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={lastFrame}
                          alt="Last frame preview"
                          referrerPolicy="no-referrer"
                          className="h-12 w-16 shrink-0 rounded bg-[#15181E] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#E5E7EB]">
                            {lastFrameMeta?.label || getHostnameLabel(lastFrame)}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                lastFrameMeta?.host
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-white/[0.08] text-[#A1A8B3]'
                              }`}
                            >
                              {lastFrameMeta?.host ? HOST_LABELS[lastFrameMeta.host] : 'url'}
                            </span>
                            <a
                              href={lastFrame.trim()}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-cyan-300 hover:text-cyan-200 hover:underline"
                            >
                              Open URL
                              <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                            </a>
                            {lastFrameMeta?.checkStatus === 'checking' && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-[#8B93A0]">
                                <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                                Checking…
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            lastCheckSeqRef.current += 1;
                            setLastFrame('');
                            setLastFrameMeta(null);
                          }}
                          aria-label="Remove last frame"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8B93A0] hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {lastFrameMeta?.checkStatus === 'error' && lastFrameMeta.checkError && (
                        <p className="flex items-start gap-1.5 rounded bg-rose-500/10 px-2 py-1 text-[11px] leading-snug text-rose-300">
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="break-words">{lastFrameMeta.checkError}</span>
                        </p>
                      )}
                    </div>
                  )}

                  <input
                    id="last-frame-url"
                    type="url"
                    value={lastFrame}
                    onChange={(e) => {
                      lastCheckSeqRef.current += 1;
                      setLastFrame(e.target.value);
                      setLastFrameMeta(null);
                    }}
                    onBlur={(e) => {
                      if (e.target.value.trim()) void runKeyframeVerify('last', e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && lastFrame.trim()) {
                        e.preventDefault();
                        void runKeyframeVerify('last', lastFrame);
                      }
                    }}
                    placeholder="Or paste public https:// image URL"
                    className="h-9 w-full rounded-lg border border-white/[0.1] bg-[#0B0C0E] px-3 text-xs text-[#F1F3F5] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none"
                  />
                  {lastFrame.trim() && !isPublicHttpsUrl(lastFrame) && lastFrameMeta?.checkError && (
                    <p className="text-[11px] text-rose-300">{lastFrameMeta.checkError}</p>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-[#7D8590]">
                  Device uploads are resized to 256–2048 px, compressed under 4 MB, and verified as
                  valid image links. Keyless uploads share the server&apos;s hourly rate limit — add
                  a free ImgBB API key in Settings if you ever hit limits.
                </p>
              </div>
            )}

            {/* Reference Mode Inputs */}
            {mode === 'reference' && (
              <div className="space-y-5 border-t border-white/[0.06] pt-5">
                {/* Reference Images */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#A1A8B3]">
                      Reference Images{' '}
                      <span className="font-mono tabular-nums text-[#7D8590]">
                        ({refImages.length}/{modelSpec.maxReferenceImages})
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => refImagesInputRef.current?.click()}
                      disabled={uploadingRefImages || refImages.length >= modelSpec.maxReferenceImages}
                      className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-400/10 px-3 text-xs font-medium whitespace-nowrap text-cyan-200 transition-colors hover:bg-cyan-400/20 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {uploadingRefImages ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {uploadingRefImages ? 'Uploading…' : 'Upload from Device'}
                    </button>
                    <button
                      type="button"
                      disabled={refImages.length >= modelSpec.maxReferenceImages}
                      onClick={() => setShowRefImageInput((prev) => !prev)}
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-white/[0.1] bg-[#16191E] px-3 text-xs font-medium whitespace-nowrap text-[#E5E7EB] transition-colors hover:bg-[#1E2229] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add URL
                    </button>
                    <input
                      ref={refImagesInputRef}
                      type="file"
                      accept={IMAGE_ACCEPT}
                      multiple
                      className="hidden"
                      onChange={(e) => void handleRefImagesUpload(e.target.files)}
                    />
                  </div>

                  {showRefImageInput && refImages.length < modelSpec.maxReferenceImages && (
                    <div className="flex gap-1.5">
                      <input
                        type="url"
                        value={refImageDraft}
                        onChange={(e) => setRefImageDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddRefImageUrl();
                          }
                        }}
                        placeholder="https://example.com/reference.jpg"
                        className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0B0C0E] px-3 text-xs text-[#F1F3F5] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddRefImageUrl}
                        disabled={!refImageDraft.trim()}
                        className="h-9 shrink-0 rounded-lg border border-white/[0.1] bg-[#16191E] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#1E2229] disabled:opacity-40"
                      >
                        Add
                      </button>
                    </div>
                  )}

                  {refImages.length > 0 && (
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {refImages.map((item, idx) => (
                        <div
                          key={item.id}
                          className={`flex flex-col overflow-hidden rounded-lg border bg-[#0B0C0E] ${
                            item.checkStatus === 'error'
                              ? 'border-rose-500/50'
                              : 'border-white/[0.1]'
                          }`}
                        >
                          <div className="relative aspect-[4/3] w-full bg-[#15181E]">
                            <img
                              src={item.url}
                              alt={item.label || `Reference ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setRefImages((prev) => prev.filter((r) => r.id !== item.id))
                              }
                              aria-label={`Remove reference image ${idx + 1}`}
                              className="absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white transition-colors hover:bg-rose-500"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                          <div className="space-y-1 p-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span
                                className={`truncate rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                  item.host
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-white/[0.08] text-[#A1A8B3]'
                                }`}
                              >
                                {item.host ? HOST_LABELS[item.host] : `url #${idx + 1}`}
                              </span>
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-medium text-cyan-300 hover:text-cyan-200 hover:underline"
                              >
                                Open URL
                                <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                              </a>
                            </div>
                            {item.checkStatus === 'checking' && (
                              <p className="inline-flex items-center gap-1 text-[10px] text-[#8B93A0]">
                                <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                                Checking…
                              </p>
                            )}
                            {item.checkStatus === 'error' && item.checkError && (
                              <p className="rounded bg-rose-500/10 px-1.5 py-1 text-[10px] leading-snug text-rose-300 break-words">
                                {item.checkError}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Reference Audio */}
                <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#A1A8B3]">
                      Reference Audio{' '}
                      <span className="font-mono tabular-nums text-[#7D8590]">
                        ({refAudios.length}/3)
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => refAudiosInputRef.current?.click()}
                      disabled={uploadingRefAudios || refAudios.length >= 3}
                      className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-400/10 px-3 text-xs font-medium whitespace-nowrap text-cyan-200 transition-colors hover:bg-cyan-400/20 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {uploadingRefAudios ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {uploadingRefAudios ? 'Uploading…' : 'Upload from Device'}
                    </button>
                    <button
                      type="button"
                      disabled={refAudios.length >= 3}
                      onClick={() => setShowRefAudioInput((prev) => !prev)}
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-white/[0.1] bg-[#16191E] px-3 text-xs font-medium whitespace-nowrap text-[#E5E7EB] transition-colors hover:bg-[#1E2229] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add URL
                    </button>
                    <input
                      ref={refAudiosInputRef}
                      type="file"
                      accept={AUDIO_ACCEPT}
                      multiple
                      className="hidden"
                      onChange={(e) => void handleRefAudiosUpload(e.target.files)}
                    />
                  </div>

                  {showRefAudioInput && refAudios.length < 3 && (
                    <div className="flex gap-1.5">
                      <input
                        type="url"
                        value={refAudioDraft}
                        onChange={(e) => setRefAudioDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddRefAudioUrl();
                          }
                        }}
                        placeholder="https://example.com/audio.mp3"
                        className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0B0C0E] px-3 text-xs text-[#F1F3F5] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddRefAudioUrl}
                        disabled={!refAudioDraft.trim()}
                        className="h-9 shrink-0 rounded-lg border border-white/[0.1] bg-[#16191E] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#1E2229] disabled:opacity-40"
                      >
                        Add
                      </button>
                    </div>
                  )}

                  {refAudios.length > 0 && (
                    <div className="space-y-1.5">
                      {refAudios.map((item, idx) => (
                        <div
                          key={item.id}
                          className={`space-y-1.5 rounded-lg border bg-[#0B0C0E] px-3 py-2 ${
                            item.checkStatus === 'error'
                              ? 'border-rose-500/50'
                              : 'border-white/[0.08]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <Music className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium text-[#E5E7EB]">
                                {item.label || `Audio ${idx + 1}`}
                              </p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                    item.host
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'bg-white/[0.08] text-[#A1A8B3]'
                                  }`}
                                >
                                  {item.host ? HOST_LABELS[item.host] : 'url'}
                                </span>
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-medium text-cyan-300 hover:text-cyan-200 hover:underline"
                                >
                                  Open URL
                                  <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                                </a>
                                {item.checkStatus === 'checking' && (
                                  <span className="inline-flex items-center gap-1 text-[10px] text-[#8B93A0]">
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                                    Checking…
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setRefAudios((prev) => prev.filter((r) => r.id !== item.id))
                              }
                              aria-label={`Remove audio ${idx + 1}`}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8B93A0] hover:bg-rose-500/15 hover:text-rose-300"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {item.checkStatus === 'error' && item.checkError && (
                            <p className="rounded bg-rose-500/10 px-2 py-1 text-[11px] leading-snug text-rose-300 break-words">
                              {item.checkError}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Reference Video (HIDDEN completely for agnes-video-2.5-flash) */}
                {modelSpec.supportsReferenceVideo && (
                  <div className="border-t border-white/[0.06] pt-4">
                    <label
                      htmlFor="ref-video-url"
                      className="mb-1.5 block text-xs font-medium text-[#A1A8B3]"
                    >
                      Reference Video (optional, max 1)
                    </label>
                    <input
                      id="ref-video-url"
                      type="url"
                      value={refVideo}
                      onChange={(e) => setRefVideo(e.target.value)}
                      placeholder="https://example.com/reference.mp4"
                      className="h-9 w-full rounded-lg border border-white/[0.1] bg-[#0B0C0E] px-3 text-xs text-[#F1F3F5] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none"
                    />
                  </div>
                )}

                <p className="text-xs leading-relaxed text-[#7D8590]">
                  Agnes AI requires public HTTPS media links. Uploaded images are compressed under 4
                  MB; for audio files over 4 MB, paste a direct public HTTPS URL. Keyless uploads
                  share the server&apos;s hourly rate limit — add a free ImgBB key in Settings if
                  needed.
                </p>
              </div>
            )}

            {/* Duration (string "4" to "12") */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label htmlFor="video-seconds" className="text-xs font-medium text-[#A1A8B3]">
                  Duration
                </label>
                <span className="font-mono text-xs font-semibold tabular-nums text-cyan-300">
                  {seconds}s
                </span>
              </div>
              <input
                id="video-seconds"
                type="range"
                min={4}
                max={12}
                step={1}
                value={Number(seconds)}
                onChange={(e) => setSeconds(String(e.target.value))}
                className="w-full accent-cyan-400"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-[#6B7280]">
                {DURATION_OPTIONS.filter((d) => ['4', '6', '8', '10', '12'].includes(d)).map(
                  (d) => (
                    <span key={d}>{d}s</span>
                  )
                )}
              </div>
            </div>

            {/* Resolution */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-[#A1A8B3]">Resolution</span>
                {isFlash && (
                  <span className="text-[11px] text-[#7D8590]">Locked to 720P on Flash</span>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(['720P', '1080P', '1K', '2K'] as VideoSizeTier[]).map((tier) => {
                  const allowed = modelSpec.sizes.includes(tier);
                  const selected = size === tier;
                  return (
                    <button
                      key={tier}
                      type="button"
                      disabled={!allowed}
                      onClick={() => setSize(tier)}
                      className={`h-9 rounded-lg border font-mono text-xs font-medium tabular-nums transition-colors ${
                        !allowed
                          ? 'cursor-not-allowed border-white/[0.05] bg-[#0B0C0E]/50 text-[#4B5563]'
                          : selected
                            ? 'border-cyan-400/70 bg-cyan-400/15 text-cyan-200'
                            : 'border-white/[0.08] bg-[#0B0C0E] text-[#A1A8B3] hover:border-white/20 hover:text-[#F1F3F5]'
                      }`}
                    >
                      {tier}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Aspect Ratio */}
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#A1A8B3]">Aspect Ratio</span>
                {mode === 'keyframe' && (
                  <span className="text-[11px] text-[#7D8590]">Omitted in Keyframe mode</span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {VIDEO_ASPECT_RATIOS.map((r) => {
                  const selected = mode !== 'keyframe' && aspectRatio === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      disabled={mode === 'keyframe'}
                      title={
                        mode === 'keyframe'
                          ? 'Aspect ratio is omitted in Keyframe mode so output follows your keyframe dimensions.'
                          : r === '9:16'
                            ? '2.5-series models can occasionally exhibit orientation quirks in 9:16.'
                            : undefined
                      }
                      onClick={() => setAspectRatio(r)}
                      className={`h-9 rounded-lg border font-mono text-xs tabular-nums transition-colors ${
                        mode === 'keyframe'
                          ? 'cursor-not-allowed border-white/[0.05] bg-[#0B0C0E]/50 text-[#4B5563]'
                          : selected
                            ? 'border-cyan-400/70 bg-cyan-400/15 text-cyan-200'
                            : 'border-white/[0.08] bg-[#0B0C0E] text-[#A1A8B3] hover:border-white/20 hover:text-[#F1F3F5]'
                      }`}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
              {mode === 'keyframe' ? (
                <p className="mt-2 text-xs leading-relaxed text-[#7D8590]">
                  Omitted from the request in Keyframe mode so the video follows your keyframe
                  dimensions.
                </p>
              ) : (
                aspectRatio === '9:16' && (
                  <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-amber-300/90">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Note: 2.5-series models may occasionally have orientation quirks on 9:16
                      vertical outputs.
                    </span>
                  </p>
                )
              )}
            </div>

            {/* Desktop Generate CTA */}
            <div className="hidden space-y-2 pt-1 lg:block">
              <button
                type="button"
                onClick={handleGenerateClick}
                disabled={submitting || anyUploading}
                className={`flex h-11 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  modelSpec.isPaid
                    ? 'bg-amber-400 text-[#110D04] hover:bg-amber-300 focus-visible:outline-amber-400'
                    : 'bg-cyan-400 text-[#081014] hover:bg-cyan-300 focus-visible:outline-cyan-400'
                }`}
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Submitting job…</span>
                  </>
                ) : anyUploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Finishing upload…</span>
                  </>
                ) : (
                  <>
                    <Film className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {modelSpec.isPaid
                        ? `Generate Video (~$${estimatedPaidCost})`
                        : 'Generate Video'}
                    </span>
                  </>
                )}
              </button>
              <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[#7D8590]">
                <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  Videos render asynchronously. Free-tier shared queues can take 5+ minutes; active
                  jobs stay saved if you refresh.
                </span>
              </p>
            </div>
          </div>
        </aside>

        {/* Right Preview & Job Monitor */}
        <section className="flex min-w-0 flex-1 flex-col bg-[#0B0C0E] pb-20 lg:pb-0">
          <div className="flex-1 space-y-6 p-4 sm:p-6 lg:p-8">
            {featuredJob && featuredJob.url ? (
              <div className="space-y-3.5">
                <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#07080A]">
                  <video
                    key={featuredJob.videoId}
                    src={featuredJob.url}
                    controls
                    playsInline
                    className="mx-auto max-h-[56dvh] w-full bg-black"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#8B93A0]">
                  <span className="font-mono text-[#D1D5DB]">{featuredJob.modelName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{featuredJob.mode}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{featuredJob.seconds}s</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{featuredJob.size}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{featuredJob.aspectRatio}</span>
                </div>
                <p className="text-sm leading-relaxed text-[#D1D5DB]">{featuredJob.prompt}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      triggerVideoDownload(
                        featuredJob.url!,
                        `agnes-video-${featuredJob.videoId}.mp4`
                      )
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1A1E24] px-3.5 text-xs font-medium text-[#F8FAFC] transition-colors hover:bg-[#232830]"
                  >
                    <Download className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                    Download MP4
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt(featuredJob)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/[0.05]"
                  >
                    {copiedId === featuredJob.videoId ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy Prompt
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLoadRegenerate(featuredJob)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/[0.05]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Regenerate
                  </button>
                </div>
              </div>
            ) : jobs.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.12] bg-[#0F1115]/60 px-6 py-16 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.08] bg-[#15181E]">
                  <Film className="h-5 w-5 text-cyan-400" aria-hidden="true" />
                </div>
                <h1 className="mt-4 text-lg font-semibold text-[#F8FAFC]">Video Studio</h1>
                <p className="mt-1.5 max-w-md text-sm leading-relaxed text-[#9CA3AF]">
                  {apiKey.trim()
                    ? 'Generate 4–12 second clips from text, first/last keyframes, or reference images and audio uploaded right from your device.'
                    : 'Connect your free Agnes AI API key to render 720P videos with agnes-video-2.5-flash.'}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  {!apiKey.trim() && (
                    <button
                      type="button"
                      onClick={onOpenKeyModal}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-cyan-400 px-4 text-xs font-semibold text-[#081014] transition-colors hover:bg-cyan-300"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      Connect API Key
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const pick =
                        EXAMPLE_VIDEO_PROMPTS[
                          Math.floor(Math.random() * EXAMPLE_VIDEO_PROMPTS.length)
                        ];
                      setPrompt(pick);
                    }}
                    className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#16191F] px-4 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-[#1E222A]"
                  >
                    Load Example Prompt
                  </button>
                </div>
              </div>
            ) : null}

            {/* Job Monitor */}
            {jobs.length > 0 && (
              <div className="space-y-3 border-t border-white/[0.08] pt-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#F1F3F5]">
                    Job Monitor{' '}
                    <span className="font-mono text-xs font-normal tabular-nums text-[#8B93A0]">
                      ({jobs.length})
                    </span>
                  </h2>
                  {finishedCount > 0 && (
                    <button
                      type="button"
                      onClick={onClearFinishedJobs}
                      className="text-xs font-medium text-[#8B93A0] transition-colors hover:text-[#E5E7EB]"
                    >
                      Clear finished
                    </button>
                  )}
                </div>

                {!apiKey.trim() && hasActiveJobs && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/[0.08] px-3.5 py-2.5 text-xs text-amber-200">
                    <span>
                      You have saved active video jobs. Add your API key to resume polling their
                      status.
                    </span>
                    <button
                      type="button"
                      onClick={onOpenKeyModal}
                      className="rounded-md bg-amber-400 px-2.5 py-1 text-xs font-semibold text-[#110D04]"
                    >
                      Add Key
                    </button>
                  </div>
                )}

                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#0F1115]">
                  {jobs.map((job) => {
                    const isActive = job.status === 'queued' || job.status === 'processing';
                    const isSelected = featuredJob?.videoId === job.videoId;
                    const elapsed = Math.max(0, nowTick - job.createdAt);

                    return (
                      <div
                        key={job.videoId}
                        className={`space-y-2.5 px-4 py-3.5 transition-colors ${
                          isSelected ? 'bg-cyan-400/[0.05]' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              {isActive && (
                                <span className="inline-flex items-center gap-1.5 font-medium text-cyan-300">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                  {job.status === 'queued' ? 'Queued' : 'Processing'}
                                </span>
                              )}
                              {job.status === 'completed' && (
                                <span className="inline-flex items-center gap-1 font-medium text-emerald-300">
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  Completed
                                </span>
                              )}
                              {job.status === 'failed' && (
                                <span className="inline-flex items-center gap-1 font-medium text-rose-400">
                                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                  Failed
                                </span>
                              )}
                              {(job.status === 'paused' || job.status === 'timed_out') && (
                                <span className="inline-flex items-center gap-1 font-medium text-amber-300">
                                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                  {job.status === 'paused' ? 'Paused' : 'Polling timed out'}
                                </span>
                              )}
                              <span className="text-[#6B7280]" aria-hidden="true">·</span>
                              <span className="font-mono text-[#A1A8B3]">{job.modelName}</span>
                              <span className="text-[#6B7280]" aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-[#A1A8B3]">
                                {job.seconds}s · {job.size} · {job.aspectRatio}
                              </span>
                              <span className="text-[#6B7280]" aria-hidden="true">·</span>
                              <span className="text-[#7D8590]">
                                {isActive
                                  ? formatDurationClock(elapsed)
                                  : formatRelativeTime(job.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#D1D5DB]">
                              {job.prompt}
                            </p>
                            <p className="mt-1 font-mono text-[11px] text-[#6B7280]">
                              ID: {job.videoId}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {isActive && (
                              <button
                                type="button"
                                onClick={() => onPauseJob(job.videoId)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.1] px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-white/[0.05]"
                              >
                                <Pause className="h-3 w-3" aria-hidden="true" />
                                Stop Waiting
                              </button>
                            )}
                            {(job.status === 'paused' || job.status === 'timed_out') && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!apiKey.trim()) {
                                    onOpenKeyModal();
                                    return;
                                  }
                                  onResumeJob(job.videoId);
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-400/10 px-2.5 text-xs font-medium text-cyan-200 hover:bg-cyan-400/20"
                              >
                                <Play className="h-3 w-3" aria-hidden="true" />
                                Resume Polling
                              </button>
                            )}
                            {job.status === 'completed' && job.url && (
                              <>
                                {!isSelected && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedJobId(job.videoId)}
                                    className="inline-flex h-8 items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-400/10 px-2.5 text-xs font-medium text-cyan-200 hover:bg-cyan-400/20"
                                  >
                                    <Play className="h-3 w-3" aria-hidden="true" />
                                    Preview
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    triggerVideoDownload(
                                      job.url!,
                                      `agnes-video-${job.videoId}.mp4`
                                    )
                                  }
                                  aria-label="Download MP4"
                                  className="flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.1] text-[#D1D5DB] hover:bg-white/[0.05]"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                            {(job.status === 'failed' || job.status === 'completed') && (
                              <button
                                type="button"
                                onClick={() => handleLoadRegenerate(job)}
                                aria-label="Load settings to regenerate"
                                title="Load settings to regenerate"
                                className="flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.1] text-[#D1D5DB] hover:bg-white/[0.05]"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onRemoveJob(job.videoId)}
                              aria-label="Remove job from list"
                              className="flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] text-[#8B93A0] hover:border-rose-500/40 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {isActive && (
                          <div className="space-y-1">
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                              <div
                                className="h-full origin-left rounded-full bg-cyan-400 transition-transform duration-500"
                                style={{
                                  transform: `scaleX(${Math.max(0.04, job.progress / 100)})`,
                                }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-[#7D8590]">
                              <span>Status: {job.rawStatus}</span>
                              <span className="font-mono tabular-nums">{job.progress}%</span>
                            </div>
                          </div>
                        )}

                        {job.errorMessage && (
                          <div className="space-y-1.5">
                            <p
                              className={`text-xs leading-relaxed ${
                                job.status === 'failed' ? 'text-rose-300' : 'text-amber-300'
                              }`}
                            >
                              {job.errorMessage}
                            </p>
                            {(job.failedUrl || job.failedContentType || job.failedStatus) && (
                              <div className="space-y-1 rounded border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5 text-[11px]">
                                {job.failedUrl && (
                                  <div className="flex items-center gap-1.5 text-[#D1D5DB]">
                                    <span className="shrink-0 text-[#9CA3AF]">URL:</span>
                                    {isPublicHttpsUrl(job.failedUrl) ? (
                                      <a
                                        href={job.failedUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="min-w-0 truncate font-mono text-cyan-300 hover:underline"
                                      >
                                        {job.failedUrl}
                                      </a>
                                    ) : (
                                      <span className="min-w-0 truncate font-mono text-rose-200">
                                        {job.failedUrl.slice(0, 64)}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {(job.failedContentType || job.failedStatus) && (
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] text-rose-200/90">
                                    {job.failedContentType && (
                                      <span>Content-Type: {job.failedContentType}</span>
                                    )}
                                    {job.failedStatus ? <span>HTTP {job.failedStatus}</span> : null}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Mobile Sticky Bottom Generate Bar */}
        <div className="fixed inset-x-0 bottom-0 z-20 flex h-14 items-center border-t border-white/[0.1] bg-[#0B0C0E]/95 px-3 backdrop-blur-md lg:hidden">
          <button
            type="button"
            onClick={handleGenerateClick}
            disabled={submitting || anyUploading}
            className={`flex h-10 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:opacity-60 ${
              modelSpec.isPaid
                ? 'bg-amber-400 text-[#110D04] hover:bg-amber-300'
                : 'bg-cyan-400 text-[#081014] hover:bg-cyan-300'
            }`}
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Submitting…</span>
              </>
            ) : anyUploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Finishing upload…</span>
              </>
            ) : (
              <>
                <Film className="h-4 w-4" aria-hidden="true" />
                <span>
                  {modelSpec.isPaid
                    ? `Generate Video (~$${estimatedPaidCost})`
                    : 'Generate Video'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      <PaidConfirmModal
        open={paidConfirmOpen}
        seconds={seconds}
        size={size}
        onCancel={() => setPaidConfirmOpen(false)}
        onConfirm={handleConfirmPaid}
      />
    </>
  );
}
