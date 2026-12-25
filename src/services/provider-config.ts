import type { AppSettings, ProviderConfig, SubscriptionProviderId } from '../types';

export interface SubscriptionProviderMeta {
  id: SubscriptionProviderId;
  label: string;
  shortLabel: string;
  command: string;
  loginCommand: string;
  supportsEffort: boolean;
  effortLevels: Array<'low' | 'medium' | 'high' | 'xhigh' | 'max'>;
  supportsVision: boolean;
  defaultModels: string[];
}

export const SUBSCRIPTION_PROVIDERS: SubscriptionProviderMeta[] = [
  {
    id: 'codex',
    label: 'ChatGPT / Codex',
    shortLabel: 'Codex',
    command: 'codex',
    loginCommand: 'codex login',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high', 'xhigh'],
    supportsVision: true,
    defaultModels: ['gpt-6-luna', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-5.4'],
  },
  {
    id: 'claude',
    label: 'Claude Code',
    shortLabel: 'Claude',
    command: 'claude',
    loginCommand: 'claude auth login',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high', 'max'],
    supportsVision: true,
    defaultModels: ['sonnet', 'haiku', 'opus'],
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    shortLabel: 'Antigravity',
    command: 'agy',
    loginCommand: 'agy acp --login',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high'],
    supportsVision: true,
    defaultModels: [
      'Gemini Neon (Medium)',
      'Gemini Neon (High)',
      'Gemini Helium (Medium)',
      'Gemini Helium (High)',
      'Gemini Carbon (Medium)',
    ],
  },
  {
    id: 'cursor',
    label: 'Cursor',
    shortLabel: 'Cursor',
    command: 'cursor-agent',
    loginCommand: 'cursor-agent login',
    supportsEffort: false,
    effortLevels: [],
    supportsVision: true,
    defaultModels: ['auto', 'composer-2.5', 'sonnet-4.5'],
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    shortLabel: 'OpenCode',
    command: 'opencode',
    loginCommand: 'opencode auth login',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high'],
    supportsVision: true,
    defaultModels: ['opencode/big-pickle', 'opencode/mimo-v2.5-free', 'opencode/glm-5.3-flash-free'],
  },
  {
    id: 'grok',
    label: 'Grok',
    shortLabel: 'Grok',
    command: 'grok',
    loginCommand: 'grok auth login',
    supportsEffort: false,
    effortLevels: [],
    supportsVision: false,
    defaultModels: ['grok-4.7', 'grok-build-0.1', 'grok-4.6'],
  },
  {
    id: 'kiro',
    label: 'Kiro',
    shortLabel: 'Kiro',
    command: 'kiro-cli',
    loginCommand: 'kiro-cli login',
    supportsEffort: false,
    effortLevels: [],
    supportsVision: false,
    defaultModels: ['auto', 'claude-sonnet-4.5', 'claude-haiku-4.5'],
  },
  {
    id: 'pi',
    label: 'Pi',
    shortLabel: 'Pi',
    command: 'pi',
    loginCommand: 'pi login',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high'],
    supportsVision: false,
    defaultModels: ['default'],
  },
];

export function getSubscriptionProviderMeta(id: SubscriptionProviderId): SubscriptionProviderMeta {
  return SUBSCRIPTION_PROVIDERS.find((p) => p.id === id) || SUBSCRIPTION_PROVIDERS[0];
}

export function normalizeHelperUrl(raw?: string): string {
  const cleaned = (raw || 'http://127.0.0.1:32157').trim().replace(/\/+$/, '');
  return cleaned || 'http://127.0.0.1:32157';
}

export function resolveProviderConfig(settings: AppSettings): ProviderConfig {
  if (settings.selectedMode === 'free') {
    return { ...settings.free, provider: 'openai', mode: 'free', isFreeMode: true };
  }
  if (settings.selectedMode === 'subscription') {
    const sub = settings.subscription;
    const base = normalizeHelperUrl(sub.helperUrl);
    const meta = getSubscriptionProviderMeta(sub.provider);
    return {
      provider: 'openai',
      mode: 'subscription',
      isFreeMode: false,
      subscriptionProvider: sub.provider,
      baseUrl: `${base}/v1/${sub.provider}`,
      apiKey: sub.helperKey,
      model: sub.model || meta.defaultModels[0] || 'default',
      ...(meta.supportsEffort && sub.reasoningEffort ? { reasoningEffort: sub.reasoningEffort } : {}),
    };
  }
  const selected = settings[settings.activeProvider];
  return {
    ...selected,
    provider: settings.activeProvider,
    mode: 'byok',
    isFreeMode: false,
    ...(/MiniMax-M3\.1-Flash/i.test(selected.model) && !selected.reasoningEffort
      ? { reasoningEffort: 'low' as const }
      : {}),
  };
}

export function providerEffortOptions(config: ProviderConfig) {
  if (config.mode === 'subscription') {
    return config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {};
  }
  let host = '';
  try {
    host = new URL(config.baseUrl).hostname;
  } catch {
    return {};
  }
  if (!/(^|\.)(?:minimax|minimaxi)\.(?:io|cn)$/.test(host) || !/MiniMax-M3\.1-Flash/i.test(config.model)) {
    return {};
  }
  const effort = config.reasoningEffort || 'low';
  return config.provider === 'anthropic' ? { output_config: { effort } } : { reasoning_effort: effort };
}

export function providerEndpoint(config: Pick<ProviderConfig, 'provider' | 'baseUrl'>) {
  const base = config.baseUrl.trim().replace(/\/+$/, '');
  if (config.provider === 'anthropic') {
    return base.endsWith('/messages') ? base : `${base}${base.endsWith('/v1') ? '' : '/v1'}/messages`;
  }
  if (/\/v1\/(?:codex|claude|antigravity|cursor|opencode|grok|kiro|pi)$/.test(base)) {
    return `${base}/chat/completions`;
  }
  return base.endsWith('/chat/completions')
    ? base
    : `${base}${/\/v\d+(?:beta\d*)?(?:\/openai)?$/.test(base) ? '' : '/v1'}/chat/completions`;
}
