import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  ImageUp,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  ENDPOINTS,
  type AgnesRegion,
  type KeyStatus,
  type StudioSettings,
} from '../types/agnes';

interface SettingsViewProps {
  settings: StudioSettings;
  onUpdateSettings: (patch: Partial<StudioSettings>) => void;
  apiKey: string;
  imgbbKey: string;
  rememberKey: boolean;
  keyStatus: KeyStatus;
  discoveredModels: string[];
  galleryCount: number;
  finishedJobCount: number;
  onOpenKeyModal: () => void;
  onSaveImgbbKey: (key: string) => void;
  onClearGallery: () => void;
  onClearFinishedJobs: () => void;
}

export function SettingsView({
  settings,
  onUpdateSettings,
  apiKey,
  imgbbKey,
  rememberKey,
  keyStatus,
  discoveredModels,
  galleryCount,
  finishedJobCount,
  onOpenKeyModal,
  onSaveImgbbKey,
  onClearGallery,
  onClearFinishedJobs,
}: SettingsViewProps) {
  const [confirmClearGallery, setConfirmClearGallery] = useState(false);
  const [imgbbDraft, setImgbbDraft] = useState(imgbbKey);
  const [showImgbbKey, setShowImgbbKey] = useState(false);
  const [imgbbSavedFlash, setImgbbSavedFlash] = useState(false);

  useEffect(() => {
    setImgbbDraft(imgbbKey);
  }, [imgbbKey]);

  const chatModelSuggestions = useMemo(() => {
    const filtered = discoveredModels.filter(
      (id) => !id.includes('image') && !id.includes('video')
    );
    const merged = Array.from(new Set(['agnes-2.5-flash', 'agnes-2.5-pro', ...filtered]));
    return merged.slice(0, 8);
  }, [discoveredModels]);

  const handleSaveImgbb = () => {
    onSaveImgbbKey(imgbbDraft.trim());
    setImgbbSavedFlash(true);
    window.setTimeout(() => setImgbbSavedFlash(false), 1800);
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 lg:py-8">
      <div className="border-b border-white/[0.08] pb-5">
        <h1 className="text-xl font-semibold text-[#F8FAFC]">Settings</h1>
        <p className="mt-1 text-sm text-[#8B93A0]">
          Configure your Agnes AI endpoint, optional ImgBB upload key, safety locks, and local
          browser data.
        </p>
      </div>

      <div className="divide-y divide-white/[0.08]">
        {/* API Key Summary */}
        <section className="py-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[#F8FAFC]">API Key (BYOK)</h2>
              </div>
              <p className="text-xs leading-relaxed text-[#9CA3AF]">
                {apiKey
                  ? `Key saved in ${rememberKey ? 'localStorage (persists across sessions)' : 'sessionStorage (clears when tab closes)'} · Status: ${keyStatus}.`
                  : 'No API key configured. Zero server-side keys are stored by this app.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="https://platform.agnes-ai.com/settings/apiKeys"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 text-xs font-medium text-[#D1D5DB] transition-colors hover:bg-white/[0.05]"
              >
                Agnes API Keys
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={onOpenKeyModal}
                className="h-9 rounded-lg bg-cyan-400 px-3.5 text-xs font-semibold text-[#081014] transition-colors hover:bg-cyan-300"
              >
                {apiKey ? 'Manage Key' : 'Add Key'}
              </button>
            </div>
          </div>
        </section>

        {/* Optional ImgBB API Key for Reliable Temporary Image Hosting */}
        <section className="space-y-3 py-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ImageUp className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                ImgBB API Key <span className="font-normal text-[#7D8590]">(optional)</span>
              </h2>
            </div>
            <a
              href="https://api.imgbb.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              Get free ImgBB key
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            Device image uploads try PixelVault (keyless, under 4 MB) and fall back to Litterbox
            (1h). Keyless image uploads share the server&apos;s hourly rate limit — add your own
            free ImgBB API key below if uploads ever hit rate limits. Every uploaded link is
            verified as valid media before use. Stored in{' '}
            {rememberKey ? 'localStorage' : 'sessionStorage'} alongside your Agnes key. Audio
            uploads (under 4 MB) use Litterbox; paste a direct HTTPS URL for larger audio files.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <input
                type={showImgbbKey ? 'text' : 'password'}
                value={imgbbDraft}
                onChange={(e) => setImgbbDraft(e.target.value)}
                placeholder="Optional ImgBB API key"
                autoComplete="off"
                spellCheck={false}
                className="h-10 w-full rounded-lg border border-white/[0.1] bg-[#111317] pr-10 pl-3 font-mono text-xs text-[#F8FAFC] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowImgbbKey((prev) => !prev)}
                aria-label={showImgbbKey ? 'Hide ImgBB key' : 'Show ImgBB key'}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1.5 text-[#8B93A0] hover:text-[#F1F3F5]"
              >
                {showImgbbKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveImgbb}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#1C2129] px-4 text-xs font-medium text-[#F8FAFC] transition-colors hover:bg-[#262C36]"
              >
                {imgbbSavedFlash ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    Saved
                  </>
                ) : (
                  'Save Key'
                )}
              </button>
              {imgbbKey && (
                <button
                  type="button"
                  onClick={() => {
                    setImgbbDraft('');
                    onSaveImgbbKey('');
                  }}
                  aria-label="Remove ImgBB API key"
                  className="inline-flex h-10 items-center gap-1 rounded-lg border border-white/[0.08] px-3 text-xs text-[#A1A8B3] hover:border-rose-500/40 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Endpoint Region */}
        <section className="space-y-3 py-6">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#F8FAFC]">API Endpoint</h2>
          </div>
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            Strictly validated on the backend proxy against these two official Agnes AI hosts.
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {(['global', 'cn'] as AgnesRegion[]).map((regionId) => {
              const ep = ENDPOINTS[regionId];
              const selected = settings.region === regionId;
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => onUpdateSettings({ region: regionId })}
                  className={`flex items-start justify-between gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                    selected
                      ? 'border-cyan-400/60 bg-cyan-400/[0.08]'
                      : 'border-white/[0.08] bg-[#111317] hover:border-white/[0.16]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F8FAFC]">{ep.label}</p>
                    <p className="mt-1 truncate font-mono text-[11px] text-cyan-300/90">
                      {ep.baseUrl}
                    </p>
                    <p className="mt-1 text-xs text-[#8B93A0]">{ep.description}</p>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-cyan-400 bg-cyan-400 text-[#081014]'
                        : 'border-white/20'
                    }`}
                  >
                    {selected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Free Only Safeguard */}
        <section className="flex flex-col gap-3 py-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">Free Only Safety Lock</h2>
            </div>
            <p className="max-w-lg text-xs leading-relaxed text-[#9CA3AF]">
              Enabled by default. Locks paid models such as{' '}
              <span className="font-mono text-[#D1D5DB]">agnes-video-2.5</span> so you cannot
              accidentally incur charges.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.freeOnly}
            onClick={() => onUpdateSettings({ freeOnly: !settings.freeOnly })}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
              settings.freeOnly
                ? 'border-emerald-400/50 bg-emerald-500/25'
                : 'border-white/15 bg-[#1A1D23]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full transition-transform ${
                settings.freeOnly
                  ? 'translate-x-6 bg-emerald-400'
                  : 'translate-x-1 bg-[#6B7280]'
              }`}
            />
          </button>
        </section>

        {/* Image Response Format */}
        <section className="space-y-3 py-6">
          <h2 className="text-sm font-semibold text-[#F8FAFC]">Image Response Format</h2>
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            Sent inside <span className="font-mono text-[#D1D5DB]">extra_body.response_format</span>{' '}
            (never at the top level).
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {(
              [
                {
                  id: 'url',
                  title: 'Hosted URL (Default)',
                  desc: 'Smaller payloads and faster loads. Links may eventually expire.',
                },
                {
                  id: 'b64_json',
                  title: 'Base64 JSON (Embedded)',
                  desc: 'Keeps previews embedded permanently in browser history. Automatically uploaded to a temporary HTTPS link when sent to Video Studio.',
                },
              ] as const
            ).map((opt) => {
              const selected = settings.responseFormat === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ responseFormat: opt.id })}
                  className={`flex items-start justify-between gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                    selected
                      ? 'border-cyan-400/60 bg-cyan-400/[0.08]'
                      : 'border-white/[0.08] bg-[#111317] hover:border-white/[0.16]'
                  }`}
                >
                  <div>
                    <p className="text-sm font-medium text-[#F8FAFC]">{opt.title}</p>
                    <p className="mt-1 font-mono text-[11px] text-[#7D8590]">"{opt.id}"</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#8B93A0]">{opt.desc}</p>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-cyan-400 bg-cyan-400 text-[#081014]'
                        : 'border-white/20'
                    }`}
                  >
                    {selected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Prompt Enhancer Model */}
        <section className="space-y-3 py-6">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Prompt Enhancer Model</h2>
          </div>
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            Chat completion model used by the Enhance Prompt button via{' '}
            <span className="font-mono text-[#D1D5DB]">POST /v1/chat/completions</span> with your
            same Agnes AI key.
          </p>
          <input
            type="text"
            value={settings.enhancerModel}
            onChange={(e) => onUpdateSettings({ enhancerModel: e.target.value })}
            placeholder="agnes-2.5-flash"
            className="h-10 w-full max-w-md rounded-lg border border-white/[0.1] bg-[#111317] px-3 font-mono text-xs text-[#F8FAFC] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none"
          />
          <div className="flex flex-wrap gap-1.5">
            {chatModelSuggestions.map((modelId) => (
              <button
                key={modelId}
                type="button"
                onClick={() => onUpdateSettings({ enhancerModel: modelId })}
                className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                  settings.enhancerModel === modelId
                    ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-200'
                    : 'border-white/[0.08] bg-[#111317] text-[#9CA3AF] hover:text-[#F1F3F5]'
                }`}
              >
                {modelId}
              </button>
            ))}
          </div>
        </section>

        {/* Local Data */}
        <section className="space-y-3 py-6">
          <h2 className="text-sm font-semibold text-[#F8FAFC]">Local Browser Storage</h2>
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            Gallery history ({galleryCount} item{galleryCount === 1 ? '' : 's'}) and video job
            monitors ({finishedJobCount} finished) are stored only in your browser.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {confirmClearGallery ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearGallery();
                    setConfirmClearGallery(false);
                  }}
                  className="h-9 rounded-lg bg-rose-500 px-3.5 text-xs font-semibold text-white hover:bg-rose-400"
                >
                  Confirm Clear Gallery
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearGallery(false)}
                  className="h-9 rounded-lg border border-white/[0.1] px-3 text-xs font-medium text-[#D1D5DB]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={galleryCount === 0}
                onClick={() => setConfirmClearGallery(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 text-xs font-medium text-[#D1D5DB] transition-colors hover:border-rose-500/40 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear Gallery
              </button>
            )}

            <button
              type="button"
              disabled={finishedJobCount === 0}
              onClick={onClearFinishedJobs}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 text-xs font-medium text-[#D1D5DB] transition-colors hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Clear Finished Video Jobs
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
