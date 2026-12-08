import {
  AlertCircle,
  Check,
  CheckSquare,
  Download,
  FileAudio,
  Film,
  Image as ImageIcon,
  Loader2,
  Square,
} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {apiUrl} from '../lib/api';
import {formatBytes, formatDuration, platformDisplayName} from '../lib/platforms';
import type {
  AnalysedMediaItem,
  DownloadJob,
  QualityOption,
  VeloraSettings,
} from '../types/velora';

interface MediaPreviewResultsProps {
  items: AnalysedMediaItem[];
  settings: VeloraSettings;
  jobs: DownloadJob[];
  onStartDownload: (item: AnalysedMediaItem, choice: QualityOption) => Promise<void>;
  onOpenDownloads: () => void;
  onPlayJob: (job: DownloadJob) => void;
}

function getDefaultChoiceId(item: AnalysedMediaItem, settings: VeloraSettings): string {
  if (item.kind === 'image') {
    return item.qualities[0]?.id || 'original';
  }
  if (item.kind === 'audio') {
    const pref = `audio:${settings.preferredAudioFormat}`;
    return item.qualities.find((q) => q.id === pref)?.id || item.qualities[0]?.id || 'audio:original';
  }
  if (settings.preferOriginalQuality || settings.defaultVideoQuality === 'original') {
    return item.qualities.find((q) => q.isOriginal)?.id || item.qualities[0]?.id || 'original';
  }
  const wanted = `h:${settings.defaultVideoQuality}`;
  return (
    item.qualities.find((q) => q.id === wanted)?.id ||
    item.qualities.find((q) => q.isOriginal)?.id ||
    item.qualities[0]?.id ||
    'original'
  );
}

const MediaThumbnail: React.FC<{item: AnalysedMediaItem; compact?: boolean}> = ({item, compact}) => {
  const [failed, setFailed] = useState(false);

  if (!item.thumbUrl || failed) {
    return (
      <div
        className={`w-full ${
          compact ? 'aspect-[4/3]' : 'aspect-video lg:h-full lg:min-h-[260px]'
        } rounded-xl bg-gradient-to-br from-zinc-100 to-zinc-200 dark:from-[#20232C] dark:to-[#181A20] flex flex-col items-center justify-center gap-2 p-6 text-zinc-500 dark:text-zinc-400`}
      >
        {item.kind === 'image' ? (
          <ImageIcon className="w-8 h-8" />
        ) : item.kind === 'audio' ? (
          <FileAudio className="w-8 h-8" />
        ) : (
          <Film className="w-8 h-8" />
        )}
        <span className="text-xs font-medium text-center line-clamp-2 max-w-[220px]">{item.title}</span>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full overflow-hidden rounded-xl bg-zinc-100 dark:bg-[#141519] ${
        compact ? 'aspect-[4/3]' : 'max-h-[420px] flex items-center justify-center'
      }`}
    >
      <img
        src={apiUrl(item.thumbUrl)}
        alt={item.title}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={compact ? 'w-full h-full object-cover' : 'w-full max-h-[420px] object-contain'}
      />
    </div>
  );
};

export const MediaPreviewResults: React.FC<MediaPreviewResultsProps> = ({
  items,
  settings,
  jobs,
  onStartDownload,
  onOpenDownloads,
  onPlayJob,
}) => {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [startingIds, setStartingIds] = useState<Set<string>>(new Set());
  const [batchStarting, setBatchStarting] = useState(false);

  useEffect(() => {
    const initialChoices: Record<string, string> = {};
    const initialSelected = new Set<string>();
    items.forEach((item) => {
      initialChoices[item.id] = getDefaultChoiceId(item, settings);
      initialSelected.add(item.id);
    });
    setChoices(initialChoices);
    setSelectedIds(initialSelected);
  }, [items, settings]);

  const latestJobByItem = useMemo(() => {
    const map = new Map<string, DownloadJob>();
    for (const job of jobs) {
      if (!map.has(job.itemId)) {
        map.set(job.itemId, job);
      }
    }
    return map;
  }, [jobs]);

  const isMulti = items.length > 1;
  const allSelected = selectedIds.size === items.length && items.length > 0;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  };

  const triggerSingle = async (item: AnalysedMediaItem) => {
    const selectedId = choices[item.id] || getDefaultChoiceId(item, settings);
    const quality = item.qualities.find((q) => q.id === selectedId) || item.qualities[0];
    setStartingIds((prev) => new Set(prev).add(item.id));
    try {
      await onStartDownload(item, quality);
    } finally {
      setStartingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const triggerSelected = async () => {
    const targets = items.filter((item) => selectedIds.has(item.id));
    if (!targets.length) return;
    setBatchStarting(true);
    try {
      for (const item of targets) {
        const selectedId = choices[item.id] || getDefaultChoiceId(item, settings);
        const quality = item.qualities.find((q) => q.id === selectedId) || item.qualities[0];
        await onStartDownload(item, quality);
      }
    } finally {
      setBatchStarting(false);
    }
  };

  const renderItemCard = (item: AnalysedMediaItem, compact: boolean) => {
    const selectedChoiceId = choices[item.id] || getDefaultChoiceId(item, settings);
    const activeQuality = item.qualities.find((q) => q.id === selectedChoiceId) || item.qualities[0];
    const activeJob = latestJobByItem.get(item.id);
    const isStarting = startingIds.has(item.id);
    const isChecked = selectedIds.has(item.id);

    const videoOptions = item.qualities.filter((q) => q.kind === 'video');
    const imageOptions = item.qualities.filter((q) => q.kind === 'image');
    const audioOptions = item.qualities.filter((q) => q.kind === 'audio');

    const metaParts: string[] = [
      platformDisplayName(item.platform),
      item.kind === 'image' ? 'Image' : item.kind === 'audio' ? 'Audio' : 'Video',
    ];
    if (item.duration) metaParts.push(formatDuration(item.duration));
    if (activeQuality?.width && activeQuality?.height) {
      metaParts.push(`${activeQuality.width}×${activeQuality.height}`);
    } else if (item.width && item.height) {
      metaParts.push(`${item.width}×${item.height}`);
    } else if (activeQuality?.height) {
      metaParts.push(`${activeQuality.height}p`);
    }
    if (activeQuality?.fps) metaParts.push(`${activeQuality.fps} fps`);
    if (activeQuality?.format) metaParts.push(activeQuality.format.toUpperCase());
    const sizeValue = activeQuality?.filesize ?? item.filesize;
    if (sizeValue) metaParts.push(formatBytes(sizeValue));

    const jobBusy =
      activeJob &&
      (activeJob.status === 'queued' ||
        activeJob.status === 'downloading' ||
        activeJob.status === 'merging' ||
        activeJob.status === 'converting');

    const progressPct =
      activeJob && activeJob.totalBytes && activeJob.totalBytes > 0
        ? Math.min(100, Math.round((activeJob.downloadedBytes / activeJob.totalBytes) * 100))
        : null;

    return (
      <article
        key={item.id}
        className={`rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800/90 p-4 sm:p-6 transition-colors ${
          compact ? 'flex flex-col justify-between gap-4' : 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch'
        }`}
      >
        <div className={compact ? 'relative' : 'lg:col-span-6 relative'}>
          {isMulti && (
            <button
              type="button"
              onClick={() => toggleSelect(item.id)}
              aria-label={isChecked ? `Deselect ${item.title}` : `Select ${item.title}`}
              className="absolute top-3 left-3 z-10 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/90 dark:bg-[#111216]/90 backdrop-blur-sm border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm cursor-pointer"
            >
              {isChecked ? (
                <CheckSquare className="w-5 h-5 text-[#5B46F6] dark:text-[#7C6AFF]" />
              ) : (
                <Square className="w-5 h-5" />
              )}
            </button>
          )}
          <MediaThumbnail item={item} compact={compact} />
        </div>

        <div className={compact ? 'flex flex-col gap-4' : 'lg:col-span-6 flex flex-col justify-between gap-5'}>
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
              {metaParts.map((part, idx) => (
                <React.Fragment key={`${part}-${idx}`}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span>{part}</span>
                </React.Fragment>
              ))}
            </div>

            <h3 className="font-display text-lg sm:text-xl font-bold text-[#141519] dark:text-[#F3F4F6] leading-snug line-clamp-2">
              {item.title}
            </h3>

            {item.author && (
              <p className="text-sm text-zinc-600 dark:text-zinc-400">By {item.author}</p>
            )}

            {item.note && (
              <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {item.note}
              </p>
            )}
          </div>

          <div className="space-y-3 pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
            <div className="space-y-1.5">
              <label
                htmlFor={`quality-${item.id}`}
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Quality &amp; format
              </label>
              <select
                id={`quality-${item.id}`}
                value={selectedChoiceId}
                onChange={(e) => setChoices((prev) => ({...prev, [item.id]: e.target.value}))}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-[#F7F7F5] dark:bg-[#111216] text-sm font-medium text-[#141519] dark:text-zinc-100 focus:outline-none focus:border-[#5B46F6] dark:focus:border-[#7C6AFF] tabular-nums cursor-pointer"
              >
                {videoOptions.length > 0 && (
                  <optgroup label="Video (Original & available resolutions)">
                    {videoOptions.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.label}
                        {q.filesize ? ` — ${formatBytes(q.filesize)}` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
                {imageOptions.length > 0 && (
                  <optgroup label="Image">
                    {imageOptions.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.label}
                        {q.format ? ` (${q.format.toUpperCase()})` : ''}
                        {q.filesize ? ` — ${formatBytes(q.filesize)}` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
                {audioOptions.length > 0 && (
                  <optgroup label="Audio">
                    {audioOptions.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.label}
                        {q.filesize ? ` — ${formatBytes(q.filesize)}` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={isStarting || Boolean(jobBusy)}
                onClick={() => triggerSingle(item)}
                className="flex-1 min-w-[160px] min-h-[44px] px-5 py-2.5 rounded-xl bg-[#5B46F6] hover:bg-[#4B37E0] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                {isStarting || jobBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {activeJob?.status === 'merging'
                        ? 'Merging streams…'
                        : activeJob?.status === 'converting'
                          ? 'Converting audio…'
                          : progressPct !== null
                            ? `Downloading ${progressPct}%`
                            : 'Preparing…'}
                    </span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>
                      {activeQuality?.isOriginal
                        ? item.kind === 'image'
                          ? 'Download original'
                          : 'Download original quality'
                        : 'Download'}
                    </span>
                  </>
                )}
              </button>

              {activeJob?.status === 'ready' && (
                <>
                  <a
                    href={apiUrl(`/api/files/${activeJob.id}`)}
                    download={activeJob.filename}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#141519] dark:bg-[#F3F4F6] text-white dark:text-[#111216] hover:bg-zinc-800 dark:hover:bg-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <Check className="w-4 h-4" />
                    <span>Save file</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => onPlayJob(activeJob)}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-[#21242C] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Preview
                  </button>
                </>
              )}
            </div>

            {activeJob && (
              <div className="space-y-1.5 pt-1">
                {jobBusy && (
                  <div className="w-full h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-[#5B46F6] dark:bg-[#7C6AFF] transition-[width] duration-300"
                      style={{width: `${progressPct ?? 12}%`}}
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {activeJob.status === 'failed' ? (
                    <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{activeJob.error || 'Download failed.'}</span>
                    </span>
                  ) : activeJob.status === 'ready' ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                      Ready · {formatBytes(activeJob.totalBytes || activeJob.downloadedBytes)}
                    </span>
                  ) : (
                    <span>
                      {activeJob.totalBytes
                        ? `${formatBytes(activeJob.downloadedBytes)} of ${formatBytes(activeJob.totalBytes)}`
                        : activeJob.downloadedBytes > 0
                          ? `${formatBytes(activeJob.downloadedBytes)} downloaded`
                          : 'Connecting to source…'}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={onOpenDownloads}
                    className="font-medium text-[#5B46F6] dark:text-[#7C6AFF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open queue
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <section aria-label="Media preview and download options" className="mt-8 space-y-4">
      {isMulti && (
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#141519] dark:text-zinc-100 tabular-nums">
              {items.length} media items found
            </h2>
            <span aria-hidden="true" className="text-zinc-400">
              ·
            </span>
            <button
              type="button"
              onClick={toggleAll}
              className="min-h-[40px] px-2 text-sm font-medium text-[#5B46F6] dark:text-[#7C6AFF] hover:underline whitespace-nowrap cursor-pointer"
            >
              {allSelected ? 'Deselect all' : 'Select all'}
            </button>
          </div>

          <button
            type="button"
            disabled={selectedIds.size === 0 || batchStarting}
            onClick={triggerSelected}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-[#5B46F6] hover:bg-[#4B37E0] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer tabular-nums"
          >
            {batchStarting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>Download selected ({selectedIds.size})</span>
          </button>
        </div>
      )}

      {isMulti ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {items.map((item) => renderItemCard(item, true))}
        </div>
      ) : (
        renderItemCard(items[0], false)
      )}
    </section>
  );
};
