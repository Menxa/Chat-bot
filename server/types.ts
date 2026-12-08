export type ThinkingMode = 'low' | 'medium';

export type AiProviderId =
  | 'auto'
  | 'gemini'
  | 'pollinations-free'
  | 'groq-qwen'
  | 'zai-glm'
  | 'openrouter-free'
  | 'deepseek'
  | 'pollinations-deepseek'
  | 'pollinations-qwen'
  | 'pollinations-glm';

export interface ProviderAvailability {
  gemini: boolean;
  pollinationsFree: boolean;
  groq: boolean;
  zai: boolean;
  openrouter: boolean;
  deepseek: boolean;
  pollinationsKeyed: boolean;
}

export interface SearchSource {
  title: string;
  url: string;
  domain: string;
  snippet?: string;
}

export interface BotSettings {
  autoReply: boolean;
  webSearchEnabled: boolean;
  systemPrompt: string;
  welcomeMessage: string;
  thinkingMode: ThinkingMode;
  aiProvider: AiProviderId;
}

export interface BotConnection {
  connected: boolean;
  token?: string;
  botId?: number;
  botName?: string;
  botUsername?: string;
  maskedToken?: string;
  pollingActive: boolean;
  lastUpdateId: number;
  lastError?: string;
}

export interface PublicBotState {
  connected: boolean;
  botId?: number;
  botName?: string;
  botUsername?: string;
  maskedToken?: string;
  autoReply: boolean;
  webSearchEnabled: boolean;
  systemPrompt: string;
  welcomeMessage: string;
  thinkingMode: ThinkingMode;
  aiProvider: AiProviderId;
  availableProviders: ProviderAvailability;
  pollingActive: boolean;
  lastError?: string;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  sender: 'user' | 'bot' | 'operator';
  senderName: string;
  text: string;
  timestamp: number;
  source: 'web' | 'telegram';
  sources?: SearchSource[];
  deliveredToTelegram?: boolean;
  telegramMessageId?: number;
}

export interface ChatThread {
  id: string;
  type: 'playground' | 'telegram';
  title: string;
  username?: string;
  chatType?: string;
  unreadCount: number;
  lastMessageAt: number;
  lastMessagePreview: string;
  messages: ChatMessage[];
}

export interface PersistedState {
  connection: BotConnection;
  settings: BotSettings;
  threads: Record<string, ChatThread>;
}
