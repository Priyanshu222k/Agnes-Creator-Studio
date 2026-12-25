import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { KeyStatus, StudioTab } from '../types/agnes';

interface HeaderProps {
  activeTab: StudioTab;
  onSelectTab: (tab: StudioTab) => void;
  freeOnly: boolean;
  onToggleFreeOnly: () => void;
  keyStatus: KeyStatus;
  onOpenKeyModal: () => void;
  activeJobCount: number;
}

const TABS: Array<{ id: StudioTab; label: string; shortLabel: string }> = [
  { id: 'image', label: 'Image Studio', shortLabel: 'Images' },
  { id: 'video', label: 'Video Studio', shortLabel: 'Videos' },
  { id: 'gallery', label: 'Gallery', shortLabel: 'Gallery' },
  { id: 'settings', label: 'Settings', shortLabel: 'Settings' },
];

export function Header({
  activeTab,
  onSelectTab,
  freeOnly,
  onToggleFreeOnly,
  keyStatus,
  onOpenKeyModal,
  activeJobCount,
}: HeaderProps) {
  const keyBadge = (() => {
    switch (keyStatus) {
      case 'connected':
        return {
          label: 'Connected',
          dot: 'bg-emerald-400',
          cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15',
        };
      case 'invalid':
        return {
          label: 'Invalid Key',
          dot: 'bg-rose-400',
          cls: 'border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/15',
        };
      case 'warning':
        return {
          label: 'Key Saved',
          dot: 'bg-amber-400',
          cls: 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15',
        };
      case 'unchecked':
        return {
          label: 'Key Saved',
          dot: 'bg-cyan-400',
          cls: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-200 hover:bg-cyan-400/15',
        };
      default:
        return {
          label: 'Add API Key',
          dot: 'bg-[#6B7280]',
          cls: 'border-white/[0.14] bg-[#171A1F] text-[#E5E7EB] hover:border-cyan-400/50 hover:text-white',
        };
    }
  })();

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0C0E]/95 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-[1600px] items-center justify-between gap-4 px-3 sm:px-5 lg:h-14 lg:gap-8 lg:px-6">
          <button
            type="button"
            onClick={() => onSelectTab('image')}
            className="flex shrink-0 items-center gap-2.5 text-left whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect
                x="1.5"
                y="1.5"
                width="21"
                height="21"
                rx="5"
                fill="#14181E"
                stroke="#22D3EE"
                strokeOpacity="0.6"
                strokeWidth="1.5"
              />
              <path
                d="M12 6.2L17.2 17.2H14.5L13.3 14.5H10.7L9.5 17.2H6.8L12 6.2ZM11.35 12.6H12.65L12 10.7L11.35 12.6Z"
                fill="#22D3EE"
              />
            </svg>
            <span className="font-display text-sm font-semibold tracking-tight text-[#F8FAFC] sm:text-[15px]">
              Agnes Creator Studio
            </span>
          </button>

          <nav
            aria-label="Workspace navigation"
            className="hidden h-full items-center gap-1 lg:flex"
          >
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative flex h-full shrink-0 items-center gap-1.5 px-3.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                    isActive ? 'text-[#F8FAFC]' : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.id === 'video' && activeJobCount > 0 && (
                    <span className="font-mono text-[11px] font-medium tabular-nums text-cyan-300">
                      ({activeJobCount})
                    </span>
                  )}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute right-3 bottom-0 left-3 h-[2px] rounded-full bg-cyan-400"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={freeOnly}
              onClick={onToggleFreeOnly}
              title={
                freeOnly
                  ? 'Free Only is ON — paid models are locked'
                  : 'Free Only is OFF — paid models can be selected'
              }
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 sm:px-3 ${
                freeOnly
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15'
              }`}
            >
              {freeOnly ? (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{freeOnly ? 'Free Only' : 'Paid Unlocked'}</span>
              <span className="sm:hidden">{freeOnly ? 'Free' : 'All'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenKeyModal}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 sm:px-3 ${keyBadge.cls}`}
            >
              {keyStatus === 'unconfigured' ? (
                <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <span className={`h-2 w-2 shrink-0 rounded-full ${keyBadge.dot}`} aria-hidden="true" />
              )}
              <span>{keyBadge.label}</span>
            </button>
          </div>
        </div>
      </header>

      <nav
        aria-label="Workspace navigation"
        className="border-b border-white/[0.08] bg-[#0E1013] lg:hidden"
      >
        <div className="grid grid-cols-4">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex h-10 items-center justify-center gap-1 px-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  isActive ? 'text-cyan-300' : 'text-[#9CA3AF]'
                }`}
              >
                <span>{tab.shortLabel}</span>
                {tab.id === 'video' && activeJobCount > 0 && (
                  <span className="font-mono text-[10px] tabular-nums text-cyan-400">
                    {activeJobCount}
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute right-2 bottom-0 left-2 h-[2px] rounded-full bg-cyan-400"
                  />
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
