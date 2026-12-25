import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastItem } from '../types/agnes';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_STYLES: Record<
  ToastItem['tone'],
  { border: string; iconColor: string; Icon: typeof Info }
> = {
  success: {
    border: 'border-emerald-500/30',
    iconColor: 'text-emerald-400',
    Icon: CheckCircle2,
  },
  error: {
    border: 'border-rose-500/35',
    iconColor: 'text-rose-400',
    Icon: XCircle,
  },
  warning: {
    border: 'border-amber-500/35',
    iconColor: 'text-amber-400',
    Icon: AlertTriangle,
  },
  info: {
    border: 'border-cyan-400/30',
    iconColor: 'text-cyan-400',
    Icon: Info,
  },
};

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-20 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 lg:bottom-5"
    >
      {toasts.map((toast) => {
        const { border, iconColor, Icon } = TONE_STYLES[toast.tone];
        return (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-start gap-3 rounded-lg border ${border} bg-[#15181D]/95 px-4 py-3 shadow-lg backdrop-blur-md`}
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[#F1F3F5]">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-xs leading-relaxed text-[#A1A8B3]">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded p-1 text-[#8B93A0] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F5] focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
