import {
  AlertCircle,
  CheckCircle2,
  Download,
  FolderPlus,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import React, {useState} from 'react';
import {apiUrl} from '../lib/api';
import {formatBytes, formatEta, formatSpeed, platformDisplayName} from '../lib/platforms';
import type {DownloadJob, HistoryEntry} from '../types/velora';

interface DownloadManagerProps {
  jobs: DownloadJob[];
  history: HistoryEntry[];
  savedJobIds: Set<string>;
  savingJobIds: Set<string>;
  onPause: (id: string) => Promise<void>;
  onResume: (id: string) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onRetry: (id: string) => Promise<void>;
  onSaveToLibrary: (job: DownloadJob) => Promise<void>;
  onPlayJob: (job: DownloadJob) => void;
  onClearHistory: () => void;
}

function statusLabel(job: DownloadJob): string {
  switch (job.status) {
    case 'queued':
      return 'Queued';
    case 'downloading':
      return 'Downloading';
    case 'merging':
      return 'Merging streams (lossless)';
    case 'converting':
      return `Converting to ${job.format.toUpperCase()}`;
    case 'paused':
      return 'Paused';
    case 'ready':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
  }
}

export const DownloadManager: React.FC<DownloadManagerProps> = ({
  jobs,
  history,
  savedJobIds,
  savingJobIds,
  onPause,
  onResume,
  onCancel,
  onRetry,
  onSaveToLibrary,
  onPlayJob,
  onClearHistory,
}) => {
  const [section, setSection] = useState<'queue' | 'history'>('queue');

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 pb-28 md:pb-20">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-200 dark:border-zinc-800">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#141519] dark:text-[#F3F4F6]">
            Downloads
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Track live transfer progress, pause or resume supported streams, and access download history.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-zinc-200/70 dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-800 self-start">
          <button
            type="button"
            onClick={() => setSection('queue')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
              section === 'queue'
                ? 'bg-white dark:bg-[#23262F] text-[#141519] dark:text-white shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-[#141519] dark:hover:text-zinc-200'
            }`}
          >
            Active Queue ({jobs.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('history')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
              section === 'history'
                ? 'bg-white dark:bg-[#23262F] text-[#141519] dark:text-white shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-[#141519] dark:hover:text-zinc-200'
            }`}
          >
            History ({history.length})
          </button>
        </div>
      </div>

      {section === 'queue' ? (
        <section className="mt-6 space-y-4">
          {jobs.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-800 p-8 text-center">
              <p className="font-display text-base font-bold text-[#141519] dark:text-zinc-100">
                No active downloads
              </p>
              <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                Paste a link in the Downloader tab and choose a quality option to start a transfer.
              </p>
            </div>
          ) : (
            jobs.map((job) => {
              const pct =
                job.totalBytes && job.totalBytes > 0
                  ? Math.min(100, Math.round((job.downloadedBytes / job.totalBytes) * 100))
                  : null;
              const isActive =
                job.status === 'queued' ||
                job.status === 'downloading' ||
                job.status === 'merging' ||
                job.status === 'converting';
              const isSaved = savedJobIds.has(job.id);
              const isSaving = savingJobIds.has(job.id);

              return (
                <article
                  key={job.id}
                  className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800 p-4 sm:p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                        <span>{platformDisplayName(job.platform)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{job.choiceLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>{job.format.toUpperCase()}</span>
                        {job.resumable && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Range resume supported</span>
                          </>
                        )}
                      </div>
                      <h2 className="font-display text-base sm:text-lg font-bold text-[#141519] dark:text-zinc-100 truncate">
                        {job.title}
                      </h2>
                      <p className="font-mono text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {job.filename}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 text-xs font-semibold whitespace-nowrap shrink-0">
                      {job.status === 'ready' ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{statusLabel(job)}</span>
                        </span>
                      ) : job.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
                          <AlertCircle className="w-4 h-4" />
                          <span>{statusLabel(job)}</span>
                        </span>
                      ) : (
                        <span className="text-zinc-700 dark:text-zinc-200">{statusLabel(job)}</span>
                      )}
                    </div>
                  </div>

                  {/* Progress bar & telemetry */}
                  <div className="space-y-2">
                    <div className="w-full h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full transition-[width] duration-300 ${
                          job.status === 'failed'
                            ? 'bg-red-500'
                            : job.status === 'ready'
                              ? 'bg-emerald-600 dark:bg-emerald-500'
                              : job.status === 'paused'
                                ? 'bg-amber-500'
                                : 'bg-[#5B46F6] dark:bg-[#7C6AFF]'
                        }`}
                        style={{
                          width: `${job.status === 'ready' ? 100 : (pct ?? (isActive ? 15 : 0))}%`,
                        }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                      <span>
                        {job.totalBytes
                          ? `${formatBytes(job.downloadedBytes)} / ${formatBytes(job.totalBytes)}${pct !== null ? ` (${pct}%)` : ''}`
                          : job.downloadedBytes > 0
                            ? `${formatBytes(job.downloadedBytes)} received`
                            : 'Waiting for stream…'}
                      </span>

                      <div className="flex items-center gap-3">
                        {job.speedBps ? <span>{formatSpeed(job.speedBps)}</span> : null}
                        {job.etaSeconds && isActive ? <span>{formatEta(job.etaSeconds)}</span> : null}
                      </div>
                    </div>

                    {job.error && (
                      <p className="text-xs sm:text-sm text-red-600 dark:text-red-400">{job.error}</p>
                    )}
                  </div>

                  {/* Controls */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {(job.status === 'downloading' || job.status === 'queued') && (
                      <button
                        type="button"
                        onClick={() => onPause(job.id)}
                        className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-[#21242C] text-sm font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <Pause className="w-4 h-4" />
                        <span>Pause</span>
                      </button>
                    )}

                    {job.status === 'paused' && (
                      <button
                        type="button"
                        onClick={() => onResume(job.id)}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-[#5B46F6] hover:bg-[#4B37E0] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <Play className="w-4 h-4" />
                        <span>Resume</span>
                      </button>
                    )}

                    {(isActive || job.status === 'paused') && (
                      <button
                        type="button"
                        onClick={() => onCancel(job.id)}
                        className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-[#21242C] text-sm font-medium text-zinc-600 dark:text-zinc-300 inline-flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                        <span>Cancel</span>
                      </button>
                    )}

                    {(job.status === 'failed' || job.status === 'cancelled') && (
                      <button
                        type="button"
                        onClick={() => onRetry(job.id)}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-[#5B46F6] hover:bg-[#4B37E0] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Retry</span>
                      </button>
                    )}

                    {job.status === 'ready' && (
                      <>
                        <a
                          href={apiUrl(`/api/files/${job.id}`)}
                          download={job.filename}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#5B46F6] hover:bg-[#4B37E0] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                        >
                          <Download className="w-4 h-4" />
                          <span>Save file</span>
                        </a>

                        <button
                          type="button"
                          onClick={() => onPlayJob(job)}
                          className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-[#21242C] text-sm font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
                        >
                          <Play className="w-4 h-4" />
                          <span>{job.kind === 'image' ? 'View' : 'Play'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isSaved || isSaving}
                          onClick={() => onSaveToLibrary(job)}
                          className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-[#21242C] disabled:opacity-60 text-sm font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
                        >
                          <FolderPlus className="w-4 h-4" />
                          <span>
                            {isSaved ? 'Saved in Library' : isSaving ? 'Saving…' : 'Save to Library'}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </section>
      ) : (
        <section className="mt-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Download history is stored privately in this browser.
            </p>
            {history.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-[#21242C] text-sm font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Clear history</span>
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-800 p-8 text-center">
              <p className="font-display text-base font-bold text-[#141519] dark:text-zinc-100">
                History is empty
              </p>
              <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
                Completed and failed downloads will appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80 rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800">
              {history.map((entry) => (
                <div
                  key={entry.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-semibold text-[#141519] dark:text-zinc-100 truncate">
                      {entry.title}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                      {platformDisplayName(entry.platform)} · {entry.choiceLabel} · {entry.format.toUpperCase()}
                      {entry.size ? ` · ${formatBytes(entry.size)}` : ''}
                      {' · '}
                      {entry.status === 'ready' ? 'Completed' : 'Failed'}
                    </p>
                  </div>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap shrink-0">
                    {new Date(entry.downloadedAt).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
