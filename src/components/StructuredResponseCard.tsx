import { useMemo, useState, type ReactNode } from 'react';
import { Bot, Check, Copy, ExternalLink, Forward, Globe, Link2 } from 'lucide-react';
import type { ChatMessage, ChatThread, SearchSource } from '../types';

interface StructuredResponseCardProps {
  message: ChatMessage;
  isTelegramThread: boolean;
  telegramThreads: ChatThread[];
  onForwardToTelegram: (targetChatId: string, message: ChatMessage) => Promise<void>;
}

type ParsedBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'kv'; pairs: Array<{ key: string; value: string }> }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'code'; language: string; code: string }
  | { type: 'callout'; label: string; text: string };

function formatMessageTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

function extractEmbeddedLinks(text: string, existingSources?: SearchSource[]): SearchSource[] {
  const byUrl = new Map<string, SearchSource>();

  for (const src of existingSources ?? []) {
    if (src.url && src.url.startsWith('http')) {
      byUrl.set(src.url.trim(), {
        title: src.title || getDomain(src.url),
        url: src.url.trim(),
        domain: src.domain || getDomain(src.url),
        snippet: src.snippet,
      });
    }
  }

  const mdLinkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdLinkRegex.exec(text)) !== null) {
    const label = match[1].trim();
    const url = match[2].replace(/[.,;:!?]+$/, '');
    if (!byUrl.has(url)) {
      byUrl.set(url, {
        title: label || getDomain(url),
        url,
        domain: getDomain(url),
      });
    }
  }

  const bareUrlRegex = /https?:\/\/[^\s<>()[\]"']+/g;
  while ((match = bareUrlRegex.exec(text)) !== null) {
    const url = match[0].replace(/[.,;:!?]+$/, '');
    if (!byUrl.has(url)) {
      byUrl.set(url, {
        title: getDomain(url),
        url,
        domain: getDomain(url),
      });
    }
  }

  return Array.from(byUrl.values());
}

function renderInline(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const pattern =
    /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()[\]"']+|\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];

    if (raw.startsWith('[') && raw.includes('](') && raw.endsWith(')')) {
      const mdParts = raw.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (mdParts) {
        const label = mdParts[1].trim();
        const url = mdParts[2].replace(/[.,;:!?]+$/, '');
        tokens.push(
          <a
            key={`lnk-${keyCounter++}`}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900 hover:decoration-sky-600"
          >
            <span>{label}</span>
            <ExternalLink className="inline h-3 w-3 shrink-0" />
          </a>,
        );
      } else {
        tokens.push(raw);
      }
    } else if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const cleanUrl = raw.replace(/[.,;:!?]+$/, '');
      const trailing = raw.slice(cleanUrl.length);
      tokens.push(
        <a
          key={`url-${keyCounter++}`}
          href={cleanUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 break-all hover:text-sky-900 hover:decoration-sky-600"
        >
          <span>{cleanUrl}</span>
          <ExternalLink className="inline h-3 w-3 shrink-0" />
        </a>,
      );
      if (trailing) {
        tokens.push(trailing);
      }
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={`b-${keyCounter++}`} className="font-semibold text-slate-900">
          {raw.slice(2, -2)}
        </strong>,
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={`c-${keyCounter++}`}
          className="font-mono-tabular rounded bg-slate-100 px-1.5 py-0.5 text-[13px] text-slate-800"
        >
          {raw.slice(1, -1)}
        </code>,
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?[\s:-]+\|[\s|:-]*$/.test(trimmed);
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function parseKvLine(line: string): { key: string; value: string } | null {
  const trimmed = line.trim().replace(/^[-*]\s+/, '');
  const boldMatch = trimmed.match(/^\*\*([^*]{2,40}):\*\*\s+(.+)$/);
  if (boldMatch) {
    return { key: boldMatch[1].trim(), value: boldMatch[2].trim() };
  }
  const plainMatch = trimmed.match(/^([A-Z][A-Za-z0-9\s/&-]{1,32}):\s+(.+)$/);
  if (plainMatch && !plainMatch[2].startsWith('//')) {
    return { key: plainMatch[1].trim(), value: plainMatch[2].trim() };
  }
  return null;
}

function parseStructuredBlocks(rawText: string): ParsedBlock[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const blocks: ParsedBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || 'text';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i++;
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].replace(/\*\*/g, '').trim(),
      });
      i++;
      continue;
    }

    const boldHeadingMatch = trimmed.match(/^\*\*([^*]{3,80})\*\*$/);
    if (boldHeadingMatch) {
      blocks.push({
        type: 'heading',
        level: 3,
        text: boldHeadingMatch[1].trim(),
      });
      i++;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = parseTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({
        type: 'callout',
        label: 'Note',
        text: quoteLines.join(' '),
      });
      continue;
    }

    const calloutMatch = trimmed.match(
      /^(Note|Important|Warning|Safety|Tip|Summary):\s*(.+)$/i,
    );
    if (calloutMatch) {
      blocks.push({
        type: 'callout',
        label: calloutMatch[1],
        text: calloutMatch[2].trim(),
      });
      i++;
      continue;
    }

    const firstKv = parseKvLine(trimmed);
    if (firstKv) {
      const pairs: Array<{ key: string; value: string }> = [firstKv];
      let lookAhead = i + 1;
      while (lookAhead < lines.length) {
        const nextTrimmed = lines[lookAhead].trim();
        if (!nextTrimmed) break;
        const nextKv = parseKvLine(nextTrimmed);
        if (!nextKv) break;
        pairs.push(nextKv);
        lookAhead++;
      }
      if (pairs.length >= 2) {
        blocks.push({ type: 'kv', pairs });
        i = lookAhead;
        continue;
      }
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith('#') ||
        next.startsWith('```') ||
        next.startsWith('>') ||
        /^[-*•]\s+/.test(next) ||
        /^\d+[.)]\s+/.test(next) ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

export function StructuredResponseCard({
  message,
  isTelegramThread,
  telegramThreads,
  onForwardToTelegram,
}: StructuredResponseCardProps) {
  const [copied, setCopied] = useState(false);
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);
  const [copiedLinkUrl, setCopiedLinkUrl] = useState<string | null>(null);
  const [forwardOpen, setForwardOpen] = useState(false);

  const blocks = useMemo(() => parseStructuredBlocks(message.text), [message.text]);
  const embeddedLinks = useMemo(
    () => extractEmbeddedLinks(message.text, message.sources),
    [message.text, message.sources],
  );

  async function handleCopyMessage() {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleCopyCode(idx: number, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeIdx(idx);
      setTimeout(() => setCopiedCodeIdx(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleCopyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkUrl(url);
      setTimeout(() => setCopiedLinkUrl(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <article className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white">
      {/* Card Header */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500">
          <Bot className="h-3.5 w-3.5 shrink-0 text-sky-600" />
          <span className="truncate font-semibold text-slate-900">
            {message.senderName}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums whitespace-nowrap">
            {formatMessageTime(message.timestamp)}
          </span>
          {message.deliveredToTelegram && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-emerald-700 whitespace-nowrap">
                Sent to Telegram
              </span>
            </>
          )}
          {embeddedLinks.length > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-sky-700 whitespace-nowrap tabular-nums">
                <Globe className="h-3 w-3" />
                {embeddedLinks.length} {embeddedLinks.length === 1 ? 'link' : 'links'}
              </span>
            </>
          )}
        </div>

        <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap shrink-0">
          {isTelegramThread ? 'Telegram Reply' : 'Assistant'}
        </span>
      </div>

      {/* Structured Card Body */}
      <div className="space-y-3.5 px-4 py-3.5 text-[15px] leading-relaxed text-slate-800">
        {blocks.map((block, idx) => {
          if (block.type === 'heading') {
            return (
              <div
                key={`h-${idx}`}
                className={idx > 0 ? 'border-t border-slate-100 pt-3' : ''}
              >
                <h3
                  className={`font-display font-semibold tracking-tight text-slate-900 ${
                    block.level <= 2 ? 'text-[16px]' : 'text-[15px]'
                  }`}
                >
                  {block.text}
                </h3>
              </div>
            );
          }

          if (block.type === 'paragraph') {
            return (
              <p key={`p-${idx}`} className="text-slate-800">
                {renderInline(block.text)}
              </p>
            );
          }

          if (block.type === 'kv') {
            return (
              <div
                key={`kv-${idx}`}
                className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2"
              >
                {block.pairs.map((pair, pIdx) => (
                  <div key={`pair-${pIdx}`} className="min-w-0">
                    <div className="text-[11px] font-medium text-slate-500">
                      {pair.key}
                    </div>
                    <div className="mt-0.5 text-sm font-medium text-slate-900 tabular-nums">
                      {renderInline(pair.value)}
                    </div>
                  </div>
                ))}
              </div>
            );
          }

          if (block.type === 'list') {
            if (block.ordered) {
              return (
                <ol key={`ol-${idx}`} className="space-y-1.5 pl-1">
                  {block.items.map((item, itemIdx) => (
                    <li key={`oli-${itemIdx}`} className="flex items-start gap-2.5">
                      <span className="font-mono-tabular mt-0.5 shrink-0 text-xs font-semibold text-sky-700">
                        {String(itemIdx + 1).padStart(2, '0')}.
                      </span>
                      <span className="min-w-0 flex-1 text-slate-800">
                        {renderInline(item)}
                      </span>
                    </li>
                  ))}
                </ol>
              );
            }

            return (
              <ul key={`ul-${idx}`} className="space-y-1.5 pl-1">
                {block.items.map((item, itemIdx) => (
                  <li key={`uli-${itemIdx}`} className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-xs bg-slate-400"
                    />
                    <span className="min-w-0 flex-1 text-slate-800">
                      {renderInline(item)}
                    </span>
                  </li>
                ))}
              </ul>
            );
          }

          if (block.type === 'table') {
            return (
              <div
                key={`tbl-${idx}`}
                className="overflow-x-auto rounded-lg border border-slate-200"
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      {block.headers.map((header, hIdx) => (
                        <th
                          key={`th-${hIdx}`}
                          className="px-3 py-2 font-semibold whitespace-nowrap"
                        >
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {block.rows.map((row, rIdx) => (
                      <tr key={`tr-${rIdx}`} className="hover:bg-slate-50/70">
                        {block.headers.map((_, cIdx) => {
                          const cell = row[cIdx] ?? '';
                          const isNumeric = /^[\d.,$%+\-/\s]+$/.test(cell) && /\d/.test(cell);
                          return (
                            <td
                              key={`td-${cIdx}`}
                              className={`px-3 py-2 text-slate-800 ${
                                isNumeric ? 'tabular-nums' : ''
                              }`}
                            >
                              {renderInline(cell)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }

          if (block.type === 'callout') {
            return (
              <div
                key={`cal-${idx}`}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700"
              >
                <span className="font-semibold text-slate-900">{block.label}: </span>
                <span>{renderInline(block.text)}</span>
              </div>
            );
          }

          if (block.type === 'code') {
            return (
              <div
                key={`code-${idx}`}
                className="overflow-hidden rounded-lg border border-slate-200 bg-slate-900 text-slate-100"
              >
                <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[11px] text-slate-400">
                  <span className="font-mono-tabular">{block.language}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode(idx, block.code)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                  >
                    {copiedCodeIdx === idx ? (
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
                <pre className="font-mono-tabular overflow-x-auto p-3 text-xs leading-relaxed">
                  <code>{block.code}</code>
                </pre>
              </div>
            );
          }

          return null;
        })}
      </div>

      {/* Embedded Link Addresses Section (shown only when response contains URLs or web search sources) */}
      {embeddedLinks.length > 0 && (
        <div className="border-t border-slate-100 bg-slate-50/50 px-4 py-3">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5 text-sky-600" />
              Embedded Link Addresses
            </span>
            <span className="tabular-nums text-[11px] text-slate-400">
              {embeddedLinks.length}
            </span>
          </div>

          <div
            className={`grid gap-2 ${
              embeddedLinks.length > 1 ? 'sm:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {embeddedLinks.map((item) => (
              <div
                key={item.url}
                className="flex flex-col justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5"
              >
                <div className="min-w-0">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block truncate text-xs font-semibold text-slate-900 hover:text-sky-700 hover:underline"
                    title={item.title}
                  >
                    {item.title}
                  </a>
                  <div
                    className="font-mono-tabular mt-0.5 truncate text-[11px] text-slate-500"
                    title={item.url}
                  >
                    {item.domain} · {item.url}
                  </div>
                  {item.snippet && (
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-600">
                      {item.snippet}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5 text-[11px]">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-sky-700 hover:text-sky-900 hover:underline whitespace-nowrap shrink-0"
                  >
                    Open in browser
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyLink(item.url)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 whitespace-nowrap shrink-0"
                  >
                    {copiedLinkUrl === item.url ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy URL
                      </>
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Card Action Footer */}
      <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyMessage()}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy response
              </>
            )}
          </button>

          {!isTelegramThread && telegramThreads.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setForwardOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
              >
                <Forward className="h-3.5 w-3.5" />
                Send to Telegram
              </button>

              {forwardOpen && (
                <div className="absolute bottom-full left-0 z-20 mb-1.5 w-56 rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
                  <div className="px-2 py-1 text-[11px] font-medium text-slate-500">
                    Send card to Telegram chat
                  </div>
                  {telegramThreads.map((tg) => (
                    <button
                      key={tg.id}
                      type="button"
                      onClick={() => {
                        setForwardOpen(false);
                        void onForwardToTelegram(tg.id, message);
                      }}
                      className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100"
                    >
                      <span className="truncate">{tg.title}</span>
                      {tg.username && (
                        <span className="ml-2 truncate text-[11px] text-slate-400">
                          @{tg.username}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
