import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  ImagePlus,
  Info,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Plus,
  Sparkles,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  IMAGE_MODELS,
  IMAGE_RATIOS,
  IMAGE_SIZES,
  type GeneratedImage,
  type ImageModelId,
  type ImageRatio,
  type ImageSizeTier,
  type ImageWorkflow,
  type ReferenceImageItem,
  type StudioSettings,
  type ToastItem,
} from '../types/agnes';
import {
  AgnesApiError,
  IMAGE_REQUEST_MAX_JSON_BYTES,
  compressImageToDataUri,
  enhancePrompt,
  estimateImageRequestBytes,
  fitImageValuesToPayloadBudget,
  formatDurationClock,
  formatRelativeTime,
  generateImage,
  isPublicHttpsUrl,
  triggerImageDownload,
} from '../lib/api';

interface ImageStudioProps {
  apiKey: string;
  settings: StudioSettings;
  recentImages: GeneratedImage[];
  incomingRef: { id: string; src: string; isBase64: boolean } | null;
  sendingToVideoId: string | null;
  onConsumeIncomingRef: () => void;
  onImageGenerated: (image: GeneratedImage) => void;
  onSendToVideo: (image: GeneratedImage) => void;
  onOpenKeyModal: () => void;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

const EXAMPLE_PROMPTS = [
  'Architectural interior of a quiet concrete gallery in Kyoto, late afternoon sun casting crisp geometric shadows across pale oak benches, medium-format documentary photography.',
  'Macro studio shot of a smoked glass espresso carafe resting on dark basalt stone, soft diffused rim lighting, subtle rising steam, rich neutral tones.',
  'Coastal lighthouse seen from a misty cliffside trail at blue hour, gentle warm beam cutting through sea fog, 35mm film grain, calm muted palette.',
];

export function ImageStudio({
  apiKey,
  settings,
  recentImages,
  incomingRef,
  sendingToVideoId,
  onConsumeIncomingRef,
  onImageGenerated,
  onSendToVideo,
  onOpenKeyModal,
  onToast,
}: ImageStudioProps) {
  const [model, setModel] = useState<ImageModelId>('agnes-image-2.5-flash');
  const [workflow, setWorkflow] = useState<ImageWorkflow>('txt2img');
  const [prompt, setPrompt] = useState('');
  const [previousPrompt, setPreviousPrompt] = useState<string | null>(null);
  const [size, setSize] = useState<ImageSizeTier>('1K');
  const [ratio, setRatio] = useState<ImageRatio>('16:9');
  const [references, setReferences] = useState<ReferenceImageItem[]>([]);
  const [urlInput, setUrlInput] = useState('');
  const [uploadingRefs, setUploadingRefs] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [enhancing, setEnhancing] = useState(false);
  const [selectedImage, setSelectedImage] = useState<GeneratedImage | null>(null);
  const [brokenPreviewIds, setBrokenPreviewIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!incomingRef) return;
    setWorkflow('img2img');
    setReferences((prev) => {
      if (prev.some((item) => item.value === incomingRef.src)) return prev;
      if (prev.length >= 8) {
        onToast({
          tone: 'warning',
          title: 'Reference limit reached',
          description: 'Remove one of the 8 reference images before adding another.',
        });
        return prev;
      }
      return [
        ...prev,
        {
          id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          value: incomingRef.src,
          source: 'studio',
          label: incomingRef.isBase64 ? 'Studio image (Base64)' : 'Studio image',
        },
      ];
    });
    onConsumeIncomingRef();
  }, [incomingRef, onConsumeIncomingRef, onToast]);

  const activeImage = selectedImage || recentImages[0] || null;
  const isSendingActive = Boolean(activeImage && sendingToVideoId === activeImage.id);

  useEffect(() => {
    if (!generating) {
      setElapsedMs(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - started);
    }, 500);
    return () => window.clearInterval(timer);
  }, [generating]);

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = 8 - references.length;
    if (remaining <= 0) {
      onToast({
        tone: 'warning',
        title: 'Maximum 8 images',
        description: 'Agnes supports up to 8 reference images per generation.',
      });
      return;
    }
    const slice = Array.from(files).slice(0, remaining);
    if (files.length > remaining) {
      onToast({
        tone: 'info',
        title: `Added first ${remaining} image${remaining === 1 ? '' : 's'}`,
        description: 'Up to 8 reference images can be attached at once.',
      });
    }

    setUploadingRefs(true);
    try {
      const totalAfter = references.length + slice.length;
      const estimatedOverhead = 1024 + prompt.length * 2;
      const perImageTarget = Math.max(
        260_000,
        Math.min(
          1_400_000,
          Math.floor((IMAGE_REQUEST_MAX_JSON_BYTES - estimatedOverhead) / Math.max(1, totalAfter))
        )
      );

      const converted: ReferenceImageItem[] = [];
      for (const file of slice) {
        try {
          const dataUri = await compressImageToDataUri(file, 1536, 0.84, perImageTarget);
          converted.push({
            id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            value: dataUri,
            source: 'upload',
            label: file.name,
          });
        } catch (err) {
          onToast({
            tone: 'error',
            title: `Skipped ${file.name}`,
            description: err instanceof Error ? err.message : 'Unsupported image file.',
          });
        }
      }
      if (converted.length > 0) {
        const combined = [...references, ...converted].slice(0, 8);
        const fitted = await fitImageValuesToPayloadBudget(
          combined.map((item) => item.value),
          estimatedOverhead,
          IMAGE_REQUEST_MAX_JSON_BYTES
        );
        const nextRefs = combined.map((item, idx) => ({
          ...item,
          value: fitted.values[idx] ?? item.value,
        }));
        setReferences(nextRefs);
        if (fitted.overBudget) {
          onToast({
            tone: 'warning',
            title: 'Reference payload near limit',
            description:
              'Combined images exceed 3.8 MB even after compression. Remove a ref or use public HTTPS URLs instead.',
          });
        } else if (fitted.compressed) {
          onToast({
            tone: 'info',
            title: 'Auto-compressed reference images',
            description: `Shrunk images to keep the request under 3.8 MB (~${(fitted.totalBytes / (1024 * 1024)).toFixed(2)} MB).`,
          });
        }
      }
    } finally {
      setUploadingRefs(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddUrlRef = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    if (!isPublicHttpsUrl(trimmed)) {
      onToast({
        tone: 'warning',
        title: 'HTTPS URL required',
        description: 'Paste a public link starting with https://.',
      });
      return;
    }
    if (references.length >= 8) {
      onToast({
        tone: 'warning',
        title: 'Maximum 8 images',
        description: 'Remove a reference image before adding another.',
      });
      return;
    }
    if (references.some((item) => item.value === trimmed)) {
      setUrlInput('');
      return;
    }
    let label = 'HTTPS image';
    try {
      const u = new URL(trimmed);
      label = u.pathname.split('/').pop() || u.hostname;
    } catch {
      // keep fallback
    }
    setReferences((prev) => [
      ...prev,
      {
        id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        value: trimmed,
        source: 'url',
        label,
      },
    ]);
    setUrlInput('');
  };

  const handleRemoveRef = (id: string) => {
    setReferences((prev) => prev.filter((item) => item.id !== id));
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
        description: 'Write a few words describing your scene before enhancing.',
      });
      return;
    }
    setEnhancing(true);
    try {
      const res = await enhancePrompt(
        apiKey,
        settings.region,
        prompt,
        'image',
        settings.enhancerModel
      );
      setPreviousPrompt(prompt);
      setPrompt(res.enhancedPrompt);
      onToast({
        tone: 'success',
        title: 'Prompt enhanced',
        description: `Refined with ${res.model}. You can undo if you prefer the original.`,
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

  const handleGenerate = async () => {
    if (!apiKey.trim()) {
      onToast({
        tone: 'info',
        title: 'API key required',
        description: 'Paste your Agnes AI API key in the Key Manager to start generating.',
      });
      onOpenKeyModal();
      return;
    }
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      onToast({
        tone: 'warning',
        title: 'Prompt is empty',
        description: 'Describe the image you want to create.',
      });
      return;
    }
    if (workflow === 'img2img' && references.length === 0) {
      onToast({
        tone: 'warning',
        title: 'Add at least one reference image',
        description: 'Upload local images, paste HTTPS URLs, or switch to Text-to-Image.',
      });
      return;
    }

    setGenerating(true);
    try {
      let outboundImages: string[] | undefined =
        workflow === 'img2img' ? references.map((r) => r.value) : undefined;

      if (outboundImages && outboundImages.length > 0) {
        const estimated = estimateImageRequestBytes({
          model,
          prompt: cleanPrompt,
          size,
          ratio,
          responseFormat: settings.responseFormat,
          images: outboundImages,
        });
        if (estimated > IMAGE_REQUEST_MAX_JSON_BYTES) {
          const overhead = estimateImageRequestBytes({
            model,
            prompt: cleanPrompt,
            size,
            ratio,
            responseFormat: settings.responseFormat,
          });
          const fitted = await fitImageValuesToPayloadBudget(
            outboundImages,
            overhead,
            IMAGE_REQUEST_MAX_JSON_BYTES
          );
          outboundImages = fitted.values;
          if (fitted.compressed) {
            setReferences((prev) =>
              prev.map((item, idx) => ({
                ...item,
                value: fitted.values[idx] ?? item.value,
              }))
            );
          }
          if (fitted.overBudget) {
            onToast({
              tone: 'warning',
              title: 'Reference images too large (>3.8 MB)',
              description:
                'Even after compression, the combined JSON request exceeds the 3.8 MB serverless limit. Remove one or more images or switch to public HTTPS URLs.',
            });
            setGenerating(false);
            return;
          }
        }
      }

      const result = await generateImage(apiKey, settings.region, {
        model,
        prompt: cleanPrompt,
        size,
        ratio,
        responseFormat: settings.responseFormat,
        images: outboundImages,
      });

      const created: GeneratedImage = {
        id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind: 'image',
        src: result.src,
        isBase64: result.isBase64,
        prompt: cleanPrompt,
        model,
        size,
        ratio,
        workflow,
        referenceCount: workflow === 'img2img' ? references.length : 0,
        createdAt: Date.now(),
      };

      setSelectedImage(created);
      onImageGenerated(created);
      onToast({
        tone: 'success',
        title: 'Image generated',
        description: `${size} · ${ratio} · ${model}`,
      });
    } catch (err) {
      if (err instanceof AgnesApiError) {
        if (err.status === 401) {
          onToast({
            tone: 'error',
            title: 'Invalid API key (401)',
            description: 'Check your Agnes AI key in the Key Manager and try again.',
          });
        } else if (err.status === 429) {
          const highResHint =
            size === '3K' || size === '4K'
              ? ' 3K and 4K generations have tighter rate limits — try retrying shortly or stepping down to 1K/2K.'
              : ' Wait a moment before submitting another request.';
          onToast({
            tone: 'warning',
            title: 'Rate limit reached (429)',
            description: `${err.message}${highResHint}`,
          });
        } else if (err.status >= 500) {
          onToast({
            tone: 'error',
            title: `Server error (${err.status})`,
            description: `${err.message} Your prompt is preserved so you can retry.`,
          });
        } else {
          onToast({
            tone: 'error',
            title: `Request error (${err.status})`,
            description: err.message,
          });
        }
      } else {
        onToast({
          tone: 'error',
          title: 'Generation failed',
          description: 'An unexpected network error occurred. Please retry.',
        });
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyPrompt = async (img: GeneratedImage) => {
    try {
      await navigator.clipboard.writeText(img.prompt);
      setCopiedId(img.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === img.id ? null : curr)), 1800);
    } catch {
      onToast({ tone: 'error', title: 'Could not copy prompt' });
    }
  };

  const handleUseAsRef = (img: GeneratedImage) => {
    setWorkflow('img2img');
    setReferences((prev) => {
      if (prev.some((item) => item.value === img.src)) return prev;
      if (prev.length >= 8) {
        onToast({
          tone: 'warning',
          title: 'Maximum 8 images',
          description: 'Remove an existing reference image first.',
        });
        return prev;
      }
      return [
        ...prev,
        {
          id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          value: img.src,
          source: 'studio',
          label: `Generated (${img.size})`,
        },
      ];
    });
    onToast({
      tone: 'info',
      title: 'Added as reference',
      description: 'Switched to Image-to-Image composition mode.',
    });
  };

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-5.5rem)] w-full max-w-[1600px] flex-col lg:min-h-[calc(100dvh-3.5rem)] lg:flex-row">
      {/* Left Controls Panel */}
      <aside className="w-full shrink-0 border-b border-white/[0.08] bg-[#0F1115] lg:w-[400px] lg:overflow-y-auto lg:border-r lg:border-b-0 xl:w-[440px]">
        <div className="space-y-6 p-4 pb-6 sm:p-5">
          <div>
            <span className="mb-2 block text-xs font-medium text-[#A1A8B3]">Workflow</span>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#0B0C0E] p-1">
              <button
                type="button"
                onClick={() => setWorkflow('txt2img')}
                className={`flex h-9 items-center justify-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  workflow === 'txt2img'
                    ? 'bg-[#1D2128] text-[#F8FAFC]'
                    : 'text-[#8B93A0] hover:text-[#E5E7EB]'
                }`}
              >
                <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                Text-to-Image
              </button>
              <button
                type="button"
                onClick={() => setWorkflow('img2img')}
                className={`flex h-9 items-center justify-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  workflow === 'img2img'
                    ? 'bg-[#1D2128] text-[#F8FAFC]'
                    : 'text-[#8B93A0] hover:text-[#E5E7EB]'
                }`}
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Image-to-Image
                {references.length > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-cyan-300">
                    ({references.length})
                  </span>
                )}
              </button>
            </div>
          </div>

          <div>
            <span className="mb-2 block text-xs font-medium text-[#A1A8B3]">Model</span>
            <div className="divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.08] bg-[#0B0C0E]">
              {IMAGE_MODELS.map((spec) => {
                const selected = model === spec.id;
                return (
                  <button
                    key={spec.id}
                    type="button"
                    onClick={() => setModel(spec.id)}
                    className={`flex w-full items-start justify-between gap-3 px-3.5 py-3 text-left transition-colors ${
                      selected ? 'bg-cyan-400/[0.08]' : 'hover:bg-white/[0.03]'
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
                            spec.badgeTone === 'free'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-white/[0.08] text-[#A1A8B3]'
                          }`}
                        >
                          {spec.badge}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-[#7D8590]">{spec.id}</p>
                    </div>
                    <span
                      aria-hidden="true"
                      className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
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
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label htmlFor="image-prompt-input" className="text-xs font-medium text-[#A1A8B3]">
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
              id="image-prompt-input"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !generating) {
                  e.preventDefault();
                  void handleGenerate();
                }
              }}
              placeholder={
                workflow === 'img2img'
                  ? 'Describe how to transform or combine your reference images...'
                  : 'Describe subject, composition, lighting, materials, and mood...'
              }
              className="w-full resize-y rounded-lg border border-white/[0.1] bg-[#0B0C0E] p-3 text-sm leading-relaxed text-[#F1F3F5] placeholder-[#6B7280] transition-colors focus:border-cyan-400/70 focus:outline-none"
            />
          </div>

          {workflow === 'img2img' && (
            <div className="space-y-3 border-t border-white/[0.06] pt-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#A1A8B3]">
                  Reference Images{' '}
                  <span className="font-mono tabular-nums text-[#7D8590]">
                    ({references.length}/8)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingRefs || references.length >= 8}
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#16191E] px-2.5 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-[#1E2229] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {uploadingRefs ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Upload
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleFileUpload(e.target.files)}
                />
              </div>

              <div className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <Link2
                    className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]"
                    aria-hidden="true"
                  />
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddUrlRef();
                      }
                    }}
                    placeholder="Paste public https:// image URL"
                    className="h-9 w-full rounded-lg border border-white/[0.1] bg-[#0B0C0E] pr-3 pl-8 text-xs text-[#F1F3F5] placeholder-[#6B7280] focus:border-cyan-400/70 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddUrlRef}
                  disabled={!urlInput.trim() || references.length >= 8}
                  aria-label="Add image URL"
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-white/[0.1] bg-[#16191E] px-3 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-[#1E2229] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add
                </button>
              </div>

              {references.length > 0 ? (
                <>
                  <div className="grid grid-cols-4 gap-2">
                    {references.map((item, idx) => (
                      <div
                        key={item.id}
                        className="group relative aspect-square overflow-hidden rounded-md border border-white/[0.1] bg-[#0B0C0E]"
                      >
                        <img
                          src={item.value}
                          alt={`Reference ${idx + 1}: ${item.label}`}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveRef(item.id)}
                          aria-label={`Remove reference ${idx + 1}`}
                          className="absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white transition-colors hover:bg-rose-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                        <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 py-0.5 font-mono text-[10px] tabular-nums text-[#E5E7EB]">
                          #{idx + 1}
                        </span>
                      </div>
                    ))}
                  </div>
                  {(() => {
                    const estBytes = estimateImageRequestBytes({
                      model,
                      prompt,
                      size,
                      ratio,
                      responseFormat: settings.responseFormat,
                      images: references.map((r) => r.value),
                    });
                    const estMb = estBytes / (1024 * 1024);
                    const hasBase64 = references.some((r) => r.value.startsWith('data:image/'));
                    if (!hasBase64) return null;
                    const nearLimit = estBytes > 3.1 * 1024 * 1024;
                    const overLimit = estBytes > IMAGE_REQUEST_MAX_JSON_BYTES;
                    return (
                      <p
                        className={`rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed ${
                          overLimit
                            ? 'border-rose-500/35 bg-rose-500/[0.08] text-rose-200'
                            : nearLimit
                              ? 'border-amber-500/35 bg-amber-500/[0.08] text-amber-200'
                              : 'border-white/[0.06] bg-[#0B0C0E] text-[#7D8590]'
                        }`}
                      >
                        Payload estimate:{' '}
                        <span className="font-mono tabular-nums">{estMb.toFixed(2)} MB</span> / 3.80
                        MB.{' '}
                        {overLimit
                          ? 'Too large — remove a reference image or paste public HTTPS URLs.'
                          : nearLimit
                            ? 'Adding more high-res uploads will auto-compress them further. Use public HTTPS URLs for best quality.'
                            : 'Base64 uploads auto-compress to stay under Vercel’s 4.5 MB request limit.'}
                      </p>
                    );
                  })()}
                </>
              ) : (
                <p className="text-xs leading-relaxed text-[#7D8590]">
                  Local uploads auto-compress in your browser to keep the combined request under 3.8
                  MB. Sent as <span className="font-mono text-[#A1A8B3]">extra_body.image</span> (up
                  to 8).
                </p>
              )}
            </div>
          )}

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-[#A1A8B3]">Resolution Tier</span>
              {(size === '3K' || size === '4K') && (
                <span className="text-[11px] text-amber-300/90">Slower & tighter limits</span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {IMAGE_SIZES.map((tier) => {
                const selected = size === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setSize(tier)}
                    className={`h-9 rounded-lg border font-mono text-xs font-medium tabular-nums transition-colors ${
                      selected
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

          <div>
            <span className="mb-2 block text-xs font-medium text-[#A1A8B3]">Aspect Ratio</span>
            <div className="grid grid-cols-4 gap-1.5">
              {IMAGE_RATIOS.map((r) => {
                const selected = ratio === r;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRatio(r)}
                    className={`h-9 rounded-lg border font-mono text-xs tabular-nums transition-colors ${
                      selected
                        ? 'border-cyan-400/70 bg-cyan-400/15 text-cyan-200'
                        : 'border-white/[0.08] bg-[#0B0C0E] text-[#A1A8B3] hover:border-white/20 hover:text-[#F1F3F5]'
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="flex items-start gap-2 text-xs leading-relaxed text-[#7D8590]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6B7280]" aria-hidden="true" />
            <span>
              Agnes Image API has no seed parameter, so every run generates a fresh variation.
            </span>
          </p>

          <div className="hidden pt-1 lg:block">
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={generating}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 text-sm font-semibold text-[#081014] transition-colors hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span className="tabular-nums">
                    Generating… {formatDurationClock(elapsedMs)}
                  </span>
                </>
              ) : (
                <>
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  <span>Generate Image</span>
                </>
              )}
            </button>
          </div>
        </div>
      </aside>

      {/* Right Preview Stage */}
      <section className="flex min-w-0 flex-1 flex-col bg-[#0B0C0E] pb-20 lg:pb-0">
        <div className="flex flex-1 flex-col items-center justify-center p-4 sm:p-6 lg:p-8">
          {generating ? (
            <div className="flex w-full max-w-2xl flex-col items-center justify-center rounded-xl border border-white/[0.08] bg-[#111317] px-6 py-20 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-cyan-400" aria-hidden="true" />
              <h2 className="mt-4 text-base font-semibold text-[#F1F3F5]">
                Rendering {size} image ({ratio})
              </h2>
              <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[#8B93A0]">
                Agnes Image API generates synchronously. Higher resolutions (3K/4K) or busy queues
                can take up to a couple of minutes.
              </p>
              <p className="mt-4 font-mono text-xs tabular-nums text-cyan-300">
                Elapsed {formatDurationClock(elapsedMs)}
              </p>
            </div>
          ) : activeImage ? (
            <div className="w-full max-w-4xl space-y-4">
              <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#111317]">
                {brokenPreviewIds.has(activeImage.id) ? (
                  <div className="flex aspect-video flex-col items-center justify-center px-6 text-center">
                    <ImageIcon className="h-8 w-8 text-[#6B7280]" aria-hidden="true" />
                    <p className="mt-3 text-sm font-medium text-[#D1D5DB]">
                      Image preview unavailable
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-[#8B93A0]">
                      Temporary image URLs expire over time. Switch response format to Base64 in
                      Settings to keep images embedded locally.
                    </p>
                  </div>
                ) : (
                  <img
                    src={activeImage.src}
                    alt={activeImage.prompt}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setBrokenPreviewIds((prev) => new Set(prev).add(activeImage.id))
                    }
                    className="mx-auto max-h-[64dvh] w-full bg-[#090A0C] object-contain"
                  />
                )}
              </div>

              <div className="flex flex-col gap-3 border-t border-white/[0.06] pt-3.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#8B93A0]">
                  <span className="font-mono text-[#D1D5DB]">{activeImage.model}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{activeImage.size}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{activeImage.ratio}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeImage.workflow === 'img2img'
                      ? `Image-to-Image (${activeImage.referenceCount} ref)`
                      : 'Text-to-Image'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatRelativeTime(activeImage.createdAt)}</span>
                </div>

                <p className="text-sm leading-relaxed text-[#D1D5DB]">{activeImage.prompt}</p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      triggerImageDownload(
                        activeImage.src,
                        activeImage.isBase64,
                        `agnes-image-${activeImage.id}.png`
                      )
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1A1E24] px-3.5 text-xs font-medium text-[#F8FAFC] transition-colors hover:bg-[#232830] focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    <Download className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                    Download
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUseAsRef(activeImage)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    Use as Image-to-Image Ref
                  </button>
                  <button
                    type="button"
                    disabled={isSendingActive}
                    onClick={() => onSendToVideo(activeImage)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/[0.05] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    {isSendingActive ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" aria-hidden="true" />
                    ) : (
                      <Film className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {isSendingActive ? 'Uploading for Video…' : 'Send to Video Studio'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt(activeImage)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    {copiedId === activeImage.id ? (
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
                </div>
              </div>
            </div>
          ) : (
            <div className="flex w-full max-w-xl flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.12] bg-[#0F1115]/60 px-6 py-16 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.08] bg-[#15181E]">
                <ImageIcon className="h-5 w-5 text-cyan-400" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-lg font-semibold text-[#F8FAFC]">Image Studio</h1>
              <p className="mt-1.5 max-w-md text-sm leading-relaxed text-[#9CA3AF]">
                {apiKey.trim()
                  ? 'Write a prompt on the left or start from an example below to generate a 1K–4K image with Agnes AI.'
                  : 'Connect your free Agnes AI API key to generate images up to 4K or compose up to 8 reference images.'}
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
                      EXAMPLE_PROMPTS[Math.floor(Math.random() * EXAMPLE_PROMPTS.length)];
                    setPrompt(pick);
                  }}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#16191F] px-4 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-[#1E222A]"
                >
                  Load Example Prompt
                </button>
              </div>
            </div>
          )}
        </div>

        {recentImages.length > 1 && (
          <div className="border-t border-white/[0.08] bg-[#0D0F12] px-4 py-3 sm:px-6">
            <p className="mb-2 text-xs font-medium text-[#8B93A0]">Recent renders</p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {recentImages.slice(0, 12).map((img) => {
                const isSelected = activeImage?.id === img.id;
                return (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setSelectedImage(img)}
                    className={`h-14 w-20 shrink-0 overflow-hidden rounded-md border transition-colors ${
                      isSelected
                        ? 'border-cyan-400'
                        : 'border-white/[0.08] opacity-75 hover:opacity-100'
                    }`}
                  >
                    {brokenPreviewIds.has(img.id) ? (
                      <div className="flex h-full w-full items-center justify-center bg-[#15181E]">
                        <ImageIcon className="h-4 w-4 text-[#6B7280]" />
                      </div>
                    ) : (
                      <img
                        src={img.src}
                        alt={img.prompt.slice(0, 60)}
                        referrerPolicy="no-referrer"
                        onError={() => setBrokenPreviewIds((prev) => new Set(prev).add(img.id))}
                        className="h-full w-full object-cover"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <div className="fixed inset-x-0 bottom-0 z-20 flex h-14 items-center border-t border-white/[0.1] bg-[#0B0C0E]/95 px-3 backdrop-blur-md lg:hidden">
        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={generating}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 text-sm font-semibold text-[#081014] transition-colors hover:bg-cyan-300 disabled:opacity-60"
        >
          {generating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span className="tabular-nums">Generating… {formatDurationClock(elapsedMs)}</span>
            </>
          ) : (
            <>
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
              <span>Generate Image</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
