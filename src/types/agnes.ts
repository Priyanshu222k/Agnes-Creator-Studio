export type StudioTab = 'image' | 'video' | 'gallery' | 'settings';

export type AgnesRegion = 'global' | 'cn';

export type ImageResponseFormat = 'url' | 'b64_json';

export type KeyStatus = 'unconfigured' | 'unchecked' | 'connected' | 'invalid' | 'warning';

export type TempUploadHost = 'imgbb' | 'pixelvault' | 'litterbox';

export interface EndpointConfig {
  id: AgnesRegion;
  label: string;
  baseUrl: string;
  origin: string;
  description: string;
}

export const ENDPOINTS: Record<AgnesRegion, EndpointConfig> = {
  global: {
    id: 'global',
    label: 'Global (Default)',
    baseUrl: 'https://apihub.agnes-ai.com/v1',
    origin: 'https://apihub.agnes-ai.com',
    description: 'Recommended for international users.',
  },
  cn: {
    id: 'cn',
    label: 'China Mainland',
    baseUrl: 'https://api.agnes-ai.cn/v1',
    origin: 'https://api.agnes-ai.cn',
    description: 'Lower-latency endpoint for Mainland China.',
  },
};

export type ImageModelId =
  | 'agnes-image-2.5-flash'
  | 'agnes-image-2.1-flash'
  | 'agnes-image-2.0-flash';

export interface ImageModelSpec {
  id: ImageModelId;
  name: string;
  badge: string;
  badgeTone: 'free' | 'neutral';
  description: string;
  isPaid: boolean;
}

export const IMAGE_MODELS: ImageModelSpec[] = [
  {
    id: 'agnes-image-2.5-flash',
    name: 'Agnes Image 2.5 Flash',
    badge: 'Free promo · 1K–4K',
    badgeTone: 'free',
    description: 'Latest fast model with sharp detail and multi-image composition.',
    isPaid: false,
  },
  {
    id: 'agnes-image-2.1-flash',
    name: 'Agnes Image 2.1 Flash',
    badge: 'Free promo',
    badgeTone: 'free',
    description: 'Reliable generation for everyday creative prompts.',
    isPaid: false,
  },
  {
    id: 'agnes-image-2.0-flash',
    name: 'Agnes Image 2.0 Flash',
    badge: 'Legacy fast',
    badgeTone: 'neutral',
    description: 'Earlier lightweight model for quick iterations.',
    isPaid: false,
  },
];

export type ImageSizeTier = '1K' | '2K' | '3K' | '4K';
export const IMAGE_SIZES: ImageSizeTier[] = ['1K', '2K', '3K', '4K'];

export type ImageRatio = '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '3:2' | '2:3' | '21:9';
export const IMAGE_RATIOS: ImageRatio[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
];

export type ImageWorkflow = 'txt2img' | 'img2img';

export interface ReferenceImageItem {
  id: string;
  value: string; // Public HTTPS URL or compressed Base64 Data URI
  source: 'upload' | 'url' | 'studio';
  label: string;
}

export interface VideoMediaItem {
  id: string;
  url: string;
  source: 'upload' | 'url';
  host?: TempUploadHost;
  label?: string;
  checkStatus?: 'idle' | 'checking' | 'ok' | 'error';
  checkError?: string;
  contentType?: string;
}

export type VideoModelId = 'agnes-video-2.5-flash' | 'agnes-video-2.5';

export type VideoMode = 'text' | 'keyframe' | 'reference';

export type VideoSizeTier = '720P' | '1080P' | '1K' | '2K';

export type VideoAspectRatio = '16:9' | '4:3' | '3:4' | '1:1' | '21:9' | '9:16';

export const VIDEO_ASPECT_RATIOS: VideoAspectRatio[] = [
  '16:9',
  '4:3',
  '3:4',
  '1:1',
  '21:9',
  '9:16',
];

export interface VideoModelSpec {
  id: VideoModelId;
  name: string;
  badge: string;
  isPaid: boolean;
  description: string;
  sizes: VideoSizeTier[];
  maxReferenceImages: number;
  supportsReferenceVideo: boolean;
}

export const VIDEO_MODELS: VideoModelSpec[] = [
  {
    id: 'agnes-video-2.5-flash',
    name: 'Agnes Video 2.5 Flash',
    badge: 'Free promo · 720P only',
    isPaid: false,
    description: 'Free-tier video generator. Shared queue may take several minutes.',
    sizes: ['720P'],
    maxReferenceImages: 5,
    supportsReferenceVideo: false,
  },
  {
    id: 'agnes-video-2.5',
    name: 'Agnes Video 2.5',
    badge: 'Paid · up to 2K',
    isPaid: true,
    description: 'Higher-resolution model supporting 1080P, 1K, 2K, and video references.',
    sizes: ['720P', '1080P', '1K', '2K'],
    maxReferenceImages: 8,
    supportsReferenceVideo: true,
  },
];

export const VIDEO_PRO_PRICE_PER_SEC: Record<VideoSizeTier, number> = {
  '720P': 0.025,
  '1080P': 0.04,
  '1K': 0.04,
  '2K': 0.055,
};

export interface StudioSettings {
  region: AgnesRegion;
  freeOnly: boolean;
  responseFormat: ImageResponseFormat;
  enhancerModel: string;
}

export const DEFAULT_SETTINGS: StudioSettings = {
  region: 'global',
  freeOnly: true,
  responseFormat: 'url',
  enhancerModel: 'agnes-2.5-flash',
};

export interface GeneratedImage {
  id: string;
  kind: 'image';
  src: string;
  isBase64: boolean;
  prompt: string;
  model: ImageModelId;
  size: ImageSizeTier;
  ratio: ImageRatio;
  workflow: ImageWorkflow;
  referenceCount: number;
  createdAt: number;
  /** Temporary public HTTPS URL if auto-uploaded during Send to Video Studio */
  tempUploadUrl?: string;
  tempUploadHost?: TempUploadHost;
}

export interface GeneratedVideo {
  id: string;
  kind: 'video';
  videoId: string;
  url: string;
  prompt: string;
  model: VideoModelId;
  mode: VideoMode;
  seconds: string;
  size: VideoSizeTier;
  aspectRatio: VideoAspectRatio | 'auto';
  createdAt: number;
}

export type GalleryItem = GeneratedImage | GeneratedVideo;

export type VideoJobState =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'timed_out';

export interface VideoJobRequestSnapshot {
  model: VideoModelId;
  prompt: string;
  mode: VideoMode;
  seconds: string;
  size: VideoSizeTier;
  aspect_ratio?: VideoAspectRatio;
  first_frame?: string;
  last_frame?: string;
  images?: string[];
  audios?: string[];
  videos?: string[];
}

export interface VideoJob {
  videoId: string;
  modelName: VideoModelId;
  prompt: string;
  mode: VideoMode;
  seconds: string;
  size: VideoSizeTier;
  aspectRatio: VideoAspectRatio | 'auto';
  status: VideoJobState;
  rawStatus: string;
  progress: number;
  url?: string;
  errorMessage?: string;
  failedUrl?: string;
  failedContentType?: string;
  failedStatus?: number;
  createdAt: number;
  updatedAt: number;
  pollingStartedAt: number;
  nextPollAt?: number;
  retryDelayMs: number;
  request: VideoJobRequestSnapshot;
}

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'warning' | 'info';
  title: string;
  description?: string;
}
