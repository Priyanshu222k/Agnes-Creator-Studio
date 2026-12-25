import { useCallback, useEffect, useState } from 'react';
import { GalleryView } from './components/GalleryView';
import { Header } from './components/Header';
import { ImageStudio } from './components/ImageStudio';
import { KeyManagerModal } from './components/KeyManagerModal';
import { SettingsView } from './components/SettingsView';
import { ToastContainer } from './components/ToastContainer';
import { VideoStudio } from './components/VideoStudio';
import { useVideoJobs } from './hooks/useVideoJobs';
import {
  dataUriToBlob,
  isPublicHttpsUrl,
  prepareImageForVideoUpload,
  uploadTempMedia,
} from './lib/api';
import {
  loadApiKey,
  loadGallery,
  loadImgbbKey,
  loadSettings,
  saveApiKey,
  saveGallery,
  saveImgbbKey,
  saveSettings,
} from './lib/storage';
import type {
  GalleryItem,
  GeneratedImage,
  GeneratedVideo,
  KeyStatus,
  StudioSettings,
  StudioTab,
  ToastItem,
} from './types/agnes';

export default function App() {
  const [initialKey] = useState(() => loadApiKey());
  const [apiKey, setApiKey] = useState<string>(initialKey.apiKey);
  const [rememberKey, setRememberKey] = useState<boolean>(initialKey.remember);
  const [imgbbKey, setImgbbKey] = useState<string>(() => loadImgbbKey());
  const [keyStatus, setKeyStatus] = useState<KeyStatus>(() =>
    initialKey.apiKey ? 'unchecked' : 'unconfigured'
  );
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);

  const [settings, setSettings] = useState<StudioSettings>(() => loadSettings());
  const [activeTab, setActiveTab] = useState<StudioTab>('image');
  const [keyModalOpen, setKeyModalOpen] = useState(false);

  const [gallery, setGallery] = useState<GalleryItem[]>(() => loadGallery());
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Cross-studio handoffs
  const [incomingImageRef, setIncomingImageRef] = useState<{
    id: string;
    src: string;
    isBase64: boolean;
  } | null>(null);
  const [incomingVideoImage, setIncomingVideoImage] = useState<GeneratedImage | null>(null);
  const [sendingToVideoId, setSendingToVideoId] = useState<string | null>(null);

  const addToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    const duration = toast.tone === 'error' ? 6500 : 4500;
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, duration);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    const result = saveGallery(gallery);
    if (result.trimmed) {
      addToast({
        tone: 'info',
        title: 'Local gallery trimmed',
        description: 'Older Base64 images were dropped to stay within browser storage limits.',
      });
    }
  }, [gallery, addToast]);

  const handleSaveKey = useCallback(
    (nextKey: string, nextRemember: boolean, nextStatus?: KeyStatus) => {
      const trimmed = nextKey.trim();
      saveApiKey(trimmed, nextRemember);
      setApiKey(trimmed);
      setRememberKey(trimmed ? nextRemember : false);
      if (!trimmed) {
        setKeyStatus('unconfigured');
      } else if (nextStatus) {
        setKeyStatus(nextStatus);
      } else {
        setKeyStatus('unchecked');
      }
    },
    []
  );

  const handleSaveImgbbKey = useCallback(
    (nextKey: string) => {
      const trimmed = nextKey.trim();
      saveImgbbKey(trimmed, rememberKey);
      setImgbbKey(trimmed);
      addToast({
        tone: 'success',
        title: trimmed ? 'ImgBB key saved' : 'ImgBB key removed',
        description: trimmed
          ? 'Device image uploads will use ImgBB with 1-hour expiration.'
          : 'Device image uploads will use automatic temporary hosts.',
      });
    },
    [rememberKey, addToast]
  );

  const handleUpdateSettings = useCallback((patch: Partial<StudioSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
    if (patch.region !== undefined) {
      setKeyStatus((curr) => (curr === 'unconfigured' ? 'unconfigured' : 'unchecked'));
    }
  }, []);

  const handleImageGenerated = useCallback((image: GeneratedImage) => {
    setGallery((prev) => [image, ...prev]);
  }, []);

  const handleVideoCompleted = useCallback((video: GeneratedVideo) => {
    setGallery((prev) => {
      if (prev.some((item) => item.kind === 'video' && item.videoId === video.videoId)) {
        return prev;
      }
      return [video, ...prev];
    });
  }, []);

  const {
    jobs,
    activeJobCount,
    addJob,
    addFailedJob,
    pauseJob,
    resumeJob,
    removeJob,
    clearFinishedJobs,
  } = useVideoJobs({
    apiKey,
    region: settings.region,
    onVideoCompleted: handleVideoCompleted,
    onToast: addToast,
  });

  // Automatically convert Base64 Data URIs to Blob, upload via /api/upload-temp, and prefill Video Studio
  const handleSendToVideo = useCallback(
    async (image: GeneratedImage) => {
      if (!image.isBase64 && isPublicHttpsUrl(image.src)) {
        setIncomingVideoImage(image);
        setActiveTab('video');
        return;
      }

      setSendingToVideoId(image.id);
      try {
        const blob = await dataUriToBlob(image.src);
        const prepared = await prepareImageForVideoUpload(blob, `agnes-${image.id}.png`);
        const uploaded = await uploadTempMedia(prepared.blob, prepared.filename, imgbbKey);
        setIncomingVideoImage({
          ...image,
          tempUploadUrl: uploaded.url,
          tempUploadHost: uploaded.host,
        });
        setActiveTab('video');
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not upload Base64 image to a temporary host.';
        addToast({
          tone: 'error',
          title: 'Auto-upload failed',
          description: msg,
        });
        setIncomingVideoImage(image);
        setActiveTab('video');
      } finally {
        setSendingToVideoId(null);
      }
    },
    [imgbbKey, addToast]
  );

  const handleUseAsImageRef = useCallback((image: GeneratedImage) => {
    setIncomingImageRef({ id: image.id, src: image.src, isBase64: image.isBase64 });
    setActiveTab('image');
  }, []);

  const handleDeleteGalleryItem = useCallback((id: string) => {
    setGallery((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleClearGallery = useCallback(() => {
    setGallery([]);
    addToast({ tone: 'info', title: 'Gallery cleared' });
  }, [addToast]);

  const recentImages = gallery.filter((item): item is GeneratedImage => item.kind === 'image');
  const finishedJobCount = jobs.filter(
    (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'timed_out'
  ).length;

  return (
    <div className="min-h-dvh bg-[#0B0C0E] text-[#F1F3F5]">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        freeOnly={settings.freeOnly}
        onToggleFreeOnly={() => handleUpdateSettings({ freeOnly: !settings.freeOnly })}
        keyStatus={keyStatus}
        onOpenKeyModal={() => setKeyModalOpen(true)}
        activeJobCount={activeJobCount}
      />

      <main>
        <div className={activeTab === 'image' ? 'block' : 'hidden'}>
          <ImageStudio
            apiKey={apiKey}
            settings={settings}
            recentImages={recentImages}
            incomingRef={incomingImageRef}
            sendingToVideoId={sendingToVideoId}
            onConsumeIncomingRef={() => setIncomingImageRef(null)}
            onImageGenerated={handleImageGenerated}
            onSendToVideo={(img) => void handleSendToVideo(img)}
            onOpenKeyModal={() => setKeyModalOpen(true)}
            onToast={addToast}
          />
        </div>

        <div className={activeTab === 'video' ? 'block' : 'hidden'}>
          <VideoStudio
            apiKey={apiKey}
            imgbbKey={imgbbKey}
            settings={settings}
            jobs={jobs}
            incomingImage={incomingVideoImage}
            onConsumeIncomingImage={() => setIncomingVideoImage(null)}
            onJobCreated={addJob}
            onJobFailed={addFailedJob}
            onPauseJob={pauseJob}
            onResumeJob={resumeJob}
            onRemoveJob={removeJob}
            onClearFinishedJobs={clearFinishedJobs}
            onOpenKeyModal={() => setKeyModalOpen(true)}
            onToast={addToast}
          />
        </div>

        {activeTab === 'gallery' && (
          <GalleryView
            items={gallery}
            sendingToVideoId={sendingToVideoId}
            onDeleteItem={handleDeleteGalleryItem}
            onClearAll={handleClearGallery}
            onUseAsRef={handleUseAsImageRef}
            onSendToVideo={(img) => void handleSendToVideo(img)}
            onNavigate={setActiveTab}
            onToast={addToast}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            apiKey={apiKey}
            imgbbKey={imgbbKey}
            rememberKey={rememberKey}
            keyStatus={keyStatus}
            discoveredModels={discoveredModels}
            galleryCount={gallery.length}
            finishedJobCount={finishedJobCount}
            onOpenKeyModal={() => setKeyModalOpen(true)}
            onSaveImgbbKey={handleSaveImgbbKey}
            onClearGallery={handleClearGallery}
            onClearFinishedJobs={clearFinishedJobs}
          />
        )}
      </main>

      <KeyManagerModal
        open={keyModalOpen}
        apiKey={apiKey}
        remember={rememberKey}
        region={settings.region}
        keyStatus={keyStatus}
        onClose={() => setKeyModalOpen(false)}
        onSaveKey={handleSaveKey}
        onModelsDiscovered={setDiscoveredModels}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
