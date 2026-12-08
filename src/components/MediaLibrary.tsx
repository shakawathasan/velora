import {
  Check,
  Download,
  FileAudio,
  Film,
  Heart,
  Image as ImageIcon,
  Info,
  Pencil,
  Play,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {formatBytes, formatDuration, platformDisplayName} from '../lib/platforms';
import {detectEnvironment, getLibraryBlob} from '../lib/storage';
import type {LibraryItem} from '../types/velora';

export type LibraryCategory = 'all' | 'video' | 'image' | 'audio' | 'recent' | 'favourites';
export type LibrarySort = 'date' | 'name' | 'size';

interface MediaLibraryProps {
  items: LibraryItem[];
  onPlayItem: (item: LibraryItem) => void;
  onToggleFavourite: (id: string) => Promise<void>;
  onRenameItem: (id: string, newTitle: string) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
}

export const MediaLibrary: React.FC<MediaLibraryProps> = ({
  items,
  onPlayItem,
  onToggleFavourite,
  onRenameItem,
  onDeleteItem,
}) => {
  const [category, setCategory] = useState<LibraryCategory>('all');
  const [sortBy, setSortBy] = useState<LibrarySort>('date');
  const [query, setQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [detailsItem, setDetailsItem] = useState<LibraryItem | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const env = useMemo(() => detectEnvironment(), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;

    let list = items.filter((item) => {
      if (category === 'video' && item.kind !== 'video') return false;
      if (category === 'image' && item.kind !== 'image') return false;
      if (category === 'audio' && item.kind !== 'audio') return false;
      if (category === 'favourites' && !item.favourite) return false;
      if (category === 'recent' && item.createdAt < recentCutoff) return false;

      if (q) {
        const hay = `${item.title} ${item.filename} ${item.platform} ${item.format}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortBy === 'name') return a.title.localeCompare(b.title);
      if (sortBy === 'size') return (b.size || 0) - (a.size || 0);
      return b.createdAt - a.createdAt;
    });

    return list;
  }, [items, category, sortBy, query]);

  const handleSaveLocalFile = async (item: LibraryItem) => {
    const blob = await getLibraryBlob(item.id);
    if (!blob) {
      setShareNotice('Local file data is unavailable on this browser. Re-download the link to save a fresh copy.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleShare = async (item: LibraryItem) => {
    setShareNotice(null);
    if (!env.supportsWebShare) {
      try {
        await navigator.clipboard.writeText(item.sourceUrl);
        setShareNotice('Native file sharing is not supported in this browser — source link copied to clipboard.');
      } catch {
        setShareNotice('Native sharing is unavailable on this browser.');
      }
      return;
    }

    try {
      const blob = await getLibraryBlob(item.id);
      if (blob && typeof File !== 'undefined') {
        const file = new File([blob], item.filename, {type: item.mimeType || blob.type});
        if (navigator.canShare && navigator.canShare({files: [file]})) {
          await navigator.share({title: item.title, files: [file]});
          return;
        }
      }
      await navigator.share({title: item.title, url: item.sourceUrl});
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setShareNotice('Could not open the device share sheet.');
      }
    }
  };

  const categories: Array<{id: LibraryCategory; label: string}> = [
    {id: 'all', label: 'All'},
    {id: 'video', label: 'Videos'},
    {id: 'image', label: 'Images'},
    {id: 'audio', label: 'Audio'},
    {id: 'recent', label: 'Recently downloaded'},
    {id: 'favourites', label: 'Favourites'},
  ];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-8 pb-28 md:pb-20">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-200 dark:border-zinc-800">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#141519] dark:text-[#F3F4F6]">
            Media Library
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Saved media stored locally in your browser. Play videos, listen to audio, or export files offline.
          </p>
        </div>
        <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400 tabular-nums">
          {items.length} {items.length === 1 ? 'item' : 'items'} stored
        </p>
      </div>

      {/* Category Tabs, Search & Sort */}
      <div className="mt-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`min-h-[40px] px-3.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                category === cat.id
                  ? 'bg-[#141519] dark:bg-[#F3F4F6] text-white dark:text-[#111216]'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-[#191B21]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search saved files…"
              aria-label="Search saved files"
              className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-white dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-800 text-sm text-[#141519] dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-[#5B46F6]"
            />
          </div>

          <select
            aria-label="Sort library"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as LibrarySort)}
            className="min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-800 text-sm font-medium text-[#141519] dark:text-zinc-100 focus:outline-none focus:border-[#5B46F6] cursor-pointer"
          >
            <option value="date">Sort by date</option>
            <option value="name">Sort by name</option>
            <option value="size">Sort by size</option>
          </select>
        </div>
      </div>

      {shareNotice && (
        <div
          role="status"
          className="mt-4 rounded-xl bg-white dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-700 px-4 py-3 text-sm text-zinc-700 dark:text-zinc-200 flex items-center justify-between gap-4"
        >
          <span>{shareNotice}</span>
          <button
            type="button"
            onClick={() => setShareNotice(null)}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-zinc-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="mt-8 rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-800 p-10 text-center">
          <p className="font-display text-base font-bold text-[#141519] dark:text-zinc-100">
            {items.length === 0 ? 'Your library is empty' : 'No matching files'}
          </p>
          <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
            {items.length === 0
              ? 'Downloaded media saved to your Library appears here for offline playback and quick sharing.'
              : 'Try clearing your search or switching to All.'}
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((item) => {
            const isRenaming = renamingId === item.id;
            return (
              <article
                key={item.id}
                className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800 p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => onPlayItem(item)}
                    className="group relative w-full aspect-video rounded-xl overflow-hidden bg-zinc-100 dark:bg-[#111216] flex items-center justify-center cursor-pointer"
                  >
                    {item.thumbDataUrl ? (
                      <img
                        src={item.thumbDataUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-zinc-400">
                        {item.kind === 'image' ? (
                          <ImageIcon className="w-8 h-8" />
                        ) : item.kind === 'audio' ? (
                          <FileAudio className="w-8 h-8" />
                        ) : (
                          <Film className="w-8 h-8" />
                        )}
                        <span className="text-xs font-mono uppercase">{item.format}</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="w-11 h-11 rounded-full bg-white/95 text-[#141519] flex items-center justify-center shadow">
                        <Play className="w-5 h-5 ml-0.5" />
                      </span>
                    </div>
                  </button>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                      <span>{platformDisplayName(item.platform)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.format.toUpperCase()}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(item.size)}</span>
                      {item.duration ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatDuration(item.duration)}</span>
                        </>
                      ) : null}
                    </div>

                    {isRenaming ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (renameValue.trim()) {
                            await onRenameItem(item.id, renameValue.trim());
                          }
                          setRenamingId(null);
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          autoFocus
                          className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#5B46F6] bg-[#F7F7F5] dark:bg-[#111216] text-sm text-[#141519] dark:text-zinc-100 focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label="Save name"
                          className="min-h-[40px] min-w-[40px] rounded-lg bg-[#5B46F6] text-white flex items-center justify-center cursor-pointer"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                      </form>
                    ) : (
                      <h3 className="font-display text-base font-bold text-[#141519] dark:text-zinc-100 line-clamp-2 leading-snug">
                        {item.title}
                      </h3>
                    )}
                  </div>
                </div>

                {/* Action row */}
                <div className="flex items-center justify-between gap-1 pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
                  <button
                    type="button"
                    onClick={() => onPlayItem(item)}
                    className="min-h-[44px] px-3 rounded-xl bg-[#5B46F6] hover:bg-[#4B37E0] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{item.kind === 'image' ? 'View' : 'Play'}</span>
                  </button>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onToggleFavourite(item.id)}
                      aria-label={item.favourite ? 'Remove from favourites' : 'Add to favourites'}
                      className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-500 hover:text-[#141519] dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <Heart
                        className={`w-4 h-4 ${
                          item.favourite ? 'fill-red-500 text-red-500' : ''
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSaveLocalFile(item)}
                      aria-label="Download file to device"
                      className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-500 hover:text-[#141519] dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(item.id);
                        setRenameValue(item.title);
                      }}
                      aria-label="Rename file"
                      className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-500 hover:text-[#141519] dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleShare(item)}
                      aria-label="Share file"
                      className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-500 hover:text-[#141519] dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <Share2 className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setDetailsItem(item)}
                      aria-label="View file details"
                      className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-500 hover:text-[#141519] dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <Info className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteItem(item.id)}
                      aria-label="Delete file"
                      className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* File Details Modal */}
      {detailsItem && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="file-details-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200 dark:border-zinc-800 p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4">
              <h2 id="file-details-title" className="font-display text-lg font-bold text-[#141519] dark:text-zinc-100">
                File details
              </h2>
              <button
                type="button"
                onClick={() => setDetailsItem(null)}
                aria-label="Close details"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center text-zinc-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <dl className="divide-y divide-zinc-100 dark:divide-zinc-800 text-sm tabular-nums">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-zinc-500">Title</dt>
                <dd className="font-medium text-right text-[#141519] dark:text-zinc-100 truncate max-w-[240px]">
                  {detailsItem.title}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-zinc-500">Filename</dt>
                <dd className="font-mono text-xs text-right text-[#141519] dark:text-zinc-100 truncate max-w-[240px]">
                  {detailsItem.filename}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-zinc-500">Platform</dt>
                <dd className="font-medium text-[#141519] dark:text-zinc-100">
                  {platformDisplayName(detailsItem.platform)}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-zinc-500">Format</dt>
                <dd className="font-medium text-[#141519] dark:text-zinc-100">
                  {detailsItem.format.toUpperCase()} ({detailsItem.mimeType})
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-zinc-500">Size</dt>
                <dd className="font-medium text-[#141519] dark:text-zinc-100">
                  {formatBytes(detailsItem.size)}
                </dd>
              </div>
              {detailsItem.width && detailsItem.height ? (
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-zinc-500">Dimensions</dt>
                  <dd className="font-medium text-[#141519] dark:text-zinc-100">
                    {detailsItem.width} × {detailsItem.height}
                  </dd>
                </div>
              ) : null}
              {detailsItem.duration ? (
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-zinc-500">Duration</dt>
                  <dd className="font-medium text-[#141519] dark:text-zinc-100">
                    {formatDuration(detailsItem.duration)}
                  </dd>
                </div>
              ) : null}
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-zinc-500">Saved</dt>
                <dd className="font-medium text-[#141519] dark:text-zinc-100">
                  {new Date(detailsItem.createdAt).toLocaleString()}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </div>
  );
};
