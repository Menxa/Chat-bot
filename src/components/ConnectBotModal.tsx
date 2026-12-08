import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, X } from 'lucide-react';
import type { PublicBotState } from '../types';

interface ConnectBotModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected: (bot: PublicBotState) => void;
}

export function ConnectBotModal({ isOpen, onClose, onConnected }: ConnectBotModalProps) {
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) {
      setError('Please paste your Telegram Bot Token.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch('/api/telegram/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: trimmed }),
      });
      const data = (await res.json()) as { bot?: PublicBotState; error?: string };
      if (!res.ok || !data.bot) {
        throw new Error(data.error || 'Could not connect Telegram bot.');
      }
      setToken('');
      onConnected(data.bot);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-bot-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="connect-bot-title"
              className="text-lg font-semibold text-slate-900"
            >
              Connect your Telegram bot
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Paste your bot token from @BotFather. No webhook or domain setup is required.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-sky-600"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="mt-5 space-y-2 border-y border-slate-200 py-4 text-sm text-slate-700">
          <li>
            <span className="font-mono-tabular mr-2 font-medium text-slate-500">01.</span>
            Open <span className="font-medium text-slate-900">@BotFather</span> in Telegram and send{' '}
            <code className="font-mono-tabular rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-800">
              /newbot
            </code>{' '}
            or{' '}
            <code className="font-mono-tabular rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-800">
              /mybots
            </code>
            .
          </li>
          <li>
            <span className="font-mono-tabular mr-2 font-medium text-slate-500">02.</span>
            Copy the HTTP API token provided by BotFather.
          </li>
          <li>
            <span className="font-mono-tabular mr-2 font-medium text-slate-500">03.</span>
            Paste it below to start two-way Telegram messaging and AI auto-replies.
          </li>
        </ol>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="telegram-token-input"
              className="block text-xs font-medium text-slate-700"
            >
              Telegram Bot Token
            </label>
            <div className="relative mt-1.5">
              <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="telegram-token-input"
                type={showToken ? 'text' : 'password'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz"
                autoComplete="off"
                spellCheck={false}
                className="font-mono-tabular w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-10 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-sky-600"
                aria-label={showToken ? 'Hide bot token' : 'Show bot token'}
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {submitting ? 'Connecting...' : 'Connect Bot'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
