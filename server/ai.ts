import { generateBotReply as generateGeminiReply } from './gemini.ts';
import {
  extractLinksFromText,
  mergeSources,
  searchWebLive,
  shouldAutoSearch,
} from './search.ts';
import type {
  AiProviderId,
  ChatMessage,
  ProviderAvailability,
  SearchSource,
  ThinkingMode,
} from './types.ts';

export function getProviderAvailability(): ProviderAvailability {
  return {
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    pollinationsFree: true,
    groq: Boolean(process.env.GROQ_API_KEY?.trim()),
    zai: Boolean(process.env.ZAI_API_KEY?.trim()),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    deepseek: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
    pollinationsKeyed: Boolean(process.env.POLLINATIONS_API_KEY?.trim()),
  };
}

const providerCooldownUntil = new Map<string, number>();

function isProviderInCooldown(providerId: string): boolean {
  const until = providerCooldownUntil.get(providerId);
  if (!until) return false;
  if (Date.now() >= until) {
    providerCooldownUntil.delete(providerId);
    return false;
  }
  return true;
}

function markProviderCooldown(providerId: string, durationMs: number): void {
  providerCooldownUntil.set(providerId, Date.now() + durationMs);
}

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function buildOpenAiMessages(params: {
  messages: ChatMessage[];
  systemPrompt: string;
  draftInstruction?: string;
}): OpenAiChatMessage[] {
  const result: OpenAiChatMessage[] = [
    { role: 'system', content: params.systemPrompt },
  ];

  const recent = params.messages.slice(-24);
  for (const msg of recent) {
    if (!msg.text.trim()) continue;
    const role: 'user' | 'assistant' =
      msg.sender === 'user' ? 'user' : 'assistant';
    const last = result[result.length - 1];
    if (last && last.role === role) {
      last.content += `\n\n${msg.text}`;
    } else {
      result.push({ role, content: msg.text });
    }
  }

  if (result.length === 1) {
    result.push({ role: 'user', content: 'Hello!' });
  } else if (
    params.draftInstruction &&
    result[result.length - 1].role === 'assistant'
  ) {
    result.push({ role: 'user', content: params.draftInstruction });
  }

  return result;
}

interface OpenAiChoiceResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  error?: {
    message?: string;
  };
}

async function callOpenAiCompatibleEndpoint(params: {
  url: string;
  apiKey?: string;
  model: string;
  messages: OpenAiChatMessage[];
  extraHeaders?: Record<string, string>;
  timeoutMs?: number;
}): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 25000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(params.extraHeaders ?? {}),
    };
    if (params.apiKey) {
      headers.Authorization = `Bearer ${params.apiKey}`;
    }

    const res = await fetch(params.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: params.model,
        messages: params.messages,
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let parsed: OpenAiChoiceResponse | null = null;
    try {
      parsed = JSON.parse(rawText) as OpenAiChoiceResponse;
    } catch {
      // Non-JSON response
    }

    if (!res.ok) {
      const msg =
        parsed?.error?.message || rawText.slice(0, 200) || `HTTP ${res.status}`;
      throw new Error(`${params.model} (${res.status}): ${msg}`);
    }

    const content = parsed?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error(`${params.model} returned an empty response.`);
    }
    return content;
  } finally {
    clearTimeout(timeout);
  }
}

async function runSingleProvider(
  providerId: Exclude<AiProviderId, 'auto'>,
  params: {
    messages: ChatMessage[];
    systemPrompt: string;
    thinkingMode: ThinkingMode;
    draftInstruction?: string;
    useGoogleSearch?: boolean;
  },
): Promise<{ text: string; providerUsed: string; sources: SearchSource[] }> {
  const openAiMsgs = buildOpenAiMessages(params);

  switch (providerId) {
    case 'gemini': {
      const res = await generateGeminiReply(params);
      return {
        text: res.text,
        providerUsed: 'Gemini',
        sources: res.sources,
      };
    }

    case 'pollinations-free': {
      const callPollinationsOpenAi = () =>
        callOpenAiCompatibleEndpoint({
          url: 'https://text.pollinations.ai/openai',
          model: 'openai-fast',
          messages: openAiMsgs,
          timeoutMs: 25000,
        });

      try {
        const text = await callPollinationsOpenAi();
        return { text, providerUsed: 'Pollinations Free (openai-fast)', sources: [] };
      } catch (firstErr) {
        const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        const retryMatch = errMsg.match(/retry after\s+(\d+)\s*s/i);
        const waitSec = retryMatch ? Number(retryMatch[1]) : 0;

        // If the free IP cooldown is short (<= 15s), wait briefly and retry once
        if (waitSec > 0 && waitSec <= 15) {
          await new Promise((resolve) => setTimeout(resolve, (waitSec + 1) * 1000));
          const retryText = await callPollinationsOpenAi();
          return { text: retryText, providerUsed: 'Pollinations Free (openai-fast)', sources: [] };
        }

        // Try legacy text.pollinations.ai POST endpoint as secondary fallback
        const res = await fetch('https://text.pollinations.ai/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: openAiMsgs,
            model: 'openai',
          }),
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) {
          throw firstErr;
        }
        const plain = (await res.text()).trim();
        if (!plain) {
          throw firstErr;
        }
        return { text: plain, providerUsed: 'Pollinations Free (openai)', sources: [] };
      }
    }

    case 'groq-qwen': {
      const apiKey = process.env.GROQ_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('GROQ_API_KEY is not configured in Settings > Secrets.');
      }
      try {
        const text = await callOpenAiCompatibleEndpoint({
          url: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey,
          model: 'qwen/qwen3.8-27b',
          messages: openAiMsgs,
        });
        return { text, providerUsed: 'Groq (qwen/qwen3.8-27b)', sources: [] };
      } catch {
        const text = await callOpenAiCompatibleEndpoint({
          url: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey,
          model: 'llama-3.1-8b-instant',
          messages: openAiMsgs,
        });
        return { text, providerUsed: 'Groq (llama-3.1-8b-instant)', sources: [] };
      }
    }

    case 'zai-glm': {
      const apiKey = process.env.ZAI_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('ZAI_API_KEY is not configured in Settings > Secrets.');
      }
      const text = await callOpenAiCompatibleEndpoint({
        url: 'https://api.z.ai/api/paas/v4/chat/completions',
        apiKey,
        model: 'glm-4.7-flash',
        messages: openAiMsgs,
      });
      return { text, providerUsed: 'Z.ai (glm-4.7-flash)', sources: [] };
    }

    case 'openrouter-free': {
      const apiKey = process.env.OPENROUTER_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('OPENROUTER_API_KEY is not configured in Settings > Secrets.');
      }
      const extraHeaders = {
        'HTTP-Referer': process.env.APP_URL || 'https://localhost:3000',
        'X-Title': 'Menxa Chat bot',
      };
      try {
        const text = await callOpenAiCompatibleEndpoint({
          url: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey,
          model: 'qwen/qwen3.8-27b:free',
          messages: openAiMsgs,
          extraHeaders,
        });
        return {
          text,
          providerUsed: 'OpenRouter (qwen3.8-27b:free)',
          sources: [],
        };
      } catch {
        const text = await callOpenAiCompatibleEndpoint({
          url: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey,
          model: 'openrouter/free',
          messages: openAiMsgs,
          extraHeaders,
        });
        return {
          text,
          providerUsed: 'OpenRouter (openrouter/free)',
          sources: [],
        };
      }
    }

    case 'deepseek': {
      const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
      if (!apiKey) {
        throw new Error('DEEPSEEK_API_KEY is not configured in Settings > Secrets.');
      }
      const text = await callOpenAiCompatibleEndpoint({
        url: 'https://api.deepseek.com/chat/completions',
        apiKey,
        model: 'deepseek-chat',
        messages: openAiMsgs,
      });
      return { text, providerUsed: 'DeepSeek (deepseek-chat)', sources: [] };
    }

    case 'pollinations-deepseek': {
      const apiKey = process.env.POLLINATIONS_API_KEY?.trim();
      if (!apiKey) {
        throw new Error(
          'POLLINATIONS_API_KEY is not configured in Settings > Secrets.',
        );
      }
      const text = await callOpenAiCompatibleEndpoint({
        url: 'https://gen.pollinations.ai/v1/chat/completions',
        apiKey,
        model: 'deepseek/deepseek-v4.1-flash',
        messages: openAiMsgs,
      });
      return {
        text,
        providerUsed: 'DeepSeek V4.1 Flash (Pollinations)',
        sources: [],
      };
    }

    case 'pollinations-qwen': {
      const apiKey = process.env.POLLINATIONS_API_KEY?.trim();
      if (!apiKey) {
        throw new Error(
          'POLLINATIONS_API_KEY is not configured in Settings > Secrets.',
        );
      }
      const text = await callOpenAiCompatibleEndpoint({
        url: 'https://gen.pollinations.ai/v1/chat/completions',
        apiKey,
        model: 'qwen/qwen3.8-flash',
        messages: openAiMsgs,
      });
      return {
        text,
        providerUsed: 'Qwen 3.8 Flash (Pollinations)',
        sources: [],
      };
    }

    case 'pollinations-glm': {
      const apiKey = process.env.POLLINATIONS_API_KEY?.trim();
      if (!apiKey) {
        throw new Error(
          'POLLINATIONS_API_KEY is not configured in Settings > Secrets.',
        );
      }
      const text = await callOpenAiCompatibleEndpoint({
        url: 'https://gen.pollinations.ai/v1/chat/completions',
        apiKey,
        model: 'z-ai/glm-5.3-flash',
        messages: openAiMsgs,
      });
      return {
        text,
        providerUsed: 'GLM 5.3 Flash (Pollinations)',
        sources: [],
      };
    }
  }
}

export async function generateChatReply(params: {
  provider: AiProviderId;
  messages: ChatMessage[];
  systemPrompt: string;
  thinkingMode: ThinkingMode;
  webSearchEnabled?: boolean;
  draftInstruction?: string;
}): Promise<{ text: string; providerUsed: string; sources: SearchSource[] }> {
  const lastUserMessage = [...params.messages]
    .reverse()
    .find((m) => m.sender === 'user')?.text;

  const runSearch =
    Boolean(params.webSearchEnabled) &&
    Boolean(lastUserMessage && shouldAutoSearch(lastUserMessage));

  let liveSearchSources: SearchSource[] = [];
  let augmentedSystemPrompt = params.systemPrompt;

  if (runSearch && lastUserMessage) {
    liveSearchSources = await searchWebLive(lastUserMessage, 5);
    if (liveSearchSources.length > 0) {
      const formattedContext = liveSearchSources
        .map(
          (src, idx) =>
            `${idx + 1}. ${src.title}\n   URL: ${src.url}${src.snippet ? `\n   Summary: ${src.snippet}` : ''}`,
        )
        .join('\n');
      augmentedSystemPrompt = `${params.systemPrompt}\n\n[Live Web Search Results]\n${formattedContext}\n\nWhen referencing facts or links from these results, embed clickable Markdown links using [Title](URL) and keep links strictly grounded in verified URLs.`;
    }
  }

  const enrichedParams = {
    messages: params.messages,
    systemPrompt: augmentedSystemPrompt,
    thinkingMode: params.thinkingMode,
    draftInstruction: params.draftInstruction,
    useGoogleSearch: runSearch,
  };

  if (params.provider !== 'auto') {
    const result = await runSingleProvider(params.provider, enrichedParams);
    const extracted = extractLinksFromText(result.text);
    const merged = mergeSources(result.sources, liveSearchSources, extracted);
    return {
      text: result.text,
      providerUsed: result.providerUsed,
      sources: merged,
    };
  }

  const avail = getProviderAvailability();
  const autoQueue: Array<Exclude<AiProviderId, 'auto'>> = [];

  if (avail.groq && !isProviderInCooldown('groq-qwen')) autoQueue.push('groq-qwen');
  if (avail.zai && !isProviderInCooldown('zai-glm')) autoQueue.push('zai-glm');
  if (avail.openrouter && !isProviderInCooldown('openrouter-free')) autoQueue.push('openrouter-free');
  if (avail.deepseek && !isProviderInCooldown('deepseek')) autoQueue.push('deepseek');
  if (avail.pollinationsKeyed && !isProviderInCooldown('pollinations-deepseek')) {
    autoQueue.push('pollinations-deepseek');
  }
  if (avail.gemini && !isProviderInCooldown('gemini')) autoQueue.push('gemini');
  autoQueue.push('pollinations-free');

  let lastError = 'No AI provider succeeded.';
  for (const candidate of autoQueue) {
    try {
      const result = await runSingleProvider(candidate, enrichedParams);
      const extracted = extractLinksFromText(result.text);
      const merged = mergeSources(result.sources, liveSearchSources, extracted);
      return {
        text: result.text,
        providerUsed: result.providerUsed,
        sources: merged,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      const lower = lastError.toLowerCase();
      if (
        candidate !== 'pollinations-free' &&
        (lower.includes('insufficient balance') ||
          lower.includes('(402)') ||
          lower.includes('(401)') ||
          lower.includes('(403)'))
      ) {
        markProviderCooldown(candidate, 10 * 60 * 1000);
      }
      console.warn(`[AI Auto-Router] Provider "${candidate}" failed: ${lastError}`);
    }
  }

  throw new Error(lastError);
}
