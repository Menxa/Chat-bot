import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Menu,
  RefreshCw,
  Unplug,
} from 'lucide-react';
import type {
  AiProviderId,
  ProviderAvailability,
  PublicBotState,
  ThinkingMode,
} from '../types';

interface BotSettingsViewProps {
  bot: PublicBotState;
  onBotUpdated: (bot: PublicBotState) => void;
  onOpenMobileSidebar: () => void;
}

interface ProviderOption {
  id: AiProviderId;
  label: string;
  model: string;
  envHint?: string;
  isAvailable: (avail: ProviderAvailability) => boolean;
}

const PROVIDER_OPTIONS: ProviderOption[] = [
  {
    id: 'auto',
    label: 'Smart Free Auto-Router (Recommended)',
    model: 'Auto-fallback across Gemini, Qwen, Z.ai, DeepSeek & Pollinations Free',
    isAvailable: () => true,
  },
  {
    id: 'pollinations-free',
    label: 'Pollinations Free (No Key Needed)',
    model: 'openai-fast (gpt-oss-20b)',
    isAvailable: () => true,
  },
  {
    id: 'groq-qwen',
    label: 'Groq Free Tier — Qwen',
    model: 'qwen/qwen3.8-27b',
    envHint: 'GROQ_API_KEY',
    isAvailable: (a) => a.groq,
  },
  {
    id: 'zai-glm',
    label: 'Z.ai (Zhipu) Free Flash',
    model: 'glm-4.7-flash',
    envHint: 'ZAI_API_KEY',
    isAvailable: (a) => a.zai,
  },
  {
    id: 'openrouter-free',
    label: 'OpenRouter Free (:free)',
    model: 'qwen/qwen3.8-27b:free / openrouter/free',
    envHint: 'OPENROUTER_API_KEY',
    isAvailable: (a) => a.openrouter,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek Direct',
    model: 'deepseek-chat',
    envHint: 'DEEPSEEK_API_KEY',
    isAvailable: (a) => a.deepseek,
  },
  {
    id: 'pollinations-deepseek',
    label: 'DeepSeek V4.1 Flash (Pollinations)',
    model: 'deepseek/deepseek-v4.1-flash',
    envHint: 'POLLINATIONS_API_KEY',
    isAvailable: (a) => a.pollinationsKeyed,
  },
  {
    id: 'pollinations-qwen',
    label: 'Qwen 3.8 Flash (Pollinations)',
    model: 'qwen/qwen3.8-flash',
    envHint: 'POLLINATIONS_API_KEY',
    isAvailable: (a) => a.pollinationsKeyed,
  },
  {
    id: 'pollinations-glm',
    label: 'GLM 5.3 Flash (Pollinations)',
    model: 'z-ai/glm-5.3-flash',
    envHint: 'POLLINATIONS_API_KEY',
    isAvailable: (a) => a.pollinationsKeyed,
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    model: 'gemini-3.1-flash-lite / gemini-4-hydrogen',
    envHint: 'GEMINI_API_KEY',
    isAvailable: (a) => a.gemini,
  },
];

const PERSONA_PRESETS = [
  {
    label: 'Structured Cards',
    prompt:
      'You are a clear, well-organized AI assistant. Structure every multi-part response using clean section headings (###), a short summary, aligned Key: Value pairs for specifications, numbered steps or concise bullet points, and Markdown tables when comparing items or presenting schedules.',
  },
  {
    label: 'Helpful Assistant',
    prompt:
      'You are a helpful, clear, and concise AI assistant connected to Telegram. Keep answers well-structured, accurate, and easy to read on both desktop and mobile screens.',
  },
  {
    label: 'Customer Support',
    prompt:
      'You are a polite, solution-oriented customer support specialist on Telegram. Acknowledge user questions clearly, ask clarifying questions when details are missing, and provide step-by-step troubleshooting.',
  },
  {
    label: 'Technical Advisor',
    prompt:
      'You are a rigorous technical advisor. Prioritize safety, accuracy, and relevant standards. Explicitly point out missing parameters before concluding, and format technical specifications cleanly.',
  },
  {
    label: 'Concise Concierge',
    prompt:
      'You are a crisp personal concierge on Telegram. Reply in short, direct sentences using plain language and actionable bullet points when helpful.',
  },
];

export function BotSettingsView({
  bot,
  onBotUpdated,
  onOpenMobileSidebar,
}: BotSettingsViewProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const [autoReply, setAutoReply] = useState(bot.autoReply);
  const [webSearchEnabled, setWebSearchEnabled] = useState(bot.webSearchEnabled);
  const [systemPrompt, setSystemPrompt] = useState(bot.systemPrompt);
  const [welcomeMessage, setWelcomeMessage] = useState(bot.welcomeMessage);
  const [thinkingMode, setThinkingMode] = useState<ThinkingMode>(bot.thinkingMode);
  const [aiProvider, setAiProvider] = useState<AiProviderId>(bot.aiProvider ?? 'auto');

  const [savingSettings, setSavingSettings] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAutoReply(bot.autoReply);
    setWebSearchEnabled(bot.webSearchEnabled);
    setSystemPrompt(bot.systemPrompt);
    setWelcomeMessage(bot.welcomeMessage);
    setThinkingMode(bot.thinkingMode);
    setAiProvider(bot.aiProvider ?? 'auto');
  }, [
    bot.autoReply,
    bot.webSearchEnabled,
    bot.systemPrompt,
    bot.welcomeMessage,
    bot.thinkingMode,
    bot.aiProvider,
  ]);

  async function handleConnect(e: FormEvent) {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setError('Paste your Telegram Bot Token from @BotFather.');
      return;
    }

    setConnecting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/telegram/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: trimmed }),
      });
      const data = (await res.json()) as { bot?: PublicBotState; error?: string };
      if (!res.ok || !data.bot) {
        throw new Error(data.error || 'Failed to connect bot.');
      }
      setTokenInput('');
      onBotUpdated(data.bot);
      setNotice(`Connected @${data.bot.botUsername || data.bot.botName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      setConnecting(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/telegram/test', { method: 'POST' });
      const data = (await res.json()) as { bot?: PublicBotState; error?: string };
      if (!res.ok || !data.bot) {
        throw new Error(data.error || 'Connection check failed.');
      }
      onBotUpdated(data.bot);
      setNotice(`Verified live Telegram connection for @${data.bot.botUsername}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test failed.');
    } finally {
      setTesting(false);
    }
  }

  async function handleDisconnect() {
    if (!confirmDisconnect) {
      setConfirmDisconnect(true);
      return;
    }
    setConfirmDisconnect(false);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/telegram/disconnect', { method: 'POST' });
      const data = (await res.json()) as { bot?: PublicBotState };
      if (data.bot) {
        onBotUpdated(data.bot);
        setNotice('Disconnected Telegram bot.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect.');
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autoReply,
          webSearchEnabled,
          systemPrompt,
          welcomeMessage,
          thinkingMode,
          aiProvider,
        }),
      });
      const data = (await res.json()) as { bot?: PublicBotState; error?: string };
      if (!res.ok || !data.bot) {
        throw new Error(data.error || 'Could not save settings.');
      }
      onBotUpdated(data.bot);
      setNotice('Chatbot settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSavingSettings(false);
    }
  }

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-slate-50">
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3.5 md:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
            aria-label="Open conversations"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              Bot Connection & Chatbot Settings
            </h1>
            <p className="text-xs text-slate-500">
              Manage your Telegram bot token, auto-reply behavior, and AI instructions
            </p>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-6 md:px-8">
        <div className="mx-auto max-w-3xl space-y-8">
          {notice && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          {/* Section 1: Telegram Bot Connection */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">
              01. Telegram Bot Integration
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Connect with only your @BotFather HTTP API token. Menxa Chat bot uses automatic long polling so you do not need to configure a webhook URL.
            </p>

            {bot.connected ? (
              <div className="mt-5 space-y-5 border-t border-slate-200 pt-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <div className="text-xs font-medium text-slate-500">Bot Name</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {bot.botName}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-slate-500">Username</div>
                    <div className="mt-1 flex items-center gap-2 text-sm text-slate-900">
                      <span>@{bot.botUsername}</span>
                      {bot.botUsername && (
                        <a
                          href={`https://t.me/${bot.botUsername}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline"
                        >
                          Open in Telegram
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-slate-500">Bot ID</div>
                    <div className="font-mono-tabular mt-1 text-sm text-slate-800">
                      {bot.botId}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-slate-500">Stored Token</div>
                    <div className="font-mono-tabular mt-1 text-sm text-slate-800">
                      {bot.maskedToken}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                  <span
                    className={`text-xs font-medium ${
                      bot.pollingActive ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {bot.pollingActive
                      ? 'Status: Live polling active'
                      : 'Status: Polling paused'}
                  </span>

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={testing}
                      onClick={() => void handleTestConnection()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
                      {testing ? 'Checking...' : 'Test Connection'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDisconnect()}
                      onBlur={() => setConfirmDisconnect(false)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        confirmDisconnect
                          ? 'border-red-300 bg-red-600 text-white hover:bg-red-700'
                          : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                      }`}
                    >
                      <Unplug className="h-3.5 w-3.5" />
                      {confirmDisconnect ? 'Confirm Disconnect' : 'Disconnect'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleConnect} className="mt-5 space-y-4 border-t border-slate-200 pt-5">
                <div>
                  <label
                    htmlFor="settings-bot-token"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Telegram Bot Token
                  </label>
                  <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                      <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        id="settings-bot-token"
                        type={showToken ? 'text' : 'password'}
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz"
                        autoComplete="off"
                        spellCheck={false}
                        className="font-mono-tabular w-full rounded-lg border border-slate-300 bg-white py-2 pr-10 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowToken((p) => !p)}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"
                        aria-label={showToken ? 'Hide token' : 'Show token'}
                      >
                        {showToken ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={connecting}
                      className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      {connecting ? 'Connecting...' : 'Connect Bot'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </section>

          {/* Section 2: Chatbot Persona & Auto-Reply */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">
              02. AI Chatbot Behavior
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Configure how your chatbot responds in both the Web Playground and Telegram.
            </p>

            <form onSubmit={handleSaveSettings} className="mt-5 space-y-5 border-t border-slate-200 pt-5">
              <div>
                <label
                  htmlFor="ai-provider-select"
                  className="block text-xs font-medium text-slate-700"
                >
                  AI Model Provider
                </label>
                <p className="mt-0.5 text-xs text-slate-500">
                  Smart Auto-Router works out of the box using Pollinations Free as an unlimited fallback, and also uses DeepSeek, Qwen, Z.ai, or OpenRouter keys when set in Settings &gt; Secrets.
                </p>
                <select
                  id="ai-provider-select"
                  value={aiProvider}
                  onChange={(e) => setAiProvider(e.target.value as AiProviderId)}
                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 focus:outline-none"
                >
                  {PROVIDER_OPTIONS.map((opt) => {
                    const ready = opt.isAvailable(bot.availableProviders);
                    const statusSuffix = ready
                      ? 'Ready'
                      : `Requires ${opt.envHint} in Settings > Secrets`;
                    return (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} — {opt.model} ({statusSuffix})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid gap-5 sm:grid-cols-3">
                <div>
                  <div className="text-xs font-medium text-slate-700">
                    Telegram Auto-Reply Mode
                  </div>
                  <div className="mt-2 inline-flex rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setAutoReply(true)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        autoReply
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Automatic AI
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoReply(false)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        !autoReply
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Manual Only
                    </button>
                  </div>
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-700">
                    Search in Browser Plugin
                  </div>
                  <div className="mt-2 inline-flex rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setWebSearchEnabled(true)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        webSearchEnabled
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Enabled
                    </button>
                    <button
                      type="button"
                      onClick={() => setWebSearchEnabled(false)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        !webSearchEnabled
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Disabled
                    </button>
                  </div>
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-700">
                    Response Depth
                  </div>
                  <div className="mt-2 inline-flex rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setThinkingMode('low')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        thinkingMode === 'low'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Fast Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => setThinkingMode('medium')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        thinkingMode === 'medium'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Balanced Reasoning
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="system-prompt-textarea"
                    className="text-xs font-medium text-slate-700"
                  >
                    System Instructions (Bot Persona)
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {PERSONA_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setSystemPrompt(preset.prompt)}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800 whitespace-nowrap shrink-0"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id="system-prompt-textarea"
                  rows={4}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="welcome-msg-textarea"
                  className="block text-xs font-medium text-slate-700"
                >
                  Telegram /start Welcome Message
                </label>
                <textarea
                  id="welcome-msg-textarea"
                  rows={2}
                  value={welcomeMessage}
                  onChange={(e) => setWelcomeMessage(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 focus:outline-none"
                />
              </div>

              <div className="flex justify-end border-t border-slate-200 pt-4">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {savingSettings ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </section>

          {/* Section 3: Built-in Telegram Commands */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">
              03. Built-in Telegram Bot Commands
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Users chatting with your bot on Telegram can trigger these commands anytime.
            </p>
            <div className="mt-4 overflow-x-auto border-t border-slate-200">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2.5 pr-4">Command</th>
                    <th className="py-2.5">Behavior</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  <tr>
                    <td className="font-mono-tabular py-2.5 pr-4 text-xs font-medium text-slate-900">
                      /start
                    </td>
                    <td className="py-2.5 text-sm">
                      Sends your configured welcome message to the Telegram user.
                    </td>
                  </tr>
                  <tr>
                    <td className="font-mono-tabular py-2.5 pr-4 text-xs font-medium text-slate-900">
                      /search &lt;query&gt;
                    </td>
                    <td className="py-2.5 text-sm">
                      Runs live web search and responds with embedded source links.
                    </td>
                  </tr>
                  <tr>
                    <td className="font-mono-tabular py-2.5 pr-4 text-xs font-medium text-slate-900">
                      /reset
                    </td>
                    <td className="py-2.5 text-sm">
                      Clears conversation memory for that Telegram chat and starts fresh.
                    </td>
                  </tr>
                  <tr>
                    <td className="font-mono-tabular py-2.5 pr-4 text-xs font-medium text-slate-900">
                      /help
                    </td>
                    <td className="py-2.5 text-sm">
                      Lists available bot commands directly inside Telegram.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
