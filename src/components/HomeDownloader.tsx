import {
  AlertCircle,
  ArrowRight,
  ClipboardPaste,
  Loader2,
  X,
} from 'lucide-react';
import React, {useMemo, useRef, useState} from 'react';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {apiUrl} from '../lib/api';
import {formatBytes, inspectUrlInput, platformDisplayName} from '../lib/platforms';
import type {
  AnalysedMediaItem,
  DownloadJob,
  HistoryEntry,
  PlatformId,
  QualityOption,
  VeloraSettings,
} from '../types/velora';
import {MediaPreviewResults} from './MediaPreviewResults';

interface HomeDownloaderProps {
  settings: VeloraSettings;
  jobs: DownloadJob[];
  history: HistoryEntry[];
  onStartDownload: (item: AnalysedMediaItem, choice: QualityOption) => Promise<void>;
  onOpenDownloads: () => void;
  onOpenLibrary: () => void;
  onPlayJob: (job: DownloadJob) => void;
}

const PLATFORM_GUIDES: Record<
  Exclude<PlatformId, 'direct'>,
  {name: string; supports: string; examplePattern: string}
> = {
  facebook: {
    name: 'Facebook',
    supports: 'Public video posts, Facebook Reels, public photo posts, and fb.watch links in original resolution.',
    examplePattern: 'https://www.facebook.com/... or https://fb.watch/...',
  },
  instagram: {
    name: 'Instagram',
    supports: 'Public Instagram Reels, video posts, single photos, and multi-item carousels in original quality.',
    examplePattern: 'https://www.instagram.com/reel/... or /p/...',
  },
  pinterest: {
    name: 'Pinterest',
    supports: 'Original-resolution Pinterest image pins, video pins, and pin.it short links.',
    examplePattern: 'https://www.pinterest.com/pin/... or https://pin.it/...',
  },
};

export const HomeDownloader: React.FC<HomeDownloaderProps> = ({
  settings,
  jobs,
  history,
  onStartDownload,
  onOpenDownloads,
  onOpenLibrary,
  onPlayJob,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [analysing, setAnalysing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<AnalysedMediaItem[]>([]);
  const [activeGuide, setActiveGuide] = useState<Exclude<PlatformId, 'direct'> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isOnline = useOnlineStatus();

  const detected = useMemo(() => inspectUrlInput(urlInput), [urlInput]);

  const handleAnalyse = async (targetUrl?: string) => {
    const raw = (targetUrl ?? urlInput).trim();
    if (!raw) {
      setError('Paste a public Facebook, Instagram, Pinterest, or direct media link first.');
      inputRef.current?.focus();
      return;
    }

    if (!isOnline) {
      setError('An internet connection is required to analyse and download links. Saved files remain playable in your Library.');
      return;
    }

    const check = inspectUrlInput(raw);
    if (!check.valid) {
      setError(check.reason || 'Please enter a valid web link starting with https://.');
      return;
    }

    setError(null);
    setResults([]);
    setAnalysing(true);

    try {
      const res = await fetch(apiUrl('/api/analyse'), {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url: check.normalizedUrl}),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'The VELORA media extraction backend is not reachable on this host. If this site is hosted on static GitHub Pages, set your running VELORA server URL in Settings or run the Node server.'
        );
      }
      const payload = (await res.json().catch(() => ({}))) as {
        items?: AnalysedMediaItem[];
        error?: string;
      };
      if (!res.ok || !payload.items?.length) {
        throw new Error(payload.error || 'Could not retrieve media from this link.');
      }
      setResults(payload.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyse that link right now.');
    } finally {
      setAnalysing(false);
    }
  };

  const handlePaste = async () => {
    setError(null);
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setError('Your clipboard is empty. Copy a media link first, then tap Paste.');
        return;
      }
      setUrlInput(clip.trim());
      inputRef.current?.focus();
    } catch {
      setError('Clipboard access was blocked by your browser. Tap and hold the link field, then choose Paste.');
      inputRef.current?.focus();
    }
  };

  const handleClear = () => {
    setUrlInput('');
    setResults([]);
    setError(null);
    inputRef.current?.focus();
  };

  const recentItems = history.slice(0, 5);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 sm:pt-16 pb-28 md:pb-20">
      {/* Editorial Hero & Universal Link Analyser */}
      <section className="max-w-3xl">
        <h1 className="font-display text-[clamp(2.25rem,5vw,3.75rem)] font-extrabold tracking-[-0.035em] leading-[1.05] text-[#141519] dark:text-[#F3F4F6] [text-wrap:balance]">
          Your favourite media. One simple download.
        </h1>
        <p className="mt-4 text-base sm:text-lg text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
          Download videos and images from your favourite platforms. Original quality is preserved whenever the source makes it available.
        </p>
      </section>

      <section aria-label="Link analyser" className="mt-8 sm:mt-10">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleAnalyse();
          }}
          className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800 p-3 sm:p-4 shadow-sm"
        >
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1">
              <input
                ref={inputRef}
                id="velora-url-input"
                type="url"
                inputMode="url"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Paste a public Facebook, Instagram, Pinterest, or media link…"
                aria-label="Paste media link"
                className="w-full min-h-[52px] px-4 py-3 rounded-xl bg-[#F7F7F5] dark:bg-[#111216] border border-zinc-200 dark:border-zinc-700/80 text-base text-[#141519] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#5B46F6] dark:focus:border-[#7C6AFF] transition-colors"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handlePaste}
                className="min-h-[48px] px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#21242C] hover:bg-zinc-50 dark:hover:bg-zinc-800 text-sm font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4 shrink-0" />
                <span>Paste</span>
              </button>

              {urlInput && (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label="Clear link"
                  className="min-h-[48px] min-w-[48px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#21242C] hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}

              <button
                type="submit"
                disabled={analysing}
                className="flex-1 sm:flex-initial min-h-[48px] px-6 py-2.5 rounded-xl bg-[#5B46F6] hover:bg-[#4B37E0] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                {analysing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Analysing…</span>
                  </>
                ) : (
                  <>
                    <span>Analyse</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Quiet live platform detection row (unboxed metadata) */}
          <div className="mt-3 px-1 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center gap-2">
              {urlInput.trim() ? (
                detected.valid ? (
                  <span>
                    Detected platform: <strong className="font-semibold text-zinc-800 dark:text-zinc-200">{detected.label}</strong>
                  </span>
                ) : (
                  <span>{detected.reason || 'Waiting for a complete https:// link'}</span>
                )
              ) : (
                <span>Supports public Facebook, Instagram, Pinterest, and direct media links</span>
              )}
            </div>

            <div className="flex items-center gap-3">
              {(['facebook', 'instagram', 'pinterest'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setActiveGuide((curr) => (curr === p ? null : p))}
                  className={`min-h-[36px] px-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    activeGuide === p
                      ? 'text-[#5B46F6] dark:text-[#7C6AFF] underline underline-offset-4'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-[#141519] dark:hover:text-zinc-200'
                  }`}
                >
                  {PLATFORM_GUIDES[p].name}
                </button>
              ))}
            </div>
          </div>
        </form>

        {activeGuide && (
          <div className="mt-3 rounded-xl bg-white dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-800 px-4 py-3.5 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="font-semibold text-[#141519] dark:text-zinc-100">
                {PLATFORM_GUIDES[activeGuide].name} support
              </p>
              <p className="text-zinc-600 dark:text-zinc-400 text-xs sm:text-sm">
                {PLATFORM_GUIDES[activeGuide].supports}
              </p>
              <p className="font-mono text-xs text-zinc-400 dark:text-zinc-500">
                {PLATFORM_GUIDES[activeGuide].examplePattern}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveGuide(null);
                inputRef.current?.focus();
              }}
              className="self-start sm:self-center min-h-[40px] px-3 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 whitespace-nowrap cursor-pointer"
            >
              Close
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3.5 flex items-start gap-3 text-sm text-red-800 dark:text-red-200"
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <div className="space-y-1">
              <p className="font-semibold">Unable to analyse link</p>
              <p className="text-red-700 dark:text-red-300 leading-relaxed">{error}</p>
            </div>
          </div>
        )}
      </section>

      {/* Analysed Media Preview & Quality Selection */}
      {results.length > 0 && (
        <MediaPreviewResults
          items={results}
          settings={settings}
          jobs={jobs}
          onStartDownload={onStartDownload}
          onOpenDownloads={onOpenDownloads}
          onPlayJob={onPlayJob}
        />
      )}

      {/* Recent Downloads */}
      <section className="mt-14 pt-8 border-t border-zinc-200/80 dark:border-zinc-800/80">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-lg font-bold text-[#141519] dark:text-zinc-100">
            Recent downloads
          </h2>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onOpenDownloads}
              className="min-h-[40px] text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:text-[#141519] dark:hover:text-zinc-100 whitespace-nowrap cursor-pointer"
            >
              Download history
            </button>
            <button
              type="button"
              onClick={onOpenLibrary}
              className="min-h-[40px] text-sm font-medium text-[#5B46F6] dark:text-[#7C6AFF] hover:underline whitespace-nowrap cursor-pointer"
            >
              Open library
            </button>
          </div>
        </div>

        {recentItems.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">
            No downloads yet. Paste a public link above to inspect available resolutions and save media.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-zinc-200/80 dark:divide-zinc-800/80 rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800">
            {recentItems.map((entry) => (
              <div
                key={entry.id}
                className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#141519] dark:text-zinc-100 truncate">
                    {entry.title}
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                    {platformDisplayName(entry.platform)} · {entry.choiceLabel} · {entry.format.toUpperCase()}
                    {entry.size ? ` · ${formatBytes(entry.size)}` : ''}
                  </p>
                </div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap shrink-0">
                  {new Date(entry.downloadedAt).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Quiet Footer with Privacy, Permissions, and iPhone/iPad Safari Guidance */}
      <footer className="mt-14 pt-8 border-t border-zinc-200/80 dark:border-zinc-800/80 text-xs text-zinc-500 dark:text-zinc-400 space-y-2 leading-relaxed">
        <p>
          Download only media you own, created, or have explicit permission to save. VELORA respects platform access controls and never requests or stores your social media passwords or account cookies.
        </p>
        <p>
          On iPhone and iPad in Safari, tap Save file and confirm Download when prompted — saved media appears in the Files app under Downloads. History and saved library items stay private on your device.
        </p>
      </footer>
    </div>
  );
};
