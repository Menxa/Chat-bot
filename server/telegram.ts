import crypto from 'crypto';
import { generateChatReply } from './ai.ts';
import { maskBotToken, store } from './store.ts';
import type { ChatMessage, PublicBotState, SearchSource } from './types.ts';

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  photo?: unknown[];
  document?: { file_name?: string };
  voice?: unknown;
  audio?: unknown;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
}

let pollingAbortController: AbortController | null = null;
let pollingSessionId = 0;
let hadPollingError = false;
const chatQueues = new Map<string, Promise<void>>();
const processedUpdateKeys = new Set<string>();
const processedMessageKeys = new Set<string>();

function rememberKey(set: Set<string>, key: string, maxSize = 2000): boolean {
  if (set.has(key)) return false;
  set.add(key);
  if (set.size > maxSize) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) {
      set.delete(oldest);
    }
  }
  return true;
}

function enqueueChatTask(chatId: string, task: () => Promise<void>): void {
  const prev = chatQueues.get(chatId) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(task)
    .finally(() => {
      if (chatQueues.get(chatId) === next) {
        chatQueues.delete(chatId);
      }
    });
  chatQueues.set(chatId, next);
}

async function callTelegramApi<T>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });

  const data = (await response.json()) as TelegramApiResponse<T>;
  if (!data.ok || data.result === undefined) {
    const err = new Error(data.description || `Telegram API error (${response.status})`);
    (err as Error & { statusCode?: number }).statusCode = data.error_code ?? response.status;
    throw err;
  }
  return data.result;
}

function splitTelegramText(text: string, maxLength = 4000): string[] {
  if (text.length <= maxLength) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxLength) {
    let splitIdx = remaining.lastIndexOf('\n', maxLength);
    if (splitIdx < maxLength * 0.5) {
      splitIdx = remaining.lastIndexOf(' ', maxLength);
    }
    if (splitIdx <= 0) {
      splitIdx = maxLength;
    }
    chunks.push(remaining.slice(0, splitIdx).trimEnd());
    remaining = remaining.slice(splitIdx).trimStart();
  }
  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  return chunks;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatInlineHtml(line: string): string {
  const linkTokens: Array<{ placeholder: string; html: string }> = [];
  let tokenized = line.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_full, label: string, url: string) => {
      const idx = linkTokens.length;
      const placeholder = `@@LINK_${idx}@@`;
      const safeHref = escapeHtml(url.replace(/[.,;:!?]+$/, ''));
      const safeLabel = escapeHtml(label.trim());
      linkTokens.push({
        placeholder,
        html: `<a href="${safeHref}">${safeLabel}</a>`,
      });
      return placeholder;
    },
  );

  tokenized = escapeHtml(tokenized);
  tokenized = tokenized.replace(/`([^`]+)`/g, '<code>$1</code>');
  tokenized = tokenized.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');

  for (const token of linkTokens) {
    tokenized = tokenized.replace(token.placeholder, token.html);
  }
  return tokenized;
}

function formatTelegramHtml(rawText: string): string {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const formatted: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i++;
      }
      formatted.push(`<pre>${codeLines.join('\n')}</pre>`);
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      formatted.push(`\n<b>${escapeHtml(headingMatch[1].replace(/\*\*/g, '').trim())}</b>`);
      i++;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())
    ) {
      const headers = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((h) => h.trim());
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        const cols = lines[i]
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
        const parts = headers.map(
          (h, idx) => `<b>${escapeHtml(h)}:</b> ${formatInlineHtml(cols[idx] ?? '-')}`,
        );
        formatted.push(`• ${parts.join(' · ')}`);
        i++;
      }
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      formatted.push(`• ${formatInlineHtml(trimmed.replace(/^[-*]\s+/, ''))}`);
      i++;
      continue;
    }

    formatted.push(formatInlineHtml(lines[i]));
    i++;
  }

  return formatted.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function sendTelegramMessage(
  chatId: string | number,
  text: string,
  sources?: SearchSource[],
): Promise<TelegramMessage> {
  const token = store.getBotToken();
  if (!token) {
    throw new Error('No Telegram bot is connected.');
  }

  let fullText = text;
  if (sources && sources.length > 0) {
    const missingSources = sources.filter((s) => !text.includes(s.url)).slice(0, 4);
    if (missingSources.length > 0) {
      const linksBlock = missingSources
        .map((s) => `• [${s.title}](${s.url})`)
        .join('\n');
      fullText = `${text}\n\n### Embedded Links\n${linksBlock}`;
    }
  }

  const chunks = splitTelegramText(fullText, 3600);
  let lastSent!: TelegramMessage;

  for (const chunk of chunks) {
    const htmlChunk = formatTelegramHtml(chunk);
    try {
      lastSent = await callTelegramApi<TelegramMessage>(token, 'sendMessage', {
        chat_id: chatId,
        text: htmlChunk,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      });
    } catch {
      lastSent = await callTelegramApi<TelegramMessage>(token, 'sendMessage', {
        chat_id: chatId,
        text: chunk,
      });
    }
  }

  return lastSent;
}

async function sendTypingIndicator(token: string, chatId: number): Promise<void> {
  try {
    await callTelegramApi<boolean>(token, 'sendChatAction', {
      chat_id: chatId,
      action: 'typing',
    });
  } catch {
    // Typing indicator is best-effort only.
  }
}

function formatChatTitle(chat: TelegramChat, from?: TelegramUser): string {
  if (chat.title) return chat.title;
  const first = chat.first_name ?? from?.first_name ?? '';
  const last = chat.last_name ?? from?.last_name ?? '';
  const fullName = `${first} ${last}`.trim();
  if (fullName) return fullName;
  if (chat.username) return `@${chat.username}`;
  return `Chat ${chat.id}`;
}

function extractIncomingText(msg: TelegramMessage): string | null {
  if (msg.text && msg.text.trim()) return msg.text.trim();
  if (msg.caption && msg.caption.trim()) return msg.caption.trim();
  if (msg.photo) return '[Sent a photo]';
  if (msg.document) return `[Sent document: ${msg.document.file_name || 'file'}]`;
  if (msg.voice) return '[Sent a voice message]';
  if (msg.audio) return '[Sent an audio file]';
  return null;
}

async function processIncomingMessage(token: string, msg: TelegramMessage): Promise<void> {
  const text = extractIncomingText(msg);
  if (!text) return;

  const chatIdStr = String(msg.chat.id);
  const title = formatChatTitle(msg.chat, msg.from);
  const senderName =
    [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') ||
    (msg.from?.username ? `@${msg.from.username}` : title);

  const settings = store.getSettings();
  const botName = store.getPublicBotState().botName || 'Bot';

  // Handle /reset command
  if (text.startsWith('/reset')) {
    store.clearThread(chatIdStr);
    const resetReply = 'Conversation history cleared. How can I help you next?';
    const sent = await sendTelegramMessage(msg.chat.id, resetReply);
    store.appendMessage(
      {
        id: chatIdStr,
        type: 'telegram',
        title,
        username: msg.chat.username ?? msg.from?.username,
        chatType: msg.chat.type,
        incrementUnread: false,
      },
      {
        id: crypto.randomUUID(),
        chatId: chatIdStr,
        sender: 'bot',
        senderName: botName,
        text: resetReply,
        timestamp: Date.now(),
        source: 'telegram',
        deliveredToTelegram: true,
        telegramMessageId: sent.message_id,
      },
    );
    return;
  }

  const incomingMsg: ChatMessage = {
    id: crypto.randomUUID(),
    chatId: chatIdStr,
    sender: 'user',
    senderName,
    text,
    timestamp: (msg.date || Math.floor(Date.now() / 1000)) * 1000,
    source: 'telegram',
    telegramMessageId: msg.message_id,
  };

  const updatedThread = store.appendMessage(
    {
      id: chatIdStr,
      type: 'telegram',
      title,
      username: msg.chat.username ?? msg.from?.username,
      chatType: msg.chat.type,
      incrementUnread: true,
    },
    incomingMsg,
  );

  // Handle /start command
  if (text.startsWith('/start')) {
    const welcome = settings.welcomeMessage;
    const sent = await sendTelegramMessage(msg.chat.id, welcome);
    store.appendMessage(
      {
        id: chatIdStr,
        type: 'telegram',
        title,
        username: msg.chat.username ?? msg.from?.username,
        chatType: msg.chat.type,
        incrementUnread: false,
      },
      {
        id: crypto.randomUUID(),
        chatId: chatIdStr,
        sender: 'bot',
        senderName: botName,
        text: welcome,
        timestamp: Date.now(),
        source: 'telegram',
        deliveredToTelegram: true,
        telegramMessageId: sent.message_id,
      },
    );
    return;
  }

  // Handle /help command
  if (text.startsWith('/help')) {
    const helpText =
      'Available commands:\n/start — Start conversation\n/search <query> — Search the web and return links\n/reset — Clear chat context\n/help — Show commands\n\nSend any message to chat with the AI assistant.';
    const sent = await sendTelegramMessage(msg.chat.id, helpText);
    store.appendMessage(
      {
        id: chatIdStr,
        type: 'telegram',
        title,
        username: msg.chat.username ?? msg.from?.username,
        chatType: msg.chat.type,
        incrementUnread: false,
      },
      {
        id: crypto.randomUUID(),
        chatId: chatIdStr,
        sender: 'bot',
        senderName: botName,
        text: helpText,
        timestamp: Date.now(),
        source: 'telegram',
        deliveredToTelegram: true,
        telegramMessageId: sent.message_id,
      },
    );
    return;
  }

  const isExplicitSearch = /^\/search\b/i.test(text);
  if (!settings.autoReply && !isExplicitSearch) {
    return;
  }

  if (isExplicitSearch && !text.replace(/^\/search\s*/i, '').trim()) {
    const usageText = 'Usage: `/search <query>` — Example: `/search Telegram Bot API documentation`';
    const sent = await sendTelegramMessage(msg.chat.id, usageText);
    store.appendMessage(
      {
        id: chatIdStr,
        type: 'telegram',
        title,
        username: msg.chat.username ?? msg.from?.username,
        chatType: msg.chat.type,
        incrementUnread: false,
      },
      {
        id: crypto.randomUUID(),
        chatId: chatIdStr,
        sender: 'bot',
        senderName: botName,
        text: usageText,
        timestamp: Date.now(),
        source: 'telegram',
        deliveredToTelegram: true,
        telegramMessageId: sent.message_id,
      },
    );
    return;
  }

  await sendTypingIndicator(token, msg.chat.id);
  const typingTimer = setInterval(() => {
    void sendTypingIndicator(token, msg.chat.id);
  }, 4000);

  try {
    const { text: replyText, sources } = await generateChatReply({
      provider: settings.aiProvider ?? 'auto',
      messages: updatedThread.messages,
      systemPrompt: settings.systemPrompt,
      thinkingMode: settings.thinkingMode,
      webSearchEnabled: isExplicitSearch || (settings.webSearchEnabled ?? true),
    });

    clearInterval(typingTimer);
    const sent = await sendTelegramMessage(msg.chat.id, replyText, sources);

    store.appendMessage(
      {
        id: chatIdStr,
        type: 'telegram',
        title,
        username: msg.chat.username ?? msg.from?.username,
        chatType: msg.chat.type,
        incrementUnread: false,
      },
      {
        id: crypto.randomUUID(),
        chatId: chatIdStr,
        sender: 'bot',
        senderName: botName,
        text: replyText,
        timestamp: Date.now(),
        source: 'telegram',
        sources,
        deliveredToTelegram: true,
        telegramMessageId: sent.message_id,
      },
    );
    store.setBotConnection({ lastError: undefined });
  } catch (error) {
    clearInterval(typingTimer);
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error(`[Telegram AI Error] chat=${chatIdStr}:`, errMsg);
    store.setBotConnection({ lastError: errMsg });
    store.broadcast({ type: 'error', payload: { message: errMsg } });

    // Notify the Telegram user with a helpful reason
    try {
      const lowerErr = errMsg.toLowerCase();
      const retryMatch = errMsg.match(/retry after\s+(\d+)\s*s/i);
      let notice =
        'I encountered a temporary issue generating a response. Please try sending your message again in a moment.';
      if (retryMatch) {
        notice = `Free AI rate limit reached. Please wait ${retryMatch[1]} seconds and send your message again.`;
      } else if (lowerErr.includes('quota') || lowerErr.includes('insufficient balance')) {
        notice =
          'The selected AI provider reached its quota or balance limit. Please switch to another free model in Menxa Bot Settings or try again shortly.';
      }

      const sent = await sendTelegramMessage(msg.chat.id, notice);
      store.appendMessage(
        {
          id: chatIdStr,
          type: 'telegram',
          title,
          username: msg.chat.username ?? msg.from?.username,
          chatType: msg.chat.type,
          incrementUnread: false,
        },
        {
          id: crypto.randomUUID(),
          chatId: chatIdStr,
          sender: 'bot',
          senderName: botName,
          text: notice,
          timestamp: Date.now(),
          source: 'telegram',
          deliveredToTelegram: true,
          telegramMessageId: sent.message_id,
        },
      );
    } catch {
      // Ignore secondary send error
    }
  }
}

function handleIncomingUpdate(
  token: string,
  botId: number | undefined,
  update: TelegramUpdate,
): void {
  const botScope = String(botId ?? token.split(':')[0] ?? 'bot');
  const updateKey = `${botScope}:${update.update_id}`;

  store.setLastUpdateId(update.update_id);

  if (!rememberKey(processedUpdateKeys, updateKey)) {
    return;
  }

  const msg = update.message;
  if (!msg) return;
  if (msg.from?.is_bot) return;

  const chatIdStr = String(msg.chat.id);
  const msgKey = `${botScope}:${chatIdStr}:${msg.message_id}`;
  if (!rememberKey(processedMessageKeys, msgKey)) {
    return;
  }

  enqueueChatTask(chatIdStr, () => processIncomingMessage(token, msg));
}

async function runPollLoop(sessionId: number, token: string): Promise<void> {
  while (sessionId === pollingSessionId) {
    const controller = new AbortController();
    pollingAbortController = controller;
    const timeoutId = setTimeout(() => controller.abort(), 35000);

    try {
      const lastUpdateId = store.getLastUpdateId();
      const updates = await callTelegramApi<TelegramUpdate[]>(
        token,
        'getUpdates',
        {
          ...(lastUpdateId > 0 ? { offset: lastUpdateId + 1 } : {}),
          timeout: 25,
          allowed_updates: ['message'],
        },
        controller.signal,
      );

      clearTimeout(timeoutId);

      if (sessionId !== pollingSessionId) break;

      if (hadPollingError) {
        hadPollingError = false;
        store.setBotConnection({ lastError: undefined, pollingActive: true });
      }

      const botId = store.getPublicBotState().botId;
      let maxBatchUpdateId = 0;

      for (const update of updates) {
        if (sessionId !== pollingSessionId) break;
        if (update.update_id > maxBatchUpdateId) {
          maxBatchUpdateId = update.update_id;
        }
        handleIncomingUpdate(token, botId, update);
      }

      // Ensure polling offset always advances past the received batch even if
      // lastUpdateId was previously higher from another bot or session.
      if (updates.length > 0 && maxBatchUpdateId > 0 && maxBatchUpdateId < lastUpdateId) {
        store.setLastUpdateId(maxBatchUpdateId, true);
      }
    } catch (error) {
      clearTimeout(timeoutId);
      if (sessionId !== pollingSessionId) break;

      const isAbort = error instanceof Error && error.name === 'AbortError';
      if (isAbort) {
        continue;
      }

      const statusCode = (error as Error & { statusCode?: number }).statusCode;
      const msg = error instanceof Error ? error.message : String(error);

      if (statusCode === 401 || statusCode === 404) {
        hadPollingError = true;
        store.setBotConnection({
          pollingActive: false,
          lastError: 'Telegram rejected the bot token. Please reconnect with a valid token.',
        });
        break;
      }

      if (statusCode === 409) {
        hadPollingError = true;
        store.setBotConnection({
          lastError:
            'Another polling client or webhook is active on this bot token. Retrying in 5s...',
        });
        await new Promise((resolve) => setTimeout(resolve, 5000));
        continue;
      }

      hadPollingError = true;
      store.setBotConnection({ lastError: `Telegram sync warning: ${msg}` });
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

export function stopTelegramPolling(): void {
  pollingSessionId += 1;
  if (pollingAbortController) {
    pollingAbortController.abort();
    pollingAbortController = null;
  }
}

export function startTelegramPolling(): void {
  const token = store.getBotToken();
  if (!token) return;

  stopTelegramPolling();
  hadPollingError = false;
  const currentSession = pollingSessionId;
  store.setBotConnection({ pollingActive: true, lastError: undefined });
  void runPollLoop(currentSession, token);
}

export async function connectTelegramBot(rawToken: string): Promise<PublicBotState> {
  const token = rawToken.trim();
  if (!token || !token.includes(':')) {
    throw new Error('Please enter a valid Telegram Bot Token from @BotFather (format: 123456:ABC-DEF...).');
  }

  const botUser = await callTelegramApi<TelegramUser>(token, 'getMe');

  // Switch cleanly from webhook mode (if any) to long polling
  await callTelegramApi<boolean>(token, 'deleteWebhook', {
    drop_pending_updates: false,
  });

  processedUpdateKeys.clear();
  processedMessageKeys.clear();

  const updated = store.setBotConnection({
    connected: true,
    token,
    botId: botUser.id,
    botName: botUser.first_name,
    botUsername: botUser.username,
    maskedToken: maskBotToken(token),
    pollingActive: true,
    lastUpdateId: 0,
    lastError: undefined,
  });

  startTelegramPolling();
  return updated;
}

export async function testTelegramConnection(): Promise<PublicBotState> {
  const token = store.getBotToken();
  if (!token) {
    throw new Error('No Telegram bot is currently connected.');
  }
  const botUser = await callTelegramApi<TelegramUser>(token, 'getMe');
  return store.setBotConnection({
    connected: true,
    botId: botUser.id,
    botName: botUser.first_name,
    botUsername: botUser.username,
    lastError: undefined,
  });
}

export function disconnectTelegramBot(): PublicBotState {
  stopTelegramPolling();
  return store.disconnectBot();
}

export async function restoreTelegramConnectionOnBoot(): Promise<void> {
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (envToken && !store.getBotToken()) {
    try {
      await connectTelegramBot(envToken);
      console.log('Connected Telegram bot from TELEGRAM_BOT_TOKEN environment variable.');
      return;
    } catch (err) {
      console.error('Failed to connect TELEGRAM_BOT_TOKEN on startup:', err);
    }
  }

  const savedToken = store.getBotToken();
  if (savedToken) {
    try {
      await testTelegramConnection();
      startTelegramPolling();
      console.log('Restored active Telegram bot polling connection.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.setBotConnection({
        pollingActive: false,
        lastError: `Could not resume saved bot connection: ${msg}`,
      });
    }
  }
}
