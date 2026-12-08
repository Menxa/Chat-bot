import { useCallback, useEffect, useMemo, useState } from 'react';
import { BotSettingsView } from './components/BotSettingsView';
import { ChatViewport } from './components/ChatViewport';
import { ConnectBotModal } from './components/ConnectBotModal';
import { Sidebar, type WorkspaceView } from './components/Sidebar';
import type {
  AppStatePayload,
  ChatThread,
  PublicBotState,
  ServerEvent,
} from './types';

function sortThreads(threads: ChatThread[]): ChatThread[] {
  return [...threads].sort((a, b) => {
    if (a.id === 'playground') return -1;
    if (b.id === 'playground') return 1;
    return b.lastMessageAt - a.lastMessageAt;
  });
}

const DEFAULT_BOT_STATE: PublicBotState = {
  connected: false,
  autoReply: true,
  webSearchEnabled: true,
  systemPrompt: '',
  welcomeMessage: '',
  thinkingMode: 'low',
  aiProvider: 'auto',
  availableProviders: {
    gemini: false,
    pollinationsFree: true,
    groq: false,
    zai: false,
    openrouter: false,
    deepseek: false,
    pollinationsKeyed: false,
  },
  pollingActive: false,
};

export default function App() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bot, setBot] = useState<PublicBotState>(DEFAULT_BOT_STATE);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>('playground');
  const [activeView, setActiveView] = useState<WorkspaceView>('chats');
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const upsertThread = useCallback((updated: ChatThread) => {
    setThreads((prev) => {
      const idx = prev.findIndex((t) => t.id === updated.id);
      if (idx === -1) {
        return sortThreads([...prev, updated]);
      }
      const next = [...prev];
      next[idx] = updated;
      return sortThreads(next);
    });
  }, []);

  useEffect(() => {
    let active = true;

    async function fetchInitial() {
      try {
        const res = await fetch('/api/state');
        if (!res.ok) {
          throw new Error('Failed to load workspace state.');
        }
        const data = (await res.json()) as AppStatePayload;
        if (!active) return;
        setBot(data.bot);
        setThreads(sortThreads(data.threads));
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to connect to server.');
        setLoading(false);
      }
    }

    void fetchInitial();

    const eventSource = new EventSource('/api/events');
    eventSource.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as ServerEvent;
        if (parsed.type === 'state_sync') {
          setBot(parsed.payload.bot);
          setThreads(sortThreads(parsed.payload.threads));
          setLoading(false);
        } else if (parsed.type === 'bot_status') {
          setBot(parsed.payload);
        } else if (parsed.type === 'thread_updated') {
          upsertThread(parsed.payload);
        } else if (parsed.type === 'error') {
          setBot((prev) => ({ ...prev, lastError: parsed.payload.message }));
        }
      } catch {
        // Ignore malformed SSE packets
      }
    };

    return () => {
      active = false;
      eventSource.close();
    };
  }, [upsertThread]);

  const activeThread = useMemo(() => {
    return (
      threads.find((t) => t.id === activeThreadId) ??
      threads[0] ?? {
        id: 'playground',
        type: 'playground' as const,
        title: 'Web AI Playground',
        unreadCount: 0,
        lastMessageAt: Date.now(),
        lastMessagePreview: '',
        messages: [],
      }
    );
  }, [threads, activeThreadId]);

  const telegramThreads = useMemo(
    () => threads.filter((t) => t.type === 'telegram'),
    [threads],
  );

  // Mark selected Telegram thread as read
  useEffect(() => {
    if (
      activeView === 'chats' &&
      activeThread.type === 'telegram' &&
      activeThread.unreadCount > 0
    ) {
      void fetch(`/api/chats/${encodeURIComponent(activeThread.id)}/read`, {
        method: 'POST',
      });
    }
  }, [activeView, activeThread.id, activeThread.type, activeThread.unreadCount]);

  async function handleToggleAutoReply(nextValue: boolean) {
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoReply: nextValue }),
      });
      const data = (await res.json()) as { bot?: PublicBotState };
      if (res.ok && data.bot) {
        setBot(data.bot);
      }
    } catch {
      // Handled via SSE or next sync
    }
  }

  async function handleToggleWebSearch(nextValue: boolean) {
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webSearchEnabled: nextValue }),
      });
      const data = (await res.json()) as { bot?: PublicBotState };
      if (res.ok && data.bot) {
        setBot(data.bot);
      }
    } catch {
      // Handled via SSE or next sync
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-sm space-y-3 rounded-xl border border-slate-200 bg-white p-6">
          <div className="h-5 w-32 animate-pulse rounded bg-slate-200" />
          <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
          <div className="h-4 w-3/4 animate-pulse rounded bg-slate-100" />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-6">
          <h1 className="text-base font-semibold text-slate-900">
            Could not load Menxa Chat bot
          </h1>
          <p className="mt-2 text-sm text-red-700">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-slate-50 text-slate-900">
      <Sidebar
        bot={bot}
        threads={threads}
        activeThreadId={activeThread.id}
        activeView={activeView}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onSelectThread={(id) => setActiveThreadId(id)}
        onSelectView={(view) => setActiveView(view)}
        onOpenConnectModal={() => setConnectModalOpen(true)}
      />

      {activeView === 'settings' ? (
        <BotSettingsView
          bot={bot}
          onBotUpdated={setBot}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
        />
      ) : (
        <ChatViewport
          bot={bot}
          thread={activeThread}
          telegramThreads={telegramThreads}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onOpenConnectModal={() => setConnectModalOpen(true)}
          onToggleAutoReply={handleToggleAutoReply}
          onToggleWebSearch={handleToggleWebSearch}
          onThreadUpdated={upsertThread}
        />
      )}

      <ConnectBotModal
        isOpen={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        onConnected={(updatedBot) => {
          setBot(updatedBot);
        }}
      />
    </div>
  );
}
