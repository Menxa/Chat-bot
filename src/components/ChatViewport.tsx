import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Bot,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Menu,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { StructuredResponseCard } from './StructuredResponseCard';
import type { ChatMessage, ChatThread, PublicBotState, SearchSource } from '../types';

interface ChatViewportProps {
  bot: PublicBotState;
  thread: ChatThread;
  telegramThreads: ChatThread[];
  onOpenMobileSidebar: () => void;
  onOpenConnectModal: () => void;
  onToggleAutoReply: (next: boolean) => Promise<void>;
  onToggleWebSearch: (next: boolean) => Promise<void>;
  onThreadUpdated: (thread: ChatThread) => void;
}

const STARTER_PROMPTS = [
  'Summarize what this Telegram chatbot can do for visitors.',
  'Draft a warm customer support greeting for our Telegram channel.',
  'Help me test a multi-turn Q&A flow about order tracking.',
  'Write a concise FAQ answer about business hours and contact info.',
];

function formatMessageTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ChatViewport({
  bot,
  thread,
  telegramThreads,
  onOpenMobileSidebar,
  onOpenConnectModal,
  onToggleAutoReply,
  onToggleWebSearch,
  onThreadUpdated,
}: ChatViewportProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [forwardNotice, setForwardNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Browser Search Plugin state
  const [searchPluginOpen, setSearchPluginOpen] = useState(false);
  const [searchPluginQuery, setSearchPluginQuery] = useState('');
  const [searchingWeb, setSearchingWeb] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchSource[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread.id, thread.messages.length]);

  useEffect(() => {
    setConfirmClear(false);
    setError(null);
  }, [thread.id]);

  async function submitText(rawText: string) {
    const text = rawText.trim();
    if (!text || sending) return;

    setSending(true);
    setError(null);

    try {
      if (thread.type === 'playground') {
        setInput('');
        const res = await fetch('/api/chats/playground/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text }),
        });
        const data = (await res.json()) as { thread?: ChatThread; error?: string };
        if (!res.ok || !data.thread) {
          throw new Error(data.error || 'Failed to send message.');
        }
        onThreadUpdated(data.thread);
      } else {
        setInput('');
        const res = await fetch(`/api/chats/${encodeURIComponent(thread.id)}/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text }),
        });
        const data = (await res.json()) as { thread?: ChatThread; error?: string };
        if (!res.ok || !data.thread) {
          throw new Error(data.error || 'Failed to deliver message to Telegram.');
        }
        onThreadUpdated(data.thread);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Send failed.');
    } finally {
      setSending(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitText(input);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitText(input);
    }
  }

  async function handleAiReply(draftOnly: boolean) {
    if (thread.type !== 'telegram' || drafting || sending) return;
    setDrafting(true);
    setError(null);

    try {
      const res = await fetch(`/api/chats/${encodeURIComponent(thread.id)}/ai-reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftOnly }),
      });
      const data = (await res.json()) as {
        draft?: string;
        thread?: ChatThread;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate AI reply.');
      }
      if (draftOnly && data.draft) {
        setInput(data.draft);
      } else if (data.thread) {
        onThreadUpdated(data.thread);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI reply failed.');
    } finally {
      setDrafting(false);
    }
  }

  async function handleClearThread() {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    try {
      const res = await fetch(`/api/chats/${encodeURIComponent(thread.id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { thread?: ChatThread; error?: string };
      if (!res.ok || !data.thread) {
        throw new Error(data.error || 'Could not clear conversation.');
      }
      onThreadUpdated(data.thread);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clear failed.');
    }
  }

  async function handleForwardToTelegram(targetChatId: string, msg: ChatMessage) {
    setError(null);
    try {
      const res = await fetch('/api/chats/playground/forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetChatId, text: msg.text }),
      });
      const data = (await res.json()) as { thread?: ChatThread; error?: string };
      if (!res.ok || !data.thread) {
        throw new Error(data.error || 'Failed to forward message.');
      }
      onThreadUpdated(data.thread);
      setForwardNotice(`Sent to ${data.thread.title} on Telegram`);
      setTimeout(() => setForwardNotice(null), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Forward failed.');
    }
  }

  async function handleCopy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard API unavailable
    }
  }

  async function handleBrowserSearch(e: FormEvent) {
    e.preventDefault();
    const q = searchPluginQuery.trim();
    if (!q || searchingWeb) return;
    setSearchingWeb(true);
    setSearchError(null);
    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q }),
      });
      const data = (await res.json()) as {
        results?: SearchSource[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Search failed.');
      }
      setSearchResults(data.results ?? []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Browser search failed.');
    } finally {
      setSearchingWeb(false);
    }
  }

  function insertLinkIntoComposer(src: SearchSource) {
    const mdLink = `[${src.title}](${src.url})`;
    setInput((prev) => (prev.trim() ? `${prev.trimEnd()}\n${mdLink}` : mdLink));
  }

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-slate-50">
      {/* Top Context Header */}
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
            aria-label="Open conversations"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold text-slate-900">
              {thread.title}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{thread.type === 'playground' ? 'Web AI Sandbox' : 'Telegram Channel'}</span>
              <span aria-hidden="true">·</span>
              <span>
                {bot.aiProvider === 'auto'
                  ? 'Smart Free Auto-Router'
                  : bot.aiProvider === 'pollinations-free'
                    ? 'Pollinations Free'
                    : bot.aiProvider}
              </span>
              {thread.username && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>@{thread.username}</span>
                </>
              )}
              {thread.type === 'telegram' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">ID {thread.id}</span>
                </>
              )}
              {thread.type === 'playground' && bot.connected && bot.botUsername && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Linked to @{bot.botUsername}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {bot.connected ? (
            <button
              type="button"
              onClick={() => void onToggleAutoReply(!bot.autoReply)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                bot.autoReply
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {bot.autoReply ? 'Auto-Reply: On' : 'Auto-Reply: Off'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenConnectModal}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-700 whitespace-nowrap shrink-0"
            >
              Connect Telegram
            </button>
          )}

          {thread.messages.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearThread()}
              onBlur={() => setConfirmClear(false)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                confirmClear
                  ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {confirmClear ? 'Confirm Clear' : 'Clear'}
            </button>
          )}
        </div>
      </header>

      {/* Optional Bot Error / Forward Notice */}
      {(bot.lastError || forwardNotice) && (
        <div className="border-b border-slate-200 bg-white px-4 py-2 md:px-6">
          {bot.lastError && (
            <p className="text-xs font-medium text-red-700">{bot.lastError}</p>
          )}
          {forwardNotice && (
            <p className="text-xs font-medium text-emerald-700">{forwardNotice}</p>
          )}
        </div>
      )}

      {/* Message Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-6 md:px-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {thread.messages.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700">
                  <Bot className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {thread.type === 'playground'
                      ? 'Test your chatbot & Telegram bridge'
                      : `No messages with ${thread.title} yet`}
                  </h2>
                  <p className="text-sm text-slate-600">
                    {thread.type === 'playground'
                      ? 'Chat here to test your bot persona, or connect your Telegram bot key to receive and reply to live Telegram messages.'
                      : 'Send a message below to post directly to this Telegram chat.'}
                  </p>
                </div>
              </div>

              {thread.type === 'playground' && (
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void submitText(prompt)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-xs leading-relaxed text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50/60 hover:text-slate-900"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}

              {!bot.connected && thread.type === 'playground' && (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                  <span className="text-xs text-slate-600">
                    Ready to go live on Telegram? Paste your @BotFather token in one step.
                  </span>
                  <button
                    type="button"
                    onClick={onOpenConnectModal}
                    className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-800 transition-colors hover:bg-sky-100 whitespace-nowrap shrink-0"
                  >
                    Connect Telegram Bot
                  </button>
                </div>
              )}
            </div>
          ) : (
            thread.messages.map((msg) => {
              const isIncomingUser = msg.sender === 'user';
              const isWebUser = thread.type === 'playground' && isIncomingUser;
              const alignRight =
                (thread.type === 'playground' && isWebUser) ||
                (thread.type === 'telegram' && !isIncomingUser);

              if (msg.sender === 'bot') {
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${alignRight ? 'items-end' : 'items-start'}`}
                  >
                    <StructuredResponseCard
                      message={msg}
                      isTelegramThread={thread.type === 'telegram'}
                      telegramThreads={telegramThreads}
                      onForwardToTelegram={handleForwardToTelegram}
                    />
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${alignRight ? 'items-end' : 'items-start'}`}
                >
                  <div className="mb-1 flex items-center gap-2 px-1 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">{msg.senderName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatMessageTime(msg.timestamp)}</span>
                    {msg.deliveredToTelegram && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-700">Sent to Telegram</span>
                      </>
                    )}
                  </div>

                  <div
                    className={`group relative max-w-[85%] rounded-xl px-4 py-3 text-[15px] leading-relaxed whitespace-pre-wrap ${
                      alignRight
                        ? 'bg-sky-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-900'
                    }`}
                  >
                    {msg.text}

                    <div
                      className={`mt-2 flex items-center gap-2 text-[11px] ${
                        alignRight ? 'text-sky-100' : 'text-slate-400'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.text)}
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                          alignRight
                            ? 'hover:bg-sky-700 hover:text-white'
                            : 'hover:bg-slate-100 hover:text-slate-700'
                        }`}
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="h-3 w-3" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
          {(sending || drafting) && (
            <div className="flex flex-col items-start">
              <div className="mb-1 px-1 text-xs text-slate-500">
                <span className="font-medium text-slate-700">
                  {bot.botName || 'AI Chatbot'}
                </span>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
                {drafting ? 'Drafting reply...' : 'Thinking and sending reply...'}
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t border-slate-200 bg-white px-4 py-3.5 md:px-6">
        <div className="mx-auto max-w-3xl">
          {/* Search in Browser Plugin Drawer */}
          {searchPluginOpen && (
            <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <Globe className="h-3.5 w-3.5 text-sky-600" />
                  Search in Browser Plugin
                </div>
                <button
                  type="button"
                  onClick={() => setSearchPluginOpen(false)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                  aria-label="Close browser search plugin"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <form onSubmit={handleBrowserSearch} className="mt-2.5 flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchPluginQuery}
                    onChange={(e) => setSearchPluginQuery(e.target.value)}
                    placeholder="Search live web articles, docs, or links..."
                    className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!searchPluginQuery.trim() || searchingWeb}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {searchingWeb ? 'Searching...' : 'Search'}
                </button>
                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(
                    searchPluginQuery.trim() || input.trim() || 'Telegram Bot API',
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Google
                  <ExternalLink className="h-3 w-3" />
                </a>
              </form>

              {searchError && (
                <p className="mt-2 text-xs text-red-700">{searchError}</p>
              )}

              {searchResults.length > 0 && (
                <div className="mt-3 max-h-52 space-y-2 overflow-y-auto pr-1">
                  {searchResults.map((item) => (
                    <div
                      key={item.url}
                      className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white p-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block truncate text-xs font-semibold text-slate-900 hover:text-sky-700 hover:underline"
                        >
                          {item.title}
                        </a>
                        <div className="font-mono-tabular truncate text-[11px] text-slate-500">
                          {item.domain} · {item.url}
                        </div>
                        {item.snippet && (
                          <p className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                            {item.snippet}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => insertLinkIntoComposer(item)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                        >
                          <Plus className="h-3 w-3" />
                          Insert Link
                        </button>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-800 hover:bg-sky-100 whitespace-nowrap"
                        >
                          Open
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="font-medium underline"
              >
                Dismiss
              </button>
            </div>
          )}

          <form onSubmit={handleFormSubmit} className="space-y-2.5">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                thread.type === 'playground'
                  ? 'Message your AI chatbot or type /search <topic>... (Enter to send)'
                  : `Reply to ${thread.title} on Telegram...`
              }
              className="w-full resize-none rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onToggleWebSearch(!bot.webSearchEnabled)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    bot.webSearchEnabled
                      ? 'border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" />
                  {bot.webSearchEnabled ? 'Web Search: On' : 'Web Search: Off'}
                </button>

                <button
                  type="button"
                  onClick={() => setSearchPluginOpen((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    searchPluginOpen
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Search className="h-3.5 w-3.5" />
                  Search Browser
                </button>

                {thread.type === 'telegram' && (
                  <>
                    <button
                      type="button"
                      disabled={drafting || sending}
                      onClick={() => void handleAiReply(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-sky-600" />
                      {drafting ? 'Drafting...' : 'Draft with AI'}
                    </button>
                    <button
                      type="button"
                      disabled={drafting || sending}
                      onClick={() => void handleAiReply(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-800 transition-colors hover:bg-sky-100 disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <Bot className="h-3.5 w-3.5" />
                      Reply with AI
                    </button>
                  </>
                )}
              </div>

              <button
                type="submit"
                disabled={!input.trim() || sending}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
                {sending
                  ? 'Sending...'
                  : thread.type === 'telegram'
                    ? 'Send to Telegram'
                    : 'Send'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
