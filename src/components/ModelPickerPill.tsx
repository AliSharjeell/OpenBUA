import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check, Sparkles, SlidersHorizontal } from 'lucide-react';
import type { AppSettings, ModelMode, SubscriptionProviderId } from '../types';
import {
  SUBSCRIPTION_PROVIDERS,
  getSubscriptionProviderMeta,
} from '../services/provider-config';

interface ModelPickerPillProps {
  settings: AppSettings;
  disabled?: boolean;
  onUpdateSettings?: (updated: AppSettings) => void | Promise<void>;
  onOpenSettings: () => void;
  onOpenSubscriptions?: () => void;
}

function compactModelName(model: string): string {
  const cleaned = (model || 'default').trim();
  if (cleaned.length <= 22) return cleaned;
  return cleaned.slice(0, 20) + '…';
}

export function ModelPickerPill({
  settings,
  disabled,
  onUpdateSettings,
  onOpenSettings,
  onOpenSubscriptions,
}: ModelPickerPillProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const mode = settings.selectedMode || 'free';
  const sub = settings.subscription;
  const subMeta = getSubscriptionProviderMeta(sub?.provider || 'codex');

  const pillLabel =
    mode === 'subscription'
      ? `${subMeta.shortLabel} · ${compactModelName(sub?.model || subMeta.defaultModels[0])}`
      : mode === 'free'
        ? `Free · ${compactModelName(settings.free?.model || 'gemini-3.5-flash-lite')}`
        : `${settings.activeProvider === 'anthropic' ? 'Anthropic' : 'OpenAI'} · ${compactModelName(
            settings.activeProvider === 'anthropic' ? settings.anthropic.model : settings.openai.model
          )}`;

  const activeEffort =
    mode === 'subscription' && subMeta.supportsEffort ? sub?.reasoningEffort || subMeta.effortLevels[0] : undefined;

  const subModels = Array.from(
    new Set([
      ...(sub?.cachedModels?.[subMeta.id] || []),
      ...subMeta.defaultModels,
      ...(sub?.model ? [sub.model] : []),
    ].filter(Boolean))
  );

  const selectMode = (nextMode: ModelMode) => {
    onUpdateSettings?.({ ...settings, selectedMode: nextMode });
  };

  const selectSubProvider = (providerId: SubscriptionProviderId) => {
    const meta = getSubscriptionProviderMeta(providerId);
    const known = sub?.cachedModels?.[providerId] || meta.defaultModels;
    const nextEffort = meta.supportsEffort
      ? sub?.reasoningEffort && meta.effortLevels.includes(sub.reasoningEffort)
        ? sub.reasoningEffort
        : meta.effortLevels[0]
      : undefined;
    onUpdateSettings?.({
      ...settings,
      selectedMode: 'subscription',
      subscription: {
        ...sub,
        provider: providerId,
        model: known[0] || meta.defaultModels[0] || 'default',
        reasoningEffort: nextEffort,
      },
    });
  };

  const selectSubModel = (model: string) => {
    onUpdateSettings?.({
      ...settings,
      selectedMode: 'subscription',
      subscription: {
        ...sub,
        model,
      },
    });
  };

  const selectSubEffort = (effort: NonNullable<AppSettings['subscription']['reasoningEffort']>) => {
    onUpdateSettings?.({
      ...settings,
      selectedMode: 'subscription',
      subscription: {
        ...sub,
        reasoningEffort: effort,
      },
    });
  };

  return (
    <div ref={containerRef} className="relative pointer-events-auto">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className="h-6 px-2.5 rounded-full bg-zinc-900/90 hover:bg-zinc-800/90 border border-zinc-800/90 text-[10px] text-zinc-300 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 max-w-full"
        title="Switch model, subscription provider, or reasoning effort"
      >
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            mode === 'subscription'
              ? sub?.helperKey?.trim()
                ? 'bg-emerald-400'
                : 'bg-amber-400'
              : mode === 'free'
                ? 'bg-sky-400'
                : 'bg-violet-400'
          }`}
        />
        <span className="truncate font-medium">{pillLabel}</span>
        {activeEffort && (
          <span className="text-[9px] text-zinc-400 capitalize shrink-0">{activeEffort}</span>
        )}
        <ChevronDown className={`w-3 h-3 text-zinc-500 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute bottom-8 left-0 z-50 w-72 rounded-2xl border border-zinc-800 bg-zinc-950/95 backdrop-blur-md shadow-2xl shadow-black/80 p-2.5 space-y-2.5 text-xs">
          {/* Mode Switcher */}
          <div className="flex rounded-full bg-zinc-900 p-0.5 border border-zinc-800">
            {(
              [
                ['free', 'Free'],
                ['subscription', 'Sub'],
                ['byok', 'BYOK'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => selectMode(m)}
                className={`flex-1 py-1 rounded-full text-[10px] font-medium transition-all cursor-pointer ${
                  mode === m ? 'bg-zinc-100 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'subscription' ? (
            <div className="space-y-2">
              {!sub?.helperKey?.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    (onOpenSubscriptions || onOpenSettings)();
                  }}
                  className="w-full rounded-xl bg-amber-950/50 border border-amber-800/60 px-2.5 py-1.5 text-left text-[10px] text-amber-200 hover:bg-amber-950/80 cursor-pointer"
                >
                  Paste your local helper key in Settings → Sub to start using your subscriptions.
                </button>
              )}

              {/* Provider Chips */}
              <div className="grid grid-cols-4 gap-1">
                {SUBSCRIPTION_PROVIDERS.map((p) => {
                  const active = subMeta.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectSubProvider(p.id)}
                      className={`py-1 px-1.5 rounded-lg text-[10px] font-medium truncate border cursor-pointer transition-colors ${
                        active
                          ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold'
                          : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                      }`}
                    >
                      {p.shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* Model List */}
              <div className="max-h-36 overflow-y-auto space-y-0.5 pr-0.5">
                {subModels.map((id) => {
                  const active = sub?.model === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        selectSubModel(id);
                        setOpen(false);
                      }}
                      className={`w-full px-2 py-1.5 rounded-lg text-left text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        active
                          ? 'bg-zinc-800 text-white font-medium'
                          : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                      }`}
                    >
                      <span className="truncate font-mono text-[10px]">{id}</span>
                      {active && <Check className="w-3 h-3 text-[#007AFF] shrink-0" />}
                    </button>
                  );
                })}
              </div>

              {/* Reasoning Effort Row */}
              {subMeta.supportsEffort && subMeta.effortLevels.length > 0 && (
                <div className="pt-1 border-t border-zinc-800/80 space-y-1">
                  <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                    <Sparkles className="w-3 h-3" />
                    <span>Effort</span>
                  </div>
                  <div className="flex rounded-full bg-zinc-900 p-0.5 border border-zinc-800">
                    {subMeta.effortLevels.map((lvl) => {
                      const active = activeEffort === lvl;
                      return (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => selectSubEffort(lvl)}
                          className={`flex-1 py-0.5 rounded-full text-[10px] capitalize cursor-pointer ${
                            active
                              ? 'bg-zinc-100 text-zinc-950 font-semibold'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {lvl}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-[11px] text-zinc-400 px-1 py-1">
              {mode === 'free'
                ? `Using Google Gemini Free (${settings.free?.model || 'gemini-3.5-flash-lite'}).`
                : `Using ${settings.activeProvider === 'anthropic' ? 'Anthropic' : 'OpenAI'} BYOK (${
                    settings.activeProvider === 'anthropic' ? settings.anthropic.model : settings.openai.model
                  }).`}
            </div>
          )}

          <div className="pt-1 border-t border-zinc-800/80 flex justify-end">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                if (mode === 'subscription' && onOpenSubscriptions) {
                  onOpenSubscriptions();
                } else {
                  onOpenSettings();
                }
              }}
              className="text-[10px] text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>Configure in Settings</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
