import { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { VIDEO_PRO_PRICE_PER_SEC, type VideoSizeTier } from '../types/agnes';

interface PaidConfirmModalProps {
  open: boolean;
  seconds: string;
  size: VideoSizeTier;
  onCancel: () => void;
  onConfirm: () => void;
}

export function PaidConfirmModal({
  open,
  seconds,
  size,
  onCancel,
  onConfirm,
}: PaidConfirmModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  const durationNum = Number(seconds) || 5;
  const rate = VIDEO_PRO_PRICE_PER_SEC[size] ?? 0.04;
  const estimate = (durationNum * rate).toFixed(3);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="paid-confirm-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-amber-500/30 bg-[#121417] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h2 id="paid-confirm-title" className="text-base font-semibold text-[#F1F3F5]">
              Confirm Paid Video Generation
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="rounded-md p-1.5 text-[#8B93A0] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F5] focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <p className="text-sm leading-relaxed text-[#A1A8B3]">
            You are about to submit a job to{' '}
            <span className="font-mono text-[#F1F3F5]">agnes-video-2.5</span>, which bills your
            Agnes AI account. For free renders, switch back to{' '}
            <span className="font-mono text-emerald-300">agnes-video-2.5-flash</span>.
          </p>

          <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0E1013] text-xs">
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-[#A1A8B3]">720P list price</span>
              <span className="font-mono tabular-nums text-[#E5E7EB]">$0.025 / s</span>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-[#A1A8B3]">1080P / 1K list price</span>
              <span className="font-mono tabular-nums text-[#E5E7EB]">$0.040 / s</span>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-[#A1A8B3]">2K list price</span>
              <span className="font-mono tabular-nums text-[#E5E7EB]">$0.055 / s</span>
            </div>
            <div className="flex items-center justify-between bg-amber-500/[0.06] px-3.5 py-3">
              <span className="font-medium text-amber-200">
                Estimated ({seconds}s · {size})
              </span>
              <span className="font-mono text-sm font-semibold tabular-nums text-amber-300">
                ${estimate}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] px-5 py-3.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-white/[0.1] px-4 py-2 text-xs font-medium text-[#D1D5DB] transition-colors hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-[#110D04] transition-colors hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            Generate Paid Video
          </button>
        </div>
      </div>
    </div>
  );
}
