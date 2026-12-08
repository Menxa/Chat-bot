import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { generateChatReply } from './server/ai.ts';
import { searchWebLive } from './server/search.ts';
import { store } from './server/store.ts';
import {
  connectTelegramBot,
  disconnectTelegramBot,
  restoreTelegramConnectionOnBoot,
  sendTelegramMessage,
  testTelegramConnection,
} from './server/telegram.ts';
import type { AiProviderId, ThinkingMode } from './server/types.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Current snapshot (never contains raw bot token)
  app.get('/api/state', (_req, res) => {
    res.json(store.getPublicSnapshot());
  });

  // Real-time Server-Sent Events stream
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    store.addSseClient(res);
    res.write(
      `data: ${JSON.stringify({
        type: 'state_sync',
        payload: store.getPublicSnapshot(),
      })}\n\n`,
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(': keep-alive\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      store.removeSseClient(res);
    });
  });

  // Connect Telegram Bot with only the Bot Token
  app.post('/api/telegram/connect', async (req, res) => {
    try {
      const token = typeof req.body?.token === 'string' ? req.body.token : '';
      const bot = await connectTelegramBot(token);
      res.json({ bot });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to connect Telegram bot.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/telegram/test', async (_req, res) => {
    try {
      const bot = await testTelegramConnection();
      res.json({ bot });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Connection test failed.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/telegram/disconnect', (_req, res) => {
    const bot = disconnectTelegramBot();
    res.json({ bot });
  });

  // Live Browser Search Plugin endpoint
  app.post('/api/search', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }
    try {
      const results = await searchWebLive(query, 8);
      res.json({ query, results });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Web search failed.';
      res.status(500).json({ error: message });
    }
  });

  // Update AI chatbot settings
  app.patch('/api/settings', (req, res) => {
    const body = req.body ?? {};
    const updates: {
      autoReply?: boolean;
      webSearchEnabled?: boolean;
      systemPrompt?: string;
      welcomeMessage?: string;
      thinkingMode?: ThinkingMode;
      aiProvider?: AiProviderId;
    } = {};

    const validProviders: AiProviderId[] = [
      'auto',
      'gemini',
      'pollinations-free',
      'groq-qwen',
      'zai-glm',
      'openrouter-free',
      'deepseek',
      'pollinations-deepseek',
      'pollinations-qwen',
      'pollinations-glm',
    ];

    if (typeof body.autoReply === 'boolean') {
      updates.autoReply = body.autoReply;
    }
    if (typeof body.webSearchEnabled === 'boolean') {
      updates.webSearchEnabled = body.webSearchEnabled;
    }
    if (typeof body.systemPrompt === 'string' && body.systemPrompt.trim()) {
      updates.systemPrompt = body.systemPrompt.trim();
    }
    if (typeof body.welcomeMessage === 'string' && body.welcomeMessage.trim()) {
      updates.welcomeMessage = body.welcomeMessage.trim();
    }
    if (body.thinkingMode === 'low' || body.thinkingMode === 'medium') {
      updates.thinkingMode = body.thinkingMode;
    }
    if (
      typeof body.aiProvider === 'string' &&
      validProviders.includes(body.aiProvider as AiProviderId)
    ) {
      updates.aiProvider = body.aiProvider as AiProviderId;
    }

    const bot = store.updateSettings(updates);
    res.json({ bot });
  });

  app.post('/api/chats/:chatId/read', (req, res) => {
    const thread = store.markThreadRead(req.params.chatId);
    if (!thread) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ thread });
  });

  app.delete('/api/chats/:chatId', (req, res) => {
    const thread = store.clearThread(req.params.chatId);
    if (!thread) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ thread });
  });

  // Web AI Playground chat
  app.post('/api/chats/playground/send', async (req, res) => {
    const text = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    const userMsg = {
      id: crypto.randomUUID(),
      chatId: 'playground',
      sender: 'user' as const,
      senderName: 'You',
      text,
      timestamp: Date.now(),
      source: 'web' as const,
    };

    const threadAfterUser = store.appendMessage(
      {
        id: 'playground',
        type: 'playground',
        title: 'Web AI Playground',
        incrementUnread: false,
      },
      userMsg,
    );

    try {
      const settings = store.getSettings();
      const useSearch =
        typeof req.body?.webSearch === 'boolean'
          ? req.body.webSearch
          : settings.webSearchEnabled ?? true;
      const { text: replyText, sources } = await generateChatReply({
        provider: settings.aiProvider ?? 'auto',
        messages: threadAfterUser.messages,
        systemPrompt: settings.systemPrompt,
        thinkingMode: settings.thinkingMode,
        webSearchEnabled: useSearch,
      });

      const botName = store.getPublicBotState().botName || 'AI Chatbot';
      const botMsg = {
        id: crypto.randomUUID(),
        chatId: 'playground',
        sender: 'bot' as const,
        senderName: botName,
        text: replyText,
        timestamp: Date.now(),
        source: 'web' as const,
        sources,
      };

      const threadAfterBot = store.appendMessage(
        {
          id: 'playground',
          type: 'playground',
          title: 'Web AI Playground',
          incrementUnread: false,
        },
        botMsg,
      );

      res.json({ thread: threadAfterBot, userMessage: userMsg, botMessage: botMsg });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate AI reply.';
      res.status(500).json({ error: message });
    }
  });

  // Send manual message directly to a Telegram chat
  app.post('/api/chats/:chatId/send', async (req, res) => {
    const { chatId } = req.params;
    const text = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    const thread = store.getThread(chatId);
    if (!thread || thread.type !== 'telegram') {
      res.status(404).json({ error: 'Telegram conversation not found.' });
      return;
    }

    try {
      const sent = await sendTelegramMessage(chatId, text);
      const updated = store.appendMessage(
        {
          id: chatId,
          type: 'telegram',
          title: thread.title,
          username: thread.username,
          chatType: thread.chatType,
          incrementUnread: false,
        },
        {
          id: crypto.randomUUID(),
          chatId,
          sender: 'operator',
          senderName: 'You (via Web)',
          text,
          timestamp: Date.now(),
          source: 'web',
          deliveredToTelegram: true,
          telegramMessageId: sent.message_id,
        },
      );
      store.markThreadRead(chatId);
      res.json({ thread: updated });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to send Telegram message.';
      res.status(400).json({ error: message });
    }
  });

  // Generate an AI draft or send an AI reply directly to a Telegram chat
  app.post('/api/chats/:chatId/ai-reply', async (req, res) => {
    const { chatId } = req.params;
    const draftOnly = Boolean(req.body?.draftOnly);
    const thread = store.getThread(chatId);
    if (!thread || thread.type !== 'telegram') {
      res.status(404).json({ error: 'Telegram conversation not found.' });
      return;
    }

    try {
      const settings = store.getSettings();
      const { text: replyText, sources } = await generateChatReply({
        provider: settings.aiProvider ?? 'auto',
        messages: thread.messages,
        systemPrompt: settings.systemPrompt,
        thinkingMode: settings.thinkingMode,
        webSearchEnabled: settings.webSearchEnabled ?? true,
        draftInstruction:
          'Draft a clear, helpful reply to the user based on this conversation.',
      });

      if (draftOnly) {
        res.json({ draft: replyText, sources });
        return;
      }

      const sent = await sendTelegramMessage(chatId, replyText, sources);
      const botName = store.getPublicBotState().botName || 'AI Chatbot';
      const updated = store.appendMessage(
        {
          id: chatId,
          type: 'telegram',
          title: thread.title,
          username: thread.username,
          chatType: thread.chatType,
          incrementUnread: false,
        },
        {
          id: crypto.randomUUID(),
          chatId,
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
      store.markThreadRead(chatId);
      res.json({ thread: updated });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate AI reply.';
      res.status(500).json({ error: message });
    }
  });

  // Forward a Playground message or reply to any Telegram chat
  app.post('/api/chats/playground/forward', async (req, res) => {
    const targetChatId =
      typeof req.body?.targetChatId === 'string' ? req.body.targetChatId.trim() : '';
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    if (!targetChatId || !text) {
      res.status(400).json({ error: 'Target Telegram chat and message text are required.' });
      return;
    }

    const thread = store.getThread(targetChatId);
    if (!thread || thread.type !== 'telegram') {
      res.status(404).json({ error: 'Target Telegram conversation not found.' });
      return;
    }

    try {
      const sent = await sendTelegramMessage(targetChatId, text);
      const updated = store.appendMessage(
        {
          id: targetChatId,
          type: 'telegram',
          title: thread.title,
          username: thread.username,
          chatType: thread.chatType,
          incrementUnread: false,
        },
        {
          id: crypto.randomUUID(),
          chatId: targetChatId,
          sender: 'operator',
          senderName: 'Forwarded from Web',
          text,
          timestamp: Date.now(),
          source: 'web',
          deliveredToTelegram: true,
          telegramMessageId: sent.message_id,
        },
      );
      res.json({ thread: updated });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to forward message.';
      res.status(400).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Menxa Chat bot server running on http://0.0.0.0:${PORT}`);
    void restoreTelegramConnectionOnBoot();
  });
}

void startServer();
