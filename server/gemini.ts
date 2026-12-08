import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { extractDomain } from './search.ts';
import type { ChatMessage, SearchSource, ThinkingMode } from './types.ts';

function createAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'GEMINI_API_KEY is missing. Please configure it in the Settings > Secrets panel.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface ContentTurn {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

const modelCooldownUntil = new Map<string, number>();

function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

function markModelQuotaCooldown(model: string, durationMs = 90 * 1000): void {
  modelCooldownUntil.set(model, Date.now() + durationMs);
}

function buildConversationContents(messages: ChatMessage[]): ContentTurn[] {
  const recent = messages.slice(-24);
  const turns: ContentTurn[] = [];

  for (const msg of recent) {
    if (!msg.text.trim()) continue;
    const role: 'user' | 'model' = msg.sender === 'user' ? 'user' : 'model';
    const last = turns[turns.length - 1];
    if (last && last.role === role) {
      last.parts[0].text += `\n\n${msg.text}`;
    } else {
      turns.push({
        role,
        parts: [{ text: msg.text }],
      });
    }
  }

  while (turns.length > 0 && turns[0].role !== 'user') {
    turns.shift();
  }

  return turns;
}

function isQuotaError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota');
}

function isTransientError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset')
  );
}

function isAuthError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  );
}

async function callModelWithTimeout(params: {
  ai: GoogleGenAI;
  model: string;
  contents: ContentTurn[];
  systemPrompt: string;
  thinkingLevel?: ThinkingLevel;
  useGoogleSearch?: boolean;
  timeoutMs: number;
}): Promise<{ text: string; sources: SearchSource[] }> {
  const requestPromise = params.ai.models.generateContent({
    model: params.model,
    contents: params.contents,
    config: {
      systemInstruction: params.systemPrompt,
      ...(params.thinkingLevel
        ? { thinkingConfig: { thinkingLevel: params.thinkingLevel } }
        : {}),
      ...(params.useGoogleSearch ? { tools: [{ googleSearch: {} }] } : {}),
    },
  });

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Model ${params.model} request timed out after ${params.timeoutMs}ms`));
    }, params.timeoutMs);
    requestPromise.finally(() => clearTimeout(timer)).catch(() => {});
  });

  const response = await Promise.race([requestPromise, timeoutPromise]);
  const text = response.text?.trim();
  if (!text) {
    throw new Error(`Model ${params.model} returned an empty response.`);
  }

  const groundingChunks =
    response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources: SearchSource[] = [];
  for (const chunk of groundingChunks) {
    if (chunk.web?.uri) {
      sources.push({
        title: chunk.web.title || extractDomain(chunk.web.uri),
        url: chunk.web.uri,
        domain: extractDomain(chunk.web.uri),
      });
    }
  }

  return { text, sources };
}

export async function generateBotReply(params: {
  messages: ChatMessage[];
  systemPrompt: string;
  thinkingMode: ThinkingMode;
  draftInstruction?: string;
  useGoogleSearch?: boolean;
}): Promise<{ text: string; sources: SearchSource[] }> {
  const ai = createAiClient();
  const contents = buildConversationContents(params.messages);

  if (contents.length === 0) {
    contents.push({
      role: 'user',
      parts: [{ text: 'Hello!' }],
    });
  }

  if (params.draftInstruction) {
    const last = contents[contents.length - 1];
    if (last.role === 'model') {
      contents.push({
        role: 'user',
        parts: [{ text: params.draftInstruction }],
      });
    }
  }

  const orderedCandidates: Array<{
    model: string;
    thinkingLevel?: ThinkingLevel;
    timeoutMs: number;
  }> =
    params.thinkingMode === 'medium'
      ? [
          {
            model: 'gemini-4-hydrogen',
            thinkingLevel: ThinkingLevel.MEDIUM,
            timeoutMs: 35000,
          },
          {
            model: 'gemini-3.1-flash-lite',
            timeoutMs: 30000,
          },
        ]
      : [
          {
            model: 'gemini-3.1-flash-lite',
            timeoutMs: 25000,
          },
          {
            model: 'gemini-4-hydrogen',
            thinkingLevel: ThinkingLevel.LOW,
            timeoutMs: 35000,
          },
        ];

  const activeAttempts = orderedCandidates.filter((c) => !isModelInCooldown(c.model));
  const candidatesToRun =
    activeAttempts.length > 0 ? activeAttempts : orderedCandidates.slice(0, 1);

  let lastErrorMessage = 'Gemini request did not complete.';

  for (let i = 0; i < candidatesToRun.length; i++) {
    const attempt = candidatesToRun[i];

    try {
      return await callModelWithTimeout({
        ai,
        model: attempt.model,
        contents,
        systemPrompt: params.systemPrompt,
        thinkingLevel: attempt.thinkingLevel,
        useGoogleSearch: params.useGoogleSearch,
        timeoutMs: attempt.timeoutMs,
      });
    } catch (err) {
      lastErrorMessage = err instanceof Error ? err.message : String(err);

      // If Search Grounding tool caused an error, immediately retry without the tool
      if (params.useGoogleSearch && !isAuthError(lastErrorMessage) && !isQuotaError(lastErrorMessage)) {
        try {
          return await callModelWithTimeout({
            ai,
            model: attempt.model,
            contents,
            systemPrompt: params.systemPrompt,
            thinkingLevel: attempt.thinkingLevel,
            useGoogleSearch: false,
            timeoutMs: attempt.timeoutMs,
          });
        } catch (fallbackErr) {
          lastErrorMessage = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
        }
      }

      if (isAuthError(lastErrorMessage)) {
        throw new Error(
          'Gemini API access failed. Please verify your GEMINI_API_KEY in Settings > Secrets.',
        );
      }

      if (isQuotaError(lastErrorMessage)) {
        const isDailyLimit = lastErrorMessage.toLowerCase().includes('perday');
        markModelQuotaCooldown(attempt.model, isDailyLimit ? 15 * 60 * 1000 : 60 * 1000);
        continue;
      }

      if (!isTransientError(lastErrorMessage) && i >= 1) {
        break;
      }

      if (i < candidatesToRun.length - 1) {
        const backoffMs = 800;
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  if (isQuotaError(lastErrorMessage)) {
    throw new Error(
      'Gemini API free-tier quota limit reached. You can retry shortly or select a billing-enabled API key in Settings > Secrets.',
    );
  }

  if (isTransientError(lastErrorMessage)) {
    throw new Error(
      'Gemini is temporarily experiencing high demand. Please retry your message in a few seconds.',
    );
  }

  throw new Error(`Gemini error: ${lastErrorMessage}`);
}
