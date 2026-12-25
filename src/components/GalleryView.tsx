import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { GalleryItem, GeneratedImage, StudioTab, ToastItem } from '../types/agnes';
import { formatRelativeTime, triggerImageDownload, triggerVideoDownload } from '../lib/api';

interface GalleryViewProps {
  items: GalleryItem[];
  sendingToVideoId: string | null;
  onDeleteItem: (id: string) => void;
  onClearAll: () => void;
  onUseAsRef: (image: GeneratedImage) => void;
  onSendToVideo: (image: GeneratedImage) => void;
  onNavigate: (tab: StudioTab) => void;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

type MediaFilter = 'all' | 'image' | 'video';

export function GalleryView({
  items,
  sendingToVideoId,
  onDeleteItem,
  onClearAll,
  onUseAsRef,
  onSendToVideo,
  onNavigate,
  onToast,
}: GalleryViewProps) {
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<GalleryItem | null>(null);
  const [brokenIds, setBrokenIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== 'all' && item.kind !== filter) return false;
      if (!q) return true;
      return item.prompt.toLowerCase().includes(q) || item.model.toLowerCase().includes(q);
    });
  }, [items, filter, query]);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected]);

  const handleCopy = async (item: GalleryItem) => {
    try {
      await navigator.clipboard.writeText(item.prompt);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((c) => (c === item.id ? null : c)), 1800);
    } catch {
      onToast({ tone: 'error', title: 'Could not copy prompt' });
    }
  };

  const handleDownload = (item: GalleryItem) => {
    if (item.kind === 'image') {
      triggerImageDownload(item.src, item.isBase64, `agnes-image-${item.id}.png`);
    } else {
      triggerVideoDownload(item.url, `agnes-video-${item.videoId}.mp4`);
    }
  };

  const imageCount = items.filter((i) => i.kind === 'image').length;
  const videoCount = items.filter((i) => i.kind === 'video').length;

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:py-8">
      <div className="flex flex-col gap-4 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#F8FAFC]">Gallery</h1>
          <p className="mt-1 text-xs leading-relaxed text-[#8B93A0]">
            Saved locally in this browser. Temporary hosted URLs may expire, so download favorites
            or switch images to Base64 in Settings.
          </p>
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#121417] p-1">
              {(
                [
                  { id: 'all', label: `All (${items.length})` },
                  { id: 'image', label: `Images (${imageCount})` },
                  { id: 'video', label: `Videos (${videoCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`h-8 rounded-md px-3 text-xs font-medium whitespace-nowrap tabular-nums transition-colors ${
                    filter === tab.id
                      ? 'bg-[#1F242C] text-[#F8FAFC]'
                      : 'text-[#8B93A0] hover:text-[#E5E7EB]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search prompts..."
                className="h-10 w-48 rounded-lg border border-white/[0.1] bg-[#121417] pr-3 pl-8 text-xs text-[#F1F3F5] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none sm:w-56"
              />
            </div>

            {confirmClear ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClear(false);
                    setSelected(null);
                  }}
                  className="h-10 rounded-lg bg-rose-500 px-3 text-xs font-semibold text-white hover:bg-rose-400"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="h-10 rounded-lg border border-white/[0.1] px-3 text-xs font-medium text-[#D1D5DB] hover:bg-white/[0.05]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 text-xs font-medium text-[#A1A8B3] transition-colors hover:border-rose-500/40 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="mt-10 flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.12] bg-[#0F1115]/60 px-6 py-20 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.08] bg-[#15181E]">
            <ImageIcon className="h-5 w-5 text-cyan-400" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#F8FAFC]">No creations yet</h2>
          <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-[#9CA3AF]">
            Every image and finished video you generate appears here automatically for quick
            preview, reuse, and download.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('image')}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-cyan-400 px-4 text-xs font-semibold text-[#081014] hover:bg-cyan-300"
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Open Image Studio
            </button>
            <button
              type="button"
              onClick={() => onNavigate('video')}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#16191F] px-4 text-xs font-medium text-[#E5E7EB] hover:bg-[#1E222A]"
            >
              <Film className="h-3.5 w-3.5" aria-hidden="true" />
              Open Video Studio
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-10 rounded-xl border border-white/[0.08] bg-[#0F1115] px-6 py-16 text-center">
          <p className="text-sm font-medium text-[#D1D5DB]">No matching items</p>
          <p className="mt-1 text-xs text-[#8B93A0]">Try clearing your search or filter.</p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((item) => {
            const isSending = item.kind === 'image' && sendingToVideoId === item.id;
            return (
              <article
                key={item.id}
                className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#111317] transition-colors hover:border-white/[0.18]"
              >
                <button
                  type="button"
                  onClick={() => setSelected(item)}
                  className="relative aspect-video w-full overflow-hidden bg-[#090A0C] text-left focus-visible:outline-2 focus-visible:outline-cyan-400"
                >
                  {item.kind === 'image' ? (
                    brokenIds.has(item.id) ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-[#6B7280]">
                        <ImageIcon className="h-6 w-6" />
                        <span className="text-[11px]">Link expired</span>
                      </div>
                    ) : (
                      <img
                        src={item.src}
                        alt={item.prompt}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={() => setBrokenIds((prev) => new Set(prev).add(item.id))}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    )
                  ) : (
                    <div className="relative h-full w-full bg-black">
                      <video
                        src={item.url}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                      <span className="pointer-events-none absolute right-2.5 bottom-2 inline-flex items-center gap-1 font-mono text-[11px] font-medium tabular-nums text-[#F8FAFC]">
                        <Film className="h-3 w-3 text-cyan-300" aria-hidden="true" />
                        {item.seconds}s
                      </span>
                    </div>
                  )}
                </button>

                <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#8B93A0]">
                      <span className="capitalize text-[#D1D5DB]">{item.kind}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{item.size}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {item.kind === 'image' ? item.ratio : item.aspectRatio}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTime(item.createdAt)}</span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#D1D5DB]">
                      {item.prompt}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 border-t border-white/[0.06] pt-2.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDownload(item)}
                        aria-label="Download"
                        title="Download"
                        className="flex h-8 w-8 items-center justify-center rounded-md text-[#A1A8B3] transition-colors hover:bg-white/[0.06] hover:text-cyan-300"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(item)}
                        aria-label="Copy prompt"
                        title="Copy prompt"
                        className="flex h-8 w-8 items-center justify-center rounded-md text-[#A1A8B3] transition-colors hover:bg-white/[0.06] hover:text-[#F8FAFC]"
                      >
                        {copiedId === item.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      {item.kind === 'image' && (
                        <>
                          <button
                            type="button"
                            onClick={() => onUseAsRef(item)}
                            aria-label="Use as Image-to-Image reference"
                            title="Use as Image-to-Image ref"
                            className="flex h-8 w-8 items-center justify-center rounded-md text-[#A1A8B3] transition-colors hover:bg-white/[0.06] hover:text-[#F8FAFC]"
                          >
                            <Layers className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isSending}
                            onClick={() => onSendToVideo(item)}
                            aria-label="Send to Video Studio"
                            title="Send to Video Studio"
                            className="flex h-8 w-8 items-center justify-center rounded-md text-[#A1A8B3] transition-colors hover:bg-white/[0.06] hover:text-[#F8FAFC] disabled:opacity-50"
                          >
                            {isSending ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                            ) : (
                              <Film className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteItem(item.id);
                        if (selected?.id === item.id) setSelected(null);
                      }}
                      aria-label="Delete item"
                      title="Delete"
                      className="flex h-8 w-8 items-center justify-center rounded-md text-[#7D8590] transition-colors hover:bg-rose-500/10 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Media preview"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelected(null);
          }}
        >
          <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-white/[0.12] bg-[#121417] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#A1A8B3]">
                <span className="font-mono text-[#F1F3F5]">{selected.model}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{selected.size}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {selected.kind === 'image'
                    ? selected.ratio
                    : `${selected.seconds}s · ${selected.aspectRatio}`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close preview"
                className="rounded-md p-1.5 text-[#8B93A0] hover:bg-white/[0.06] hover:text-[#F8FAFC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-[#08090B] p-2">
              {selected.kind === 'image' ? (
                brokenIds.has(selected.id) ? (
                  <div className="flex aspect-video items-center justify-center text-sm text-[#8B93A0]">
                    Image preview unavailable (URL may have expired).
                  </div>
                ) : (
                  <img
                    src={selected.src}
                    alt={selected.prompt}
                    referrerPolicy="no-referrer"
                    className="mx-auto max-h-[60dvh] w-full object-contain"
                  />
                )
              ) : (
                <video
                  src={selected.url}
                  controls
                  playsInline
                  className="mx-auto max-h-[60dvh] w-full bg-black"
                />
              )}
            </div>

            <div className="space-y-3 border-t border-white/[0.08] p-4">
              <p className="text-sm leading-relaxed text-[#D1D5DB]">{selected.prompt}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownload(selected)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-cyan-400 px-3.5 text-xs font-semibold text-[#081014] hover:bg-cyan-300"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(selected)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.05]"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Prompt
                </button>
                {selected.kind === 'image' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onUseAsRef(selected);
                        setSelected(null);
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.05]"
                    >
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      Use as Ref
                    </button>
                    <button
                      type="button"
                      disabled={sendingToVideoId === selected.id}
                      onClick={() => {
                        onSendToVideo(selected);
                        setSelected(null);
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.05] disabled:opacity-50"
                    >
                      {sendingToVideoId === selected.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Film className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Send to Video Studio
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
