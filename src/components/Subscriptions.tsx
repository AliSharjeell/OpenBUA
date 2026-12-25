import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Terminal,
  Wifi,
  WifiOff,
  Sparkles,
} from 'lucide-react';
import type { SubscriptionConfig, SubscriptionProviderId } from '../types';
import {
  SUBSCRIPTION_PROVIDERS,
  getSubscriptionProviderMeta,
  normalizeHelperUrl,
} from '../services/provider-config';
import { Input } from './ui/input';

interface ProbedProvider {
  id: SubscriptionProviderId;
  installed: boolean;
  ids: string[];
  source: 'CLI' | 'suggestions';
  loginCommand: string;
  supportsEffort: boolean;
  effortLevels: Array<'low' | 'medium' | 'high' | 'xhigh' | 'max'>;
  supportsVision: boolean;
}

interface SubscriptionsProps {
  value: SubscriptionConfig;
  onChange: (next: SubscriptionConfig) => void;
}

export function Subscriptions({ value, onChange }: SubscriptionsProps) {
  const [showKey, setShowKey] = useState(false);
  const [helperOnline, setHelperOnline] = useState<boolean | null>(null);
  const [helperVersion, setHelperVersion] = useState<string>('');
  const [probedMap, setProbedMap] = useState<Partial<Record<SubscriptionProviderId, ProbedProvider>>>({});
  const [busyProvider, setBusyProvider] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [customModelMode, setCustomModelMode] = useState(false);

  const helperUrl = normalizeHelperUrl(value.helperUrl);
  const activeMeta = getSubscriptionProviderMeta(value.provider);
  const probed = probedMap[value.provider];
  const cachedForProvider = value.cachedModels?.[value.provider] || [];
  const availableModels = Array.from(
    new Set([
      ...(probed?.ids || []),
      ...cachedForProvider,
      ...activeMeta.defaultModels,
      ...(value.model ? [value.model] : []),
    ].filter(Boolean))
  );

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  const checkHealthAndProviders = async (discoverLive = false) => {
    try {
      const healthRes = await fetch(`${helperUrl}/v1/health`, {
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!healthRes.ok) {
        setHelperOnline(false);
        return;
      }
      const healthData = await healthRes.json();
      setHelperOnline(Boolean(healthData?.ok));
      setHelperVersion(String(healthData?.version || ''));
    } catch {
      setHelperOnline(false);
      return;
    }

    const trimmedKey = value.helperKey.trim();
    if (!trimmedKey) return;

    try {
      const qs = discoverLive ? '?discover=1&refresh=1' : '';
      const res = await fetch(`${helperUrl}/v1/providers${qs}`, {
        headers: { Authorization: `Bearer ${trimmedKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(discoverLive ? 25000 : 8000),
      });
      if (res.status === 401) {
        setStatusMessage('Local helper is running, but the local key does not match.');
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.providers)) {
        const nextMap: Partial<Record<SubscriptionProviderId, ProbedProvider>> = {};
        const nextCached: Partial<Record<SubscriptionProviderId, string[]>> = { ...(value.cachedModels || {}) };
        for (const p of data.providers) {
          if (p?.id) {
            nextMap[p.id as SubscriptionProviderId] = p;
            if (Array.isArray(p.ids) && p.ids.length > 0 && p.source === 'CLI') {
              nextCached[p.id as SubscriptionProviderId] = p.ids;
            }
          }
        }
        setProbedMap(nextMap);
        if (discoverLive) {
          onChange({ ...value, cachedModels: nextCached });
        }
      }
    } catch {
      // ignore transient probe errors
    }
  };

  useEffect(() => {
    void checkHealthAndProviders(false);
  }, [helperUrl, value.helperKey]);

  const handleSelectProvider = (providerId: SubscriptionProviderId) => {
    const meta = getSubscriptionProviderMeta(providerId);
    const known = probedMap[providerId]?.ids || value.cachedModels?.[providerId] || meta.defaultModels;
    const nextEffort = meta.supportsEffort
      ? value.reasoningEffort && meta.effortLevels.includes(value.reasoningEffort)
        ? value.reasoningEffort
        : meta.effortLevels[0]
      : undefined;
    setCustomModelMode(false);
    setStatusMessage('');
    onChange({
      ...value,
      provider: providerId,
      model: known[0] || meta.defaultModels[0] || 'default',
      reasoningEffort: nextEffort,
    });
  };

  const handleRefreshModels = async () => {
    const trimmedKey = value.helperKey.trim();
    if (!trimmedKey) {
      setStatusMessage('Paste your local helper key first.');
      return;
    }
    setBusyProvider(true);
    setStatusMessage('Discovering live models from CLI...');
    try {
      const res = await fetch(`${helperUrl}/v1/${value.provider}/models?refresh=1`, {
        headers: { Authorization: `Bearer ${trimmedKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(25000),
      });
      if (res.status === 401) {
        setStatusMessage('Invalid local helper key. Copy the key printed by npm run subscriptions.');
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const ids: string[] = Array.isArray(data?.ids) ? data.ids : [];
      setHelperOnline(true);
      setProbedMap((prev) => ({
        ...prev,
        [value.provider]: {
          id: value.provider,
          installed: Boolean(data.installed),
          ids,
          source: data.source === 'CLI' ? 'CLI' : 'suggestions',
          loginCommand: data.loginCommand || activeMeta.loginCommand,
          supportsEffort: Boolean(data.supportsEffort ?? activeMeta.supportsEffort),
          effortLevels: Array.isArray(data.effortLevels) ? data.effortLevels : activeMeta.effortLevels,
          supportsVision: Boolean(data.supportsVision ?? activeMeta.supportsVision),
        },
      }));
      const nextCached = { ...(value.cachedModels || {}), [value.provider]: ids };
      const nextModel = ids.includes(value.model) ? value.model : ids[0] || value.model;
      onChange({ ...value, model: nextModel, cachedModels: nextCached });
      setStatusMessage(
        data.source === 'CLI'
          ? `Discovered ${ids.length} live model${ids.length === 1 ? '' : 's'} from ${activeMeta.command}.`
          : data.installed
            ? `${activeMeta.command} detected. Showing suggested models for your plan.`
            : `${activeMeta.command} not found on PATH. Install it and run "${activeMeta.loginCommand}".`
      );
      void checkHealthAndProviders(false);
    } catch (err: any) {
      setHelperOnline(false);
      setStatusMessage(err?.message || 'Could not reach local helper on 127.0.0.1:32157.');
    } finally {
      setBusyProvider(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Helper Status Banner */}
      <div
        className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 ${
          helperOnline
            ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-200'
            : 'bg-zinc-900/90 border-zinc-800 text-zinc-300'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {helperOnline ? (
            <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <WifiOff className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-[11px] font-semibold truncate">
              {helperOnline
                ? `Local Helper Online${helperVersion ? ` · v${helperVersion}` : ''}`
                : helperOnline === false
                  ? 'Local Helper Offline'
                  : 'Checking Local Helper...'}
            </div>
            <div className="text-[10px] text-zinc-400 truncate">
              {helperOnline
                ? 'Persistent key saved in ~/.openbua/subscription-token'
                : 'Start once in terminal: npm run subscriptions'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => copyCommand('npm run subscriptions')}
          className="shrink-0 px-2 py-1 rounded-lg bg-zinc-800/90 hover:bg-zinc-700 border border-zinc-700/70 text-[10px] text-zinc-200 flex items-center gap-1 cursor-pointer transition-colors"
          title="Copy helper start command"
        >
          {copiedCmd === 'npm run subscriptions' ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Terminal className="w-3 h-3 text-zinc-400" />
              <span>Copy cmd</span>
            </>
          )}
        </button>
      </div>

      {/* Persistent Local Helper Key */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-zinc-300">Local Helper Key</label>
          <span className="text-[10px] text-zinc-500">One-time paste</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Input
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              placeholder="Paste 64-char key from npm run subscriptions"
              value={value.helperKey}
              onChange={(e) => onChange({ ...value, helperKey: e.target.value })}
              className="pr-8 bg-zinc-900 border-zinc-800 font-mono text-[11px] rounded-xl focus:border-zinc-600"
            />
            <button
              type="button"
              className="absolute right-2.5 top-2.5 text-zinc-400 hover:text-zinc-200 cursor-pointer"
              onClick={() => setShowKey((prev) => !prev)}
            >
              {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <button
            type="button"
            onClick={handleRefreshModels}
            disabled={busyProvider || !value.helperKey.trim()}
            title="Discover live models from CLI"
            className="h-9 px-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
          >
            {busyProvider ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* Provider Grid (Full T3 Roster) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-zinc-300">Subscription Provider</label>
          <span className="text-[10px] text-zinc-500">Uses your existing CLI login</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {SUBSCRIPTION_PROVIDERS.map((p) => {
            const isSelected = value.provider === p.id;
            const info = probedMap[p.id];
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectProvider(p.id)}
                className={`px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                  isSelected
                    ? 'bg-zinc-900 border-[#007AFF]/70 ring-1 ring-[#007AFF]/30 text-white'
                    : 'bg-zinc-950/80 border-zinc-800/80 hover:border-zinc-700 text-zinc-300'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold truncate">{p.shortLabel}</div>
                  <div className="text-[9px] text-zinc-500 truncate">{p.command}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {info && (
                    <span
                      className={`w-2 h-2 rounded-full ${
                        info.installed ? 'bg-emerald-400' : 'bg-zinc-700'
                      }`}
                      title={info.installed ? `${p.command} installed` : `${p.command} not found on PATH`}
                    />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* CLI Login Hint for Active Provider */}
      <div className="rounded-xl bg-zinc-900/70 border border-zinc-800/80 px-2.5 py-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] text-zinc-400">
            Sign in with <code className="text-zinc-200 font-mono">{activeMeta.loginCommand}</code>
          </div>
          <div className="flex items-center gap-2 mt-0.5 text-[9px] text-zinc-500">
            <span>{activeMeta.supportsVision ? 'Vision screenshots enabled' : 'DOM & text tools'}</span>
            {activeMeta.supportsEffort && <span>· Effort control</span>}
          </div>
        </div>
        <button
          type="button"
          onClick={() => copyCommand(activeMeta.loginCommand)}
          className="shrink-0 p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
          title={`Copy ${activeMeta.loginCommand}`}
        >
          {copiedCmd === activeMeta.loginCommand ? (
            <Check className="w-3 h-3 text-emerald-400" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
        </button>
      </div>

      {/* Model Selector */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-zinc-300">Model</label>
          <button
            type="button"
            onClick={() => setCustomModelMode((prev) => !prev)}
            className="text-[10px] text-zinc-400 hover:text-zinc-200 underline cursor-pointer"
          >
            {customModelMode ? 'Pick from list' : 'Custom model ID'}
          </button>
        </div>

        {customModelMode ? (
          <Input
            placeholder={activeMeta.defaultModels[0] || 'default'}
            value={value.model}
            onChange={(e) => onChange({ ...value, model: e.target.value })}
            className="bg-zinc-900 border-zinc-800 font-mono text-[11px] rounded-xl focus:border-zinc-600"
          />
        ) : (
          <select
            aria-label="Subscription model"
            value={value.model}
            onChange={(e) => onChange({ ...value, model: e.target.value })}
            className="w-full bg-zinc-900 border border-zinc-800 text-zinc-200 text-xs rounded-xl px-3 py-2 focus:border-zinc-600 focus:outline-none cursor-pointer"
          >
            {availableModels.map((id) => (
              <option key={id} value={id} className="bg-zinc-900 text-zinc-200">
                {id}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Reasoning Effort Control */}
      {activeMeta.supportsEffort && activeMeta.effortLevels.length > 0 && (
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-zinc-300 flex items-center gap-1.5">
            <Sparkles className="w-3 h-3 text-zinc-400" />
            <span>Reasoning Effort</span>
          </label>
          <div className="flex rounded-full bg-zinc-900 p-0.5 border border-zinc-800">
            {activeMeta.effortLevels.map((level) => {
              const active = (value.reasoningEffort || activeMeta.effortLevels[0]) === level;
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => onChange({ ...value, reasoningEffort: level })}
                  className={`flex-1 py-1 px-2 rounded-full text-[11px] font-medium capitalize transition-all cursor-pointer ${
                    active
                      ? 'bg-zinc-100 text-zinc-950 font-semibold shadow-xs'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {level}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {statusMessage && (
        <p role="status" className="text-[10px] text-zinc-400 leading-relaxed">
          {statusMessage}
        </p>
      )}
    </div>
  );
}
