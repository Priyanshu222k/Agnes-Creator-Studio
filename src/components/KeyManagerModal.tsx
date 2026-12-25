import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { ENDPOINTS, type AgnesRegion, type KeyStatus } from '../types/agnes';
import { testAgnesKey, type TestKeyResult } from '../lib/api';

interface KeyManagerModalProps {
  open: boolean;
  apiKey: string;
  remember: boolean;
  region: AgnesRegion;
  keyStatus: KeyStatus;
  onClose: () => void;
  onSaveKey: (key: string, remember: boolean, status?: KeyStatus) => void;
  onModelsDiscovered: (models: string[]) => void;
}

export function KeyManagerModal({
  open,
  apiKey,
  remember,
  region,
  keyStatus,
  onClose,
  onSaveKey,
  onModelsDiscovered,
}: KeyManagerModalProps) {
  const [draftKey, setDraftKey] = useState(apiKey);
  const [draftRemember, setDraftRemember] = useState(remember);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestKeyResult | null>(null);

  useEffect(() => {
    if (open) {
      setDraftKey(apiKey);
      setDraftRemember(remember);
      setShowKey(false);
      setTestResult(null);
    }
  }, [open, apiKey, remember]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedDraft = draftKey.trim();
  const endpoint = ENDPOINTS[region];

  const handleSave = () => {
    if (!trimmedDraft) {
      onSaveKey('', false, 'unconfigured');
      onClose();
      return;
    }
    const nextStatus: KeyStatus =
      trimmedDraft === apiKey && testResult === null
        ? keyStatus === 'unconfigured'
          ? 'unchecked'
          : keyStatus
        : testResult?.outcome || 'unchecked';
    onSaveKey(trimmedDraft, draftRemember, nextStatus);
    onClose();
  };

  const handleTest = async () => {
    if (!trimmedDraft) {
      setTestResult({
        outcome: 'invalid',
        message: 'Paste your Agnes AI API key (sk-...) before testing.',
        models: [],
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testAgnesKey(trimmedDraft, region);
      setTestResult(result);
      if (result.models.length > 0) {
        onModelsDiscovered(result.models);
      }
      if (result.outcome === 'connected' || result.outcome === 'warning') {
        onSaveKey(trimmedDraft, draftRemember, result.outcome);
      } else if (trimmedDraft === apiKey) {
        onSaveKey(trimmedDraft, draftRemember, 'invalid');
      }
    } finally {
      setTesting(false);
    }
  };

  const handleClear = () => {
    setDraftKey('');
    setDraftRemember(false);
    setTestResult(null);
    onSaveKey('', false, 'unconfigured');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="key-manager-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-xl border border-white/[0.1] bg-[#121417] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <h2 id="key-manager-title" className="text-base font-semibold text-[#F1F3F5]">
              Agnes AI API Key
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Key Manager"
            className="rounded-md p-1.5 text-[#8B93A0] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F5] focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <p className="text-sm leading-relaxed text-[#A1A8B3]">
            Your key is stored only in your browser and passed through this app&apos;s serverless
            proxy solely to forward requests to Agnes AI—never saved or logged.
          </p>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="agnes-api-key-input" className="text-xs font-medium text-[#D1D5DB]">
                API Key
              </label>
              <a
                href="https://platform.agnes-ai.com/settings/apiKeys"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 transition-colors hover:text-cyan-300"
              >
                Get a free key
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
            <div className="relative">
              <input
                id="agnes-api-key-input"
                type={showKey ? 'text' : 'password'}
                value={draftKey}
                onChange={(e) => {
                  setDraftKey(e.target.value);
                  setTestResult(null);
                }}
                placeholder="sk-..."
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0B0C0E] py-2.5 pr-10 pl-3 font-mono text-sm text-[#F1F3F5] placeholder-[#6B7280] transition-colors focus:border-cyan-400/70 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1.5 text-[#8B93A0] transition-colors hover:text-[#F1F3F5] focus-visible:outline-2 focus-visible:outline-cyan-400"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="mt-1.5 text-xs text-[#7D8590]">
              Active endpoint: <span className="font-mono text-[#A1A8B3]">{endpoint.baseUrl}</span>
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/[0.07] bg-[#0E1013] p-3">
            <input
              type="checkbox"
              checked={draftRemember}
              onChange={(e) => setDraftRemember(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#0B0C0E] accent-cyan-400"
            />
            <div className="min-w-0">
              <span className="block text-sm font-medium text-[#E5E7EB]">
                Remember on this device
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-[#8B93A0]">
                {draftRemember
                  ? 'Saved in localStorage so it stays after closing the browser. Do not enable this on shared or public devices.'
                  : 'Default: saved in sessionStorage only and cleared automatically when this browser tab closes.'}
              </span>
            </div>
          </label>

          {testResult && (
            <div
              className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs leading-relaxed ${
                testResult.outcome === 'connected'
                  ? 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-200'
                  : testResult.outcome === 'invalid'
                    ? 'border-rose-500/35 bg-rose-500/[0.08] text-rose-200'
                    : 'border-amber-500/35 bg-amber-500/[0.08] text-amber-200'
              }`}
            >
              {testResult.outcome === 'connected' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              ) : testResult.outcome === 'invalid' ? (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              )}
              <div>
                <p className="font-semibold">
                  {testResult.outcome === 'connected'
                    ? 'Connected'
                    : testResult.outcome === 'invalid'
                      ? 'Invalid Key'
                      : 'Check returned a notice'}
                </p>
                <p className="mt-0.5 opacity-90">{testResult.message}</p>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2">
            {apiKey && (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 py-2 text-xs font-medium text-[#A1A8B3] transition-colors hover:border-rose-500/40 hover:text-rose-300 focus-visible:outline-2 focus-visible:outline-cyan-400"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Remove Key
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing || !trimmedDraft}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#181B20] px-3.5 py-2 text-xs font-medium text-[#F1F3F5] transition-colors hover:bg-[#1F232A] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              )}
              Test Key
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-[#081014] transition-colors hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
            >
              {trimmedDraft ? 'Save Key' : 'Done'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
