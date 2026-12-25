import {
  DEFAULT_SETTINGS,
  type GalleryItem,
  type StudioSettings,
  type VideoJob,
} from '../types/agnes';

const KEY_STORAGE = 'agnes_studio_api_key';
const IMGBB_KEY_STORAGE = 'agnes_studio_imgbb_key';
const REMEMBER_STORAGE = 'agnes_studio_remember_key';
const SETTINGS_STORAGE = 'agnes_studio_settings';
const VIDEO_JOBS_STORAGE = 'agnes_studio_video_jobs';
const GALLERY_STORAGE = 'agnes_studio_gallery';

const MAX_GALLERY_ITEMS = 40;
const MAX_VIDEO_JOBS = 20;

export function loadApiKey(): { apiKey: string; remember: boolean } {
  try {
    const remember = window.localStorage.getItem(REMEMBER_STORAGE) === 'true';
    if (remember) {
      const localKey = window.localStorage.getItem(KEY_STORAGE) || '';
      if (localKey) return { apiKey: localKey, remember: true };
    }
    const sessionKey = window.sessionStorage.getItem(KEY_STORAGE) || '';
    return { apiKey: sessionKey, remember: false };
  } catch {
    return { apiKey: '', remember: false };
  }
}

export function saveApiKey(apiKey: string, remember: boolean): void {
  const trimmed = apiKey.trim();
  try {
    if (!trimmed) {
      window.sessionStorage.removeItem(KEY_STORAGE);
      window.localStorage.removeItem(KEY_STORAGE);
      window.localStorage.removeItem(REMEMBER_STORAGE);
      // Also clear remembered ImgBB key flag if Agnes key is removed? Move ImgBB key to sessionStorage for safety.
      const existingImgbb = window.localStorage.getItem(IMGBB_KEY_STORAGE);
      if (existingImgbb) {
        window.sessionStorage.setItem(IMGBB_KEY_STORAGE, existingImgbb);
        window.localStorage.removeItem(IMGBB_KEY_STORAGE);
      }
      return;
    }
    if (remember) {
      window.localStorage.setItem(KEY_STORAGE, trimmed);
      window.localStorage.setItem(REMEMBER_STORAGE, 'true');
      window.sessionStorage.removeItem(KEY_STORAGE);
      const sessionImgbb = window.sessionStorage.getItem(IMGBB_KEY_STORAGE);
      if (sessionImgbb) {
        window.localStorage.setItem(IMGBB_KEY_STORAGE, sessionImgbb);
        window.sessionStorage.removeItem(IMGBB_KEY_STORAGE);
      }
    } else {
      window.sessionStorage.setItem(KEY_STORAGE, trimmed);
      window.localStorage.removeItem(KEY_STORAGE);
      window.localStorage.removeItem(REMEMBER_STORAGE);
      const localImgbb = window.localStorage.getItem(IMGBB_KEY_STORAGE);
      if (localImgbb) {
        window.sessionStorage.setItem(IMGBB_KEY_STORAGE, localImgbb);
        window.localStorage.removeItem(IMGBB_KEY_STORAGE);
      }
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function loadImgbbKey(): string {
  try {
    const remember = window.localStorage.getItem(REMEMBER_STORAGE) === 'true';
    if (remember) {
      const localKey = window.localStorage.getItem(IMGBB_KEY_STORAGE) || '';
      if (localKey) return localKey;
    }
    return window.sessionStorage.getItem(IMGBB_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveImgbbKey(imgbbKey: string, remember: boolean): void {
  const trimmed = imgbbKey.trim();
  try {
    if (!trimmed) {
      window.sessionStorage.removeItem(IMGBB_KEY_STORAGE);
      window.localStorage.removeItem(IMGBB_KEY_STORAGE);
      return;
    }
    if (remember) {
      window.localStorage.setItem(IMGBB_KEY_STORAGE, trimmed);
      window.sessionStorage.removeItem(IMGBB_KEY_STORAGE);
    } else {
      window.sessionStorage.setItem(IMGBB_KEY_STORAGE, trimmed);
      window.localStorage.removeItem(IMGBB_KEY_STORAGE);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadSettings(): StudioSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;
    return {
      region: parsed.region === 'cn' ? 'cn' : 'global',
      freeOnly: typeof parsed.freeOnly === 'boolean' ? parsed.freeOnly : true,
      responseFormat: parsed.responseFormat === 'b64_json' ? 'b64_json' : 'url',
      enhancerModel:
        typeof parsed.enhancerModel === 'string' && parsed.enhancerModel.trim()
          ? parsed.enhancerModel.trim()
          : DEFAULT_SETTINGS.enhancerModel,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: StudioSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadVideoJobs(): VideoJob[] {
  try {
    const raw = window.localStorage.getItem(VIDEO_JOBS_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is VideoJob => Boolean(item && typeof item.videoId === 'string'))
      .slice(0, MAX_VIDEO_JOBS);
  } catch {
    return [];
  }
}

export function saveVideoJobs(jobs: VideoJob[]): void {
  try {
    window.localStorage.setItem(VIDEO_JOBS_STORAGE, JSON.stringify(jobs.slice(0, MAX_VIDEO_JOBS)));
  } catch {
    // Ignore storage errors
  }
}

export function loadGallery(): GalleryItem[] {
  try {
    const raw = window.localStorage.getItem(GALLERY_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is GalleryItem => Boolean(item && typeof item.id === 'string'))
      .slice(0, MAX_GALLERY_ITEMS);
  } catch {
    return [];
  }
}

export function saveGallery(items: GalleryItem[]): { trimmed: boolean } {
  const capped = items.slice(0, MAX_GALLERY_ITEMS);
  try {
    window.localStorage.setItem(GALLERY_STORAGE, JSON.stringify(capped));
    return { trimmed: false };
  } catch {
    let candidate = [...capped];
    while (candidate.length > 0) {
      const oldestB64Index = [...candidate]
        .reverse()
        .findIndex((item) => item.kind === 'image' && item.isBase64);
      if (oldestB64Index !== -1) {
        const realIdx = candidate.length - 1 - oldestB64Index;
        candidate.splice(realIdx, 1);
      } else {
        candidate.pop();
      }
      try {
        window.localStorage.setItem(GALLERY_STORAGE, JSON.stringify(candidate));
        return { trimmed: true };
      } catch {
        continue;
      }
    }
    return { trimmed: true };
  }
}
