import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {DownloadManager} from './components/DownloadManager';
import {HomeDownloader} from './components/HomeDownloader';
import {MediaLibrary} from './components/MediaLibrary';
import {MediaPlayerModal, type PlayableSource} from './components/MediaPlayerModal';
import {OfflineBanner} from './components/OfflineBanner';
import {SettingsView} from './components/SettingsView';
import {TopNav, type AppTab} from './components/TopNav';
import {apiUrl} from './lib/api';
import {
  clearAllLibrary,
  deleteLibraryItem,
  listLibraryItems,
  loadHistory,
  loadSettings,
  saveHistory,
  saveSettings,
  saveToLibrary,
  updateLibraryItemMeta,
} from './lib/storage';
import type {
  AnalysedMediaItem,
  DownloadJob,
  HistoryEntry,
  LibraryItem,
  QualityOption,
  VeloraSettings,
} from './types/velora';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('downloader');
  const [settings, setSettings] = useState<VeloraSettings>(() => loadSettings());
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [savedJobIds, setSavedJobIds] = useState<Set<string>>(new Set());
  const [savingJobIds, setSavingJobIds] = useState<Set<string>>(new Set());
  const [playerSource, setPlayerSource] = useState<PlayableSource | null>(null);
  const recordedTerminalRef = useRef<Set<string>>(new Set());

  // Apply light / dark theme cleanly
  useEffect(() => {
    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldDark = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
      document.documentElement.classList.toggle('dark', shouldDark);
    };
    applyTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [settings.theme]);

  // Safely register PWA service worker when supported
  useEffect(() => {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      import('virtual:pwa-register')
        .then(({registerSW}) => {
          registerSW({immediate: true});
        })
        .catch(() => {
          // Ignore service worker registration failures in restricted environments
        });
    }
  }, []);

  // Initial load of Library & active server jobs
  useEffect(() => {
    void listLibraryItems().then(setLibraryItems);
    void fetch(apiUrl('/api/jobs'))
      .then(async (r) => {
        if (!r.ok) return {jobs: []};
        const ct = r.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return {jobs: []};
        return r.json();
      })
      .then((data: {jobs?: DownloadJob[]}) => {
        if (Array.isArray(data.jobs)) setJobs(data.jobs);
      })
      .catch(() => {});
  }, [settings.apiBaseUrl]);

  const handleSaveJobToLibrary = useCallback(async (job: DownloadJob) => {
    setSavingJobIds((prev) => new Set(prev).add(job.id));
    try {
      const res = await fetch(apiUrl(`/api/files/${job.id}`));
      if (!res.ok) throw new Error('Unable to fetch finished file.');
      const blob = await res.blob();

      let thumbDataUrl: string | null = null;
      if (job.thumbUrl) {
        try {
          const tRes = await fetch(apiUrl(job.thumbUrl));
          if (tRes.ok) {
            const tBlob = await tRes.blob();
            thumbDataUrl = await new Promise<string | null>((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
              reader.onerror = () => resolve(null);
              reader.readAsDataURL(tBlob);
            });
          }
        } catch {
          // ignore thumbnail caching failure
        }
      }

      const libItem: LibraryItem = {
        id: job.id,
        title: job.title,
        filename: job.filename,
        platform: job.platform,
        kind: job.kind,
        format: job.format,
        mimeType: blob.type || 'application/octet-stream',
        size: blob.size,
        width: job.width ?? null,
        height: job.height ?? null,
        duration: job.duration ?? null,
        sourceUrl: '',
        createdAt: Date.now(),
        favourite: false,
        hasLocalBlob: true,
        thumbDataUrl,
      };

      await saveToLibrary(libItem, blob);
      setLibraryItems((prev) => [libItem, ...prev.filter((i) => i.id !== libItem.id)]);
      setSavedJobIds((prev) => new Set(prev).add(job.id));
    } catch {
      // Storage quota exceeded or unavailable; user can still use Save file directly
    } finally {
      setSavingJobIds((prev) => {
        const next = new Set(prev);
        next.delete(job.id);
        return next;
      });
    }
  }, []);

  // Poll active jobs while downloading/merging/converting
  const hasRunningJobs = useMemo(
    () =>
      jobs.some(
        (j) =>
          j.status === 'queued' ||
          j.status === 'downloading' ||
          j.status === 'merging' ||
          j.status === 'converting'
      ),
    [jobs]
  );

  useEffect(() => {
    if (!hasRunningJobs) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(apiUrl('/api/jobs'));
        if (!res.ok) return;
        const data = (await res.json()) as {jobs?: DownloadJob[]};
        if (Array.isArray(data.jobs)) {
          setJobs(data.jobs);
        }
      } catch {
        // ignore transient poll error
      }
    }, 700);
    return () => clearInterval(interval);
  }, [hasRunningJobs]);

  // Record finished / failed jobs to history, notify, and auto-save to Library
  useEffect(() => {
    for (const job of jobs) {
      if ((job.status === 'ready' || job.status === 'failed') && !recordedTerminalRef.current.has(job.id)) {
        recordedTerminalRef.current.add(job.id);

        const entry: HistoryEntry = {
          id: job.id,
          title: job.title,
          filename: job.filename,
          platform: job.platform,
          kind: job.kind,
          format: job.format,
          choiceLabel: job.choiceLabel,
          size: job.totalBytes || job.downloadedBytes || null,
          sourceUrl: '',
          downloadedAt: job.completedAt || Date.now(),
          status: job.status,
          error: job.error,
        };

        setHistory((prev) => {
          const next = [entry, ...prev.filter((h) => h.id !== entry.id)].slice(0, 100);
          saveHistory(next);
          return next;
        });

        if (job.status === 'ready') {
          if (
            settings.downloadNotifications &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            try {
              new Notification('VELORA — Download Ready', {
                body: `${job.filename} is ready to save.`,
                icon: '/pwa-192x192.png',
              });
            } catch {
              // ignore notification error on unsupported platforms
            }
          }

          if (settings.autoSaveToLibrary && (job.totalBytes ?? 0) < 150 * 1024 * 1024) {
            void handleSaveJobToLibrary(job);
          }
        }
      }
    }
  }, [jobs, settings.autoSaveToLibrary, settings.downloadNotifications, handleSaveJobToLibrary]);

  const handleStartDownload = async (item: AnalysedMediaItem, choice: QualityOption) => {
    const res = await fetch(apiUrl('/api/jobs'), {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        itemId: item.id,
        choiceId: choice.id,
        filename: settings.autoFileNaming ? item.title : `${item.platform}-${Date.now()}`,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as DownloadJob & {error?: string};
    if (!res.ok) {
      throw new Error(data.error || 'Could not start download.');
    }
    setJobs((prev) => [data, ...prev.filter((j) => j.id !== data.id)]);
  };

  const handleJobAction = async (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => {
    const res = await fetch(apiUrl(`/api/jobs/${id}/${action}`), {method: 'POST'});
    if (!res.ok) return;
    const updated = (await res.json()) as DownloadJob;
    if (action === 'retry') {
      recordedTerminalRef.current.delete(id);
    }
    setJobs((prev) => prev.map((j) => (j.id === id ? updated : j)));
  };

  const handleUpdateSettings = (patch: Partial<VeloraSettings>) => {
    setSettings((prev) => {
      const next = {...prev, ...patch};
      saveSettings(next);
      return next;
    });
  };

  const handleClearHistory = () => {
    setHistory([]);
    saveHistory([]);
  };

  const handleClearLibrary = async () => {
    await clearAllLibrary();
    setLibraryItems([]);
    setSavedJobIds(new Set());
  };

  const handleToggleFavourite = async (id: string) => {
    const target = libraryItems.find((i) => i.id === id);
    if (!target) return;
    const updated = await updateLibraryItemMeta(id, {favourite: !target.favourite});
    if (updated) {
      setLibraryItems((prev) => prev.map((i) => (i.id === id ? updated : i)));
    }
  };

  const handleRenameLibraryItem = async (id: string, newTitle: string) => {
    const updated = await updateLibraryItemMeta(id, {title: newTitle});
    if (updated) {
      setLibraryItems((prev) => prev.map((i) => (i.id === id ? updated : i)));
    }
  };

  const handleDeleteLibraryItem = async (id: string) => {
    await deleteLibraryItem(id);
    setLibraryItems((prev) => prev.filter((i) => i.id !== id));
    setSavedJobIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const activeJobCount = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.status === 'queued' ||
          j.status === 'downloading' ||
          j.status === 'merging' ||
          j.status === 'converting' ||
          j.status === 'paused'
      ).length,
    [jobs]
  );

  const audioPlaylist = useMemo(
    () => libraryItems.filter((item) => item.kind === 'audio'),
    [libraryItems]
  );

  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#111216] text-[#141519] dark:text-[#F3F4F6] transition-colors">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activeJobCount={activeJobCount}
        libraryCount={libraryItems.length}
      />

      <OfflineBanner />

      <main>
        {activeTab === 'downloader' && (
          <HomeDownloader
            settings={settings}
            jobs={jobs}
            history={history}
            onStartDownload={handleStartDownload}
            onOpenDownloads={() => setActiveTab('downloads')}
            onOpenLibrary={() => setActiveTab('library')}
            onPlayJob={(job) => setPlayerSource({type: 'job', job})}
          />
        )}

        {activeTab === 'downloads' && (
          <DownloadManager
            jobs={jobs}
            history={history}
            savedJobIds={savedJobIds}
            savingJobIds={savingJobIds}
            onPause={(id) => handleJobAction(id, 'pause')}
            onResume={(id) => handleJobAction(id, 'resume')}
            onCancel={(id) => handleJobAction(id, 'cancel')}
            onRetry={(id) => handleJobAction(id, 'retry')}
            onSaveToLibrary={handleSaveJobToLibrary}
            onPlayJob={(job) => setPlayerSource({type: 'job', job})}
            onClearHistory={handleClearHistory}
          />
        )}

        {activeTab === 'library' && (
          <MediaLibrary
            items={libraryItems}
            onPlayItem={(item) => setPlayerSource({type: 'library', item})}
            onToggleFavourite={handleToggleFavourite}
            onRenameItem={handleRenameLibraryItem}
            onDeleteItem={handleDeleteLibraryItem}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onClearHistory={handleClearHistory}
            onClearLibrary={handleClearLibrary}
            historyCount={history.length}
            libraryCount={libraryItems.length}
          />
        )}
      </main>

      <MediaPlayerModal
        source={playerSource}
        libraryAudioPlaylist={audioPlaylist}
        onSelectLibraryItem={(item) => setPlayerSource({type: 'library', item})}
        onClose={() => setPlayerSource(null)}
      />
    </div>
  );
}
