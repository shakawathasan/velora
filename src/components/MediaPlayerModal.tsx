import {
  Download,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {apiUrl} from '../lib/api';
import {formatBytes, formatDuration} from '../lib/platforms';
import {getLibraryBlob} from '../lib/storage';
import type {DownloadJob, LibraryItem, MediaKind} from '../types/velora';

export type PlayableSource =
  | {type: 'library'; item: LibraryItem}
  | {type: 'job'; job: DownloadJob};

interface MediaPlayerModalProps {
  source: PlayableSource | null;
  libraryAudioPlaylist: LibraryItem[];
  onSelectLibraryItem: (item: LibraryItem) => void;
  onClose: () => void;
}

export const MediaPlayerModal: React.FC<MediaPlayerModalProps> = ({
  source,
  libraryAudioPlaylist,
  onSelectLibraryItem,
  onClose,
}) => {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [shuffle, setShuffle] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const meta = useMemo(() => {
    if (!source) return null;
    if (source.type === 'library') {
      return {
        id: source.item.id,
        title: source.item.title,
        filename: source.item.filename,
        kind: source.item.kind,
        format: source.item.format,
        size: source.item.size,
        width: source.item.width,
        height: source.item.height,
      };
    }
    return {
      id: source.job.id,
      title: source.job.title,
      filename: source.job.filename,
      kind: source.job.kind,
      format: source.job.format,
      size: source.job.totalBytes || source.job.downloadedBytes,
      width: source.job.width,
      height: source.job.height,
    };
  }, [source]);

  // Load media URL (ObjectURL from IndexedDB or Range stream from /api/files/:id)
  useEffect(() => {
    let revokedUrl: string | null = null;
    let cancelled = false;

    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setLoadError(null);
    setMediaUrl(null);

    if (!source) return;

    if (source.type === 'job') {
      setMediaUrl(apiUrl(`/api/files/${source.job.id}?inline=1`));
      return;
    }

    (async () => {
      const blob = await getLibraryBlob(source.item.id);
      if (cancelled) return;
      if (!blob) {
        setLoadError('Saved media data could not be found in this browser.');
        return;
      }
      revokedUrl = URL.createObjectURL(blob);
      setMediaUrl(revokedUrl);
    })();

    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [source]);

  const activeMediaEl = useCallback((): HTMLMediaElement | null => {
    if (meta?.kind === 'video') return videoRef.current;
    if (meta?.kind === 'audio') return audioRef.current;
    return null;
  }, [meta?.kind]);

  const togglePlay = useCallback(() => {
    const el = activeMediaEl();
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [activeMediaEl]);

  const seekBy = useCallback(
    (delta: number) => {
      const el = activeMediaEl();
      if (!el) return;
      el.currentTime = Math.max(0, Math.min(el.duration || 0, el.currentTime + delta));
    },
    [activeMediaEl]
  );

  const toggleMute = useCallback(() => {
    const el = activeMediaEl();
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  }, [activeMediaEl]);

  const toggleFullscreen = useCallback(() => {
    const v = videoRef.current as (HTMLVideoElement & {webkitEnterFullscreen?: () => void}) | null;
    const container = containerRef.current;
    if (!container) return;

    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (container.requestFullscreen) {
      void container.requestFullscreen().catch(() => {
        v?.webkitEnterFullscreen?.();
      });
    } else if (v?.webkitEnterFullscreen) {
      v.webkitEnterFullscreen();
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const handleTrackStep = useCallback(
    (dir: 1 | -1) => {
      if (!source || source.type !== 'library' || meta?.kind !== 'audio' || libraryAudioPlaylist.length <= 1) {
        return;
      }
      const idx = libraryAudioPlaylist.findIndex((i) => i.id === source.item.id);
      if (idx === -1) return;
      let nextIdx: number;
      if (shuffle) {
        nextIdx = Math.floor(Math.random() * libraryAudioPlaylist.length);
      } else {
        nextIdx = (idx + dir + libraryAudioPlaylist.length) % libraryAudioPlaylist.length;
      }
      onSelectLibraryItem(libraryAudioPlaylist[nextIdx]);
    },
    [source, meta?.kind, libraryAudioPlaylist, shuffle, onSelectLibraryItem]
  );

  // Keyboard controls for desktop
  useEffect(() => {
    if (!source) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(5);
      } else if (e.key.toLowerCase() === 'm') {
        toggleMute();
      } else if (e.key.toLowerCase() === 'f' && meta?.kind === 'video') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [source, meta?.kind, onClose, togglePlay, seekBy, toggleMute, toggleFullscreen]);

  // Background audio Media Session metadata
  useEffect(() => {
    if (!meta || meta.kind !== 'audio' || typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title,
      artist: 'VELORA Library',
    });
    navigator.mediaSession.setActionHandler('play', () => audioRef.current?.play().catch(() => {}));
    navigator.mediaSession.setActionHandler('pause', () => audioRef.current?.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => handleTrackStep(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => handleTrackStep(1));
  }, [meta, handleTrackStep]);

  if (!source || !meta) return null;

  const kind: MediaKind = meta.kind;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
    >
      <div
        ref={containerRef}
        className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-white dark:bg-[#16181E] border border-zinc-200 dark:border-zinc-800 overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold text-[#141519] dark:text-zinc-100 truncate">
              {meta.title}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
              {meta.format.toUpperCase()}
              {meta.size ? ` · ${formatBytes(meta.size)}` : ''}
              {meta.width && meta.height ? ` · ${meta.width}×${meta.height}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {mediaUrl && (
              <a
                href={mediaUrl}
                download={meta.filename}
                className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-[#21242C] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>Save</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close player"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Media Canvas */}
        <div className="flex-1 overflow-y-auto bg-[#0D0E12] flex items-center justify-center p-2 sm:p-4">
          {loadError ? (
            <p className="text-sm text-red-400 p-6 text-center">{loadError}</p>
          ) : !mediaUrl ? (
            <p className="text-sm text-zinc-400 p-6">Loading media…</p>
          ) : kind === 'image' ? (
            <img
              src={mediaUrl}
              alt={meta.title}
              className="max-w-full max-h-[72vh] object-contain rounded-lg"
            />
          ) : kind === 'video' ? (
            <video
              ref={videoRef}
              src={mediaUrl}
              playsInline
              onClick={togglePlay}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || 0);
                e.currentTarget.playbackRate = playbackRate;
              }}
              onEnded={() => setPlaying(false)}
              className="max-w-full max-h-[65vh] rounded-lg cursor-pointer"
            />
          ) : (
            <div className="w-full max-w-xl py-8 px-4 space-y-6 text-center">
              <audio
                ref={audioRef}
                src={mediaUrl}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                onEnded={() => {
                  if (repeatMode === 'one' && audioRef.current) {
                    audioRef.current.currentTime = 0;
                    void audioRef.current.play().catch(() => {});
                  } else if (repeatMode === 'all' || libraryAudioPlaylist.length > 1) {
                    handleTrackStep(1);
                  } else {
                    setPlaying(false);
                  }
                }}
              />
              <div>
                <p className="font-display text-xl font-bold text-white">{meta.title}</p>
                <p className="text-xs text-zinc-400 mt-1 font-mono uppercase">
                  {meta.format} · {formatBytes(meta.size)}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Custom Video / Audio Controls */}
        {(kind === 'video' || kind === 'audio') && mediaUrl && !loadError && (
          <div className="px-4 sm:px-5 py-3.5 bg-white dark:bg-[#191B21] border-t border-zinc-200 dark:border-zinc-800 space-y-3">
            {/* Seek Bar */}
            <div className="flex items-center gap-3 text-xs font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
              <span className="w-12 text-right">{formatDuration(currentTime) || '0:00'}</span>
              <input
                type="range"
                aria-label="Seek position"
                min={0}
                max={duration || 100}
                step={0.1}
                value={currentTime}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  const el = activeMediaEl();
                  if (el) el.currentTime = val;
                  setCurrentTime(val);
                }}
                className="flex-1 accent-[#5B46F6] h-2 cursor-pointer"
              />
              <span className="w-12">{formatDuration(duration) || '0:00'}</span>
            </div>

            {/* Transport Row */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {kind === 'audio' && libraryAudioPlaylist.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleTrackStep(-1)}
                    aria-label="Previous track"
                    className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={playing ? 'Pause' : 'Play'}
                  className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-[#5B46F6] hover:bg-[#4B37E0] text-white flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer"
                >
                  {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  <span>{playing ? 'Pause' : 'Play'}</span>
                </button>

                {kind === 'audio' && libraryAudioPlaylist.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleTrackStep(1)}
                    aria-label="Next track"
                    className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                )}

                {kind === 'audio' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShuffle((s) => !s)}
                      aria-label="Toggle shuffle"
                      className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center cursor-pointer ${
                        shuffle ? 'text-[#5B46F6] dark:text-[#7C6AFF]' : 'text-zinc-500'
                      }`}
                    >
                      <Shuffle className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
                      }
                      aria-label={`Repeat mode: ${repeatMode}`}
                      className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center cursor-pointer ${
                        repeatMode !== 'off' ? 'text-[#5B46F6] dark:text-[#7C6AFF]' : 'text-zinc-500'
                      }`}
                    >
                      {repeatMode === 'one' ? (
                        <Repeat1 className="w-4 h-4" />
                      ) : (
                        <Repeat className="w-4 h-4" />
                      )}
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-300 cursor-pointer"
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  aria-label="Volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    const el = activeMediaEl();
                    if (el) {
                      el.volume = v;
                      el.muted = v === 0;
                    }
                    setVolume(v);
                    setMuted(v === 0);
                  }}
                  className="hidden sm:block w-24 accent-[#5B46F6] cursor-pointer"
                />

                {kind === 'video' && (
                  <>
                    <select
                      aria-label="Playback speed"
                      value={playbackRate}
                      onChange={(e) => {
                        const rate = parseFloat(e.target.value);
                        setPlaybackRate(rate);
                        if (videoRef.current) videoRef.current.playbackRate = rate;
                      }}
                      className="min-h-[40px] px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-[#F7F7F5] dark:bg-[#111216] text-xs font-mono text-zinc-800 dark:text-zinc-100 cursor-pointer"
                    >
                      {[0.5, 1, 1.25, 1.5, 2].map((r) => (
                        <option key={r} value={r}>
                          {r}x
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={toggleFullscreen}
                      aria-label="Toggle fullscreen"
                      className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      {isFullscreen ? (
                        <Minimize2 className="w-4 h-4" />
                      ) : (
                        <Maximize2 className="w-4 h-4" />
                      )}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Audio Playlist Drawer */}
            {kind === 'audio' && libraryAudioPlaylist.length > 1 && (
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 max-h-36 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800">
                {libraryAudioPlaylist.map((track) => {
                  const current = source.type === 'library' && source.item.id === track.id;
                  return (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => onSelectLibraryItem(track)}
                      className={`w-full py-2 px-2 text-left text-xs flex items-center justify-between gap-3 cursor-pointer ${
                        current
                          ? 'font-bold text-[#5B46F6] dark:text-[#7C6AFF]'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      <span className="truncate">{track.title}</span>
                      <span className="font-mono uppercase shrink-0">{track.format}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
