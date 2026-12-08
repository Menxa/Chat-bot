import fs from 'fs';
import path from 'path';
import type { Response } from 'express';
import { getProviderAvailability } from './ai.ts';
import type {
  BotConnection,
  BotSettings,
  ChatMessage,
  ChatThread,
  PersistedState,
  PublicBotState,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

const DEFAULT_SYSTEM_PROMPT =
  'You are a helpful, well-organized AI assistant connected to Telegram. Structure multi-part responses clearly with concise section headings (###), Key: Value summary lines, numbered steps or bullet points, and Markdown tables when presenting comparisons or schedules.';

const DEFAULT_WELCOME_MESSAGE =
  'Hello! I am connected to TeleRelay AI. Send me any question or message and I will reply right here.';

function createDefaultPlaygroundThread(): ChatThread {
  const now = Date.now();
  return {
    id: 'playground',
    type: 'playground',
    title: 'Web AI Playground',
    unreadCount: 0,
    lastMessageAt: now,
    lastMessagePreview: 'Test your chatbot locally or forward replies to Telegram.',
    messages: [],
  };
}

function createInitialState(): PersistedState {
  return {
    connection: {
      connected: false,
      pollingActive: false,
      lastUpdateId: 0,
    },
    settings: {
      autoReply: true,
      webSearchEnabled: true,
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
      welcomeMessage: DEFAULT_WELCOME_MESSAGE,
      thinkingMode: 'low',
      aiProvider: 'auto',
    },
    threads: {
      playground: createDefaultPlaygroundThread(),
    },
  };
}

export function maskBotToken(token: string): string {
  const trimmed = token.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0 && trimmed.length > colonIdx + 6) {
    const prefix = trimmed.slice(0, colonIdx);
    const suffix = trimmed.slice(-4);
    return `${prefix}:••••••${suffix}`;
  }
  if (trimmed.length > 8) {
    return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
  }
  return '••••••••';
}

class StateStore {
  private state: PersistedState;
  private sseClients = new Set<Response>();

  constructor() {
    this.state = this.loadState();
  }

  private loadState(): PersistedState {
    try {
      if (fs.existsSync(STATE_FILE)) {
        const raw = fs.readFileSync(STATE_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        const base = createInitialState();
        return {
          connection: {
            ...base.connection,
            ...(parsed.connection ?? {}),
            pollingActive: false,
          },
          settings: {
            ...base.settings,
            ...(parsed.settings ?? {}),
          },
          threads: {
            playground: base.threads.playground,
            ...(parsed.threads ?? {}),
          },
        };
      }
    } catch (error) {
      console.warn('Could not load saved state, using fresh defaults:', error);
    }
    return createInitialState();
  }

  private saveState(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(STATE_FILE, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch (error) {
      console.error('Failed to persist state:', error);
    }
  }

  addSseClient(res: Response): void {
    this.sseClients.add(res);
  }

  removeSseClient(res: Response): void {
    this.sseClients.delete(res);
  }

  broadcast(event: { type: string; payload: unknown }): void {
    const serialized = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(serialized);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  getBotToken(): string | undefined {
    return this.state.connection.token;
  }

  getLastUpdateId(): number {
    return this.state.connection.lastUpdateId;
  }

  setLastUpdateId(updateId: number, force = false): void {
    if (force || updateId > this.state.connection.lastUpdateId) {
      this.state.connection.lastUpdateId = updateId;
      this.saveState();
    }
  }

  getSettings(): BotSettings {
    return { ...this.state.settings };
  }

  getPublicBotState(): PublicBotState {
    const { connection, settings } = this.state;
    return {
      connected: connection.connected,
      botId: connection.botId,
      botName: connection.botName,
      botUsername: connection.botUsername,
      maskedToken: connection.maskedToken,
      pollingActive: connection.pollingActive,
      lastError: connection.lastError,
      autoReply: settings.autoReply,
      webSearchEnabled: settings.webSearchEnabled ?? true,
      systemPrompt: settings.systemPrompt,
      welcomeMessage: settings.welcomeMessage,
      thinkingMode: settings.thinkingMode,
      aiProvider: settings.aiProvider ?? 'auto',
      availableProviders: getProviderAvailability(),
    };
  }

  getSortedThreads(): ChatThread[] {
    const threads = Object.values(this.state.threads);
    return threads.sort((a, b) => {
      if (a.id === 'playground') return -1;
      if (b.id === 'playground') return 1;
      return b.lastMessageAt - a.lastMessageAt;
    });
  }

  getPublicSnapshot(): { bot: PublicBotState; threads: ChatThread[] } {
    return {
      bot: this.getPublicBotState(),
      threads: this.getSortedThreads(),
    };
  }

  getThread(chatId: string): ChatThread | undefined {
    return this.state.threads[chatId];
  }

  setBotConnection(data: Partial<BotConnection>): PublicBotState {
    const tokenChanged =
      data.token !== undefined && data.token !== this.state.connection.token;
    const botIdChanged =
      data.botId !== undefined &&
      this.state.connection.botId !== undefined &&
      data.botId !== this.state.connection.botId;

    this.state.connection = {
      ...this.state.connection,
      ...data,
      ...(tokenChanged || botIdChanged ? { lastUpdateId: data.lastUpdateId ?? 0 } : {}),
    };
    this.saveState();
    const publicBot = this.getPublicBotState();
    this.broadcast({ type: 'bot_status', payload: publicBot });
    return publicBot;
  }

  disconnectBot(): PublicBotState {
    this.state.connection = {
      connected: false,
      pollingActive: false,
      lastUpdateId: 0,
    };
    this.saveState();
    const publicBot = this.getPublicBotState();
    this.broadcast({ type: 'bot_status', payload: publicBot });
    return publicBot;
  }

  updateSettings(partial: Partial<BotSettings>): PublicBotState {
    this.state.settings = {
      ...this.state.settings,
      ...partial,
    };
    this.saveState();
    const publicBot = this.getPublicBotState();
    this.broadcast({ type: 'bot_status', payload: publicBot });
    return publicBot;
  }

  appendMessage(
    threadMeta: {
      id: string;
      type: 'playground' | 'telegram';
      title: string;
      username?: string;
      chatType?: string;
      incrementUnread?: boolean;
    },
    message: ChatMessage,
  ): ChatThread {
    const existing = this.state.threads[threadMeta.id];
    const thread: ChatThread = existing
      ? {
          ...existing,
          title: threadMeta.title || existing.title,
          username: threadMeta.username ?? existing.username,
          chatType: threadMeta.chatType ?? existing.chatType,
          messages: [...existing.messages, message].slice(-200),
          lastMessageAt: message.timestamp,
          lastMessagePreview: message.text.slice(0, 140),
          unreadCount: threadMeta.incrementUnread
            ? existing.unreadCount + 1
            : existing.unreadCount,
        }
      : {
          id: threadMeta.id,
          type: threadMeta.type,
          title: threadMeta.title,
          username: threadMeta.username,
          chatType: threadMeta.chatType,
          unreadCount: threadMeta.incrementUnread ? 1 : 0,
          lastMessageAt: message.timestamp,
          lastMessagePreview: message.text.slice(0, 140),
          messages: [message],
        };

    this.state.threads[threadMeta.id] = thread;
    this.saveState();
    this.broadcast({ type: 'thread_updated', payload: thread });
    return thread;
  }

  markThreadRead(chatId: string): ChatThread | undefined {
    const thread = this.state.threads[chatId];
    if (!thread) return undefined;
    if (thread.unreadCount > 0) {
      thread.unreadCount = 0;
      this.saveState();
      this.broadcast({ type: 'thread_updated', payload: thread });
    }
    return thread;
  }

  clearThread(chatId: string): ChatThread | undefined {
    const thread = this.state.threads[chatId];
    if (!thread) return undefined;
    thread.messages = [];
    thread.unreadCount = 0;
    thread.lastMessageAt = Date.now();
    thread.lastMessagePreview =
      thread.type === 'playground'
        ? 'Conversation cleared. Start a new chat below.'
        : 'Conversation history cleared.';
    this.saveState();
    this.broadcast({ type: 'thread_updated', payload: thread });
    return thread;
  }
}

export const store = new StateStore();
