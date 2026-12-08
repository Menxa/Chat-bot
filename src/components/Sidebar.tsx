import { useMemo, useState } from 'react';
import {
  Bot,
  ExternalLink,
  MessageSquare,
  Search,
  Send,
  Settings,
  X,
} from 'lucide-react';
import type { ChatThread, PublicBotState } from '../types';

export type WorkspaceView = 'chats' | 'settings';

interface SidebarProps {
  bot: PublicBotState;
  threads: ChatThread[];
  activeThreadId: string;
  activeView: WorkspaceView;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectThread: (chatId: string) => void;
  onSelectView: (view: WorkspaceView) => void;
  onOpenConnectModal: () => void;
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function Sidebar({
  bot,
  threads,
  activeThreadId,
  activeView,
  mobileOpen,
  onCloseMobile,
  onSelectThread,
  onSelectView,
  onOpenConnectModal,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [iconError, setIconError] = useState(false);

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.username && t.username.toLowerCase().includes(q)) ||
        t.lastMessagePreview.toLowerCase().includes(q),
    );
  }, [threads, searchQuery]);

  const telegramThreads = filteredThreads.filter((t) => t.type === 'telegram');
  const playgroundThread = filteredThreads.find((t) => t.type === 'playground');

  const sidebarContent = (
    <aside className="flex h-full w-[276px] flex-col border-r border-slate-200 bg-white">
      {/* Brand + View Switcher */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {!iconError ? (
            <img
              src="/src/assets/images/menxa_app_icon_1796754880602.jpg"
              alt="Menxa Chat bot"
              referrerPolicy="no-referrer"
              onError={() => setIconError(true)}
              className="h-7 w-7 shrink-0 rounded-lg border border-slate-200 object-cover"
            />
          ) : (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700">
              <Bot className="h-4 w-4" />
            </div>
          )}
          <span className="font-display truncate text-sm font-bold tracking-tight text-slate-900">
            Menxa Chat bot
          </span>
        </div>
        <div className="flex items-center gap-1">
          <div className="flex items-center rounded-lg bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => {
                onSelectView('chats');
                onCloseMobile();
              }}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'chats'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Chats
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectView('settings');
                onCloseMobile();
              }}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'settings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              Settings
            </button>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="ml-1 rounded-md p-1 text-slate-500 hover:bg-slate-100 md:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Telegram Bot Connection Block */}
      <div className="border-b border-slate-200 px-4 py-3.5">
        {bot.connected ? (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900">
                  {bot.botName || 'Telegram Bot'}
                </div>
                <div className="truncate text-xs text-slate-500">
                  {bot.botUsername ? `@${bot.botUsername}` : `Bot #${bot.botId}`}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSelectView('settings');
                  onCloseMobile();
                }}
                className="rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Manage
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span
                className={`font-medium ${
                  bot.pollingActive ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {bot.pollingActive ? 'Connected · Polling live' : 'Connected · Polling paused'}
              </span>
              {bot.botUsername && (
                <a
                  href={`https://t.me/${bot.botUsername}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline whitespace-nowrap shrink-0"
                >
                  Open
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="text-xs leading-relaxed text-slate-600">
              Connect your Telegram bot using your token from @BotFather to chat live.
            </div>
            <button
              type="button"
              onClick={onOpenConnectModal}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-700 whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5" />
              Connect Telegram Bot
            </button>
          </div>
        )}
      </div>

      {/* Search */}
      <div className="px-3 pt-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter conversations..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {/* Conversation List */}
      <div className="flex-1 overflow-y-auto px-2 pb-4">
        {playgroundThread && (
          <div className="mt-1">
            <div className="px-2 py-1.5 text-xs font-medium text-slate-500">
              Workspace
            </div>
            <button
              type="button"
              onClick={() => {
                onSelectThread(playgroundThread.id);
                onSelectView('chats');
                onCloseMobile();
              }}
              className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left transition-colors ${
                activeView === 'chats' && activeThreadId === playgroundThread.id
                  ? 'bg-sky-50 text-slate-900'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <div
                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                  activeView === 'chats' && activeThreadId === playgroundThread.id
                    ? 'border-sky-200 bg-white text-sky-700'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                <Bot className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-slate-900">
                    {playgroundThread.title}
                  </span>
                  <span className="tabular-nums text-[11px] text-slate-400">
                    {formatRelativeTime(playgroundThread.lastMessageAt)}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-500">
                  {playgroundThread.lastMessagePreview}
                </p>
              </div>
            </button>
          </div>
        )}

        <div className="mt-3">
          <div className="flex items-center justify-between px-2 py-1.5">
            <span className="text-xs font-medium text-slate-500">
              Telegram Chats
            </span>
            <span className="tabular-nums text-xs text-slate-400">
              {telegramThreads.length}
            </span>
          </div>

          {telegramThreads.length === 0 ? (
            <div className="mx-2 mt-1 rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-3 text-xs leading-relaxed text-slate-500">
              {bot.connected
                ? `Send a message to @${bot.botUsername || 'your_bot'} on Telegram to start a live thread here.`
                : 'Connect your Telegram bot above. Incoming Telegram chats will appear here automatically.'}
            </div>
          ) : (
            <div className="space-y-0.5">
              {telegramThreads.map((thread) => {
                const isActive =
                  activeView === 'chats' && activeThreadId === thread.id;
                const initials = thread.title
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() || '')
                  .join('') || 'TG';

                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => {
                      onSelectThread(thread.id);
                      onSelectView('chats');
                      onCloseMobile();
                    }}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left transition-colors ${
                      isActive
                        ? 'bg-sky-50 text-slate-900'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs font-semibold ${
                        isActive
                          ? 'border-sky-200 bg-white text-sky-700'
                          : 'border-slate-200 bg-slate-100 text-slate-700'
                      }`}
                    >
                      {initials}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium text-slate-900">
                          {thread.title}
                        </span>
                        <span className="tabular-nums text-[11px] text-slate-400">
                          {formatRelativeTime(thread.lastMessageAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p className="truncate text-xs text-slate-500">
                          {thread.lastMessagePreview}
                        </p>
                        {thread.unreadCount > 0 && (
                          <span className="tabular-nums rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            {thread.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden h-full md:block">{sidebarContent}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/35"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
