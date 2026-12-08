import {Folder, Trash2} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {formatBytes} from '../lib/platforms';
import {detectEnvironment, getStorageUsage} from '../lib/storage';
import type {AudioConversionFormat, ThemePreference, VeloraSettings} from '../types/velora';
import {PWAInstallButton} from './PWAInstallButton';

interface SettingsViewProps {
  settings: VeloraSettings;
  onUpdateSettings: (patch: Partial<VeloraSettings>) => void;
  onClearHistory: () => void;
  onClearLibrary: () => Promise<void>;
  historyCount: number;
  libraryCount: number;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onClearHistory,
  onClearLibrary,
  historyCount,
  libraryCount,
}) => {
  const [storage, setStorage] = useState<{usedBytes: number; quotaBytes: number} | null>(null);
  const [pickedFolderName, setPickedFolderName] = useState<string | null>(null);
  const [notificationNote, setNotificationNote] = useState<string | null>(null);
  const env = useMemo(() => detectEnvironment(), []);

  useEffect(() => {
    void getStorageUsage().then(setStorage);
  }, [libraryCount]);

  const handleToggleNotifications = async (enabled: boolean) => {
    setNotificationNote(null);
    if (!enabled) {
      onUpdateSettings({downloadNotifications: false});
      return;
    }
    if (!env.supportsNotifications) {
      setNotificationNote('Browser notifications are not supported on this device or browser.');
      return;
    }
    if (Notification.permission === 'granted') {
      onUpdateSettings({downloadNotifications: true});
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      onUpdateSettings({downloadNotifications: true});
    } else {
      onUpdateSettings({downloadNotifications: false});
      setNotificationNote('Notification permission was declined in your browser settings.');
    }
  };

  const handlePickDirectory = async () => {
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker?: () => Promise<{name: string}>;
        }
      ).showDirectoryPicker;
      if (!picker) return;
      const handle = await picker();
      setPickedFolderName(handle.name);
    } catch {
      // User cancelled picker
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-8 pb-28 md:pb-20 space-y-8">
      <div className="pb-6 border-b border-zinc-200 dark:border-zinc-800">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#141519] dark:text-[#F3F4F6]">
          Settings
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Configure quality defaults, audio formats, appearance, PWA installation, and local browser storage.
        </p>
      </div>

      {/* Quality & Formats */}
      <section className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800 p-5 sm:p-6 space-y-5">
        <h2 className="font-display text-lg font-bold text-[#141519] dark:text-zinc-100">
          Media quality &amp; formats
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="default-video-quality" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Default video quality
            </label>
            <select
              id="default-video-quality"
              value={settings.defaultVideoQuality}
              onChange={(e) =>
                onUpdateSettings({
                  defaultVideoQuality: e.target.value as VeloraSettings['defaultVideoQuality'],
                })
              }
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F7F7F5] dark:bg-[#111216] border border-zinc-200 dark:border-zinc-700 text-sm text-[#141519] dark:text-zinc-100"
            >
              <option value="original">Original quality (Recommended)</option>
              <option value="2160">4K (2160p) when available</option>
              <option value="1440">1440p when available</option>
              <option value="1080">1080p when available</option>
              <option value="720">720p when available</option>
              <option value="480">480p when available</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="preferred-audio-format" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Preferred audio format
            </label>
            <select
              id="preferred-audio-format"
              value={settings.preferredAudioFormat}
              onChange={(e) =>
                onUpdateSettings({
                  preferredAudioFormat: e.target.value as AudioConversionFormat,
                })
              }
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F7F7F5] dark:bg-[#111216] border border-zinc-200 dark:border-zinc-700 text-sm text-[#141519] dark:text-zinc-100"
            >
              <option value="original">Original audio stream (No conversion)</option>
              <option value="m4a">M4A (AAC 256 kbps)</option>
              <option value="mp3">MP3 (320 kbps)</option>
              <option value="wav">WAV (Lossless PCM)</option>
              <option value="aac">AAC</option>
              <option value="flac">FLAC (Lossless)</option>
            </select>
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-zinc-100 dark:border-zinc-800">
          <label className="flex items-center justify-between gap-4 min-h-[44px] cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#141519] dark:text-zinc-100">
                Always prefer original quality
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Selects the highest original source streams and merges without re-encoding.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.preferOriginalQuality}
              onChange={(e) => onUpdateSettings({preferOriginalQuality: e.target.checked})}
              className="w-5 h-5 accent-[#5B46F6] cursor-pointer"
            />
          </label>

          <div className="flex items-center justify-between gap-4 min-h-[44px]">
            <div>
              <p className="text-sm font-medium text-[#141519] dark:text-zinc-100">
                Default image quality
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Images are always saved at highest available source resolution without compression.
              </p>
            </div>
            <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 whitespace-nowrap">
              Original resolution
            </span>
          </div>
        </div>
      </section>

      {/* Download Behaviour & Location */}
      <section className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800 p-5 sm:p-6 space-y-5">
        <h2 className="font-display text-lg font-bold text-[#141519] dark:text-zinc-100">
          Downloads &amp; notifications
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="simultaneous-limit" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Simultaneous downloads
            </label>
            <select
              id="simultaneous-limit"
              value={settings.simultaneousDownloads}
              onChange={(e) => onUpdateSettings({simultaneousDownloads: parseInt(e.target.value, 10)})}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F7F7F5] dark:bg-[#111216] border border-zinc-200 dark:border-zinc-700 text-sm text-[#141519] dark:text-zinc-100 tabular-nums"
            >
              <option value={1}>1 download at a time</option>
              <option value={2}>2 simultaneous downloads</option>
              <option value={3}>3 simultaneous downloads</option>
              <option value={4}>4 simultaneous downloads</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Download location
            </p>
            {env.supportsDirectoryPicker ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePickDirectory}
                  className="min-h-[44px] px-4 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-[#21242C] text-sm font-medium text-[#141519] dark:text-zinc-100 inline-flex items-center gap-2 cursor-pointer"
                >
                  <Folder className="w-4 h-4" />
                  <span>{pickedFolderName ? `Folder: ${pickedFolderName}` : 'Choose default folder'}</span>
                </button>
              </div>
            ) : (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed pt-1">
                {env.isIOS
                  ? 'On iPhone and iPad, Safari saves files directly to the Files app under Downloads.'
                  : 'Managed by your browser download settings (typically your device Downloads folder).'}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-zinc-100 dark:border-zinc-800">
          <label className="flex items-center justify-between gap-4 min-h-[44px] cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#141519] dark:text-zinc-100">
                Automatic file naming
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Sanitizes titles and preserves original file extensions automatically.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.autoFileNaming}
              onChange={(e) => onUpdateSettings({autoFileNaming: e.target.checked})}
              className="w-5 h-5 accent-[#5B46F6] cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-4 min-h-[44px] cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#141519] dark:text-zinc-100">
                Save completed files to offline Library
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Caches completed media in your browser so you can play or view it offline.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.autoSaveToLibrary}
              onChange={(e) => onUpdateSettings({autoSaveToLibrary: e.target.checked})}
              className="w-5 h-5 accent-[#5B46F6] cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-4 min-h-[44px] cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#141519] dark:text-zinc-100">
                Download completion notifications
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Shows a desktop or mobile notification when a transfer finishes.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.downloadNotifications}
              onChange={(e) => void handleToggleNotifications(e.target.checked)}
              className="w-5 h-5 accent-[#5B46F6] cursor-pointer"
            />
          </label>
          {notificationNote && (
            <p className="text-xs text-amber-600 dark:text-amber-400">{notificationNote}</p>
          )}
        </div>
      </section>

      {/* Appearance & PWA Install */}
      <section className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800 p-5 sm:p-6 space-y-5">
        <h2 className="font-display text-lg font-bold text-[#141519] dark:text-zinc-100">
          Appearance &amp; app installation
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-[#141519] dark:text-zinc-100">Theme</p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Match your device or choose light or deep charcoal dark mode.
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-zinc-100 dark:bg-[#111216] border border-zinc-200 dark:border-zinc-800">
            {(['system', 'light', 'dark'] as ThemePreference[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onUpdateSettings({theme: mode})}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  settings.theme === mode
                    ? 'bg-white dark:bg-[#23262F] text-[#141519] dark:text-white shadow-sm'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="pt-4 border-t border-zinc-100 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#141519] dark:text-zinc-100">
              Install VELORA as an app (PWA)
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-xl">
              {env.isIOS
                ? 'In Safari on iPhone or iPad, tap the Share button and choose Add to Home Screen for standalone app mode.'
                : 'Install VELORA on Windows, macOS, or Android from your browser address bar or the Install button.'}
            </p>
          </div>
          <PWAInstallButton variant="card" />
        </div>
      </section>

      {/* Backend Server URL (for static hosting like GitHub Pages) */}
      <section className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800 p-5 sm:p-6 space-y-3">
        <h2 className="font-display text-lg font-bold text-[#141519] dark:text-zinc-100">
          Backend server connection
        </h2>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
          Leave blank when using VELORA from its full-stack server. If you host the frontend on GitHub Pages, enter the URL of your running VELORA Node server (for example, on Render, Railway, or your own host).
        </p>
        <input
          type="url"
          value={settings.apiBaseUrl}
          onChange={(e) => onUpdateSettings({apiBaseUrl: e.target.value})}
          placeholder="https://your-velora-server.example.com (optional)"
          aria-label="Backend server URL"
          className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F7F7F5] dark:bg-[#111216] border border-zinc-200 dark:border-zinc-700 text-sm font-mono text-[#141519] dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-[#5B46F6]"
        />
      </section>

      {/* Storage Management */}
      <section className="rounded-2xl bg-white dark:bg-[#191B21] border border-zinc-200/90 dark:border-zinc-800 p-5 sm:p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-[#141519] dark:text-zinc-100">
          Storage &amp; privacy
        </h2>

        {storage && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400 tabular-nums">
            Browser storage used: <strong className="text-[#141519] dark:text-zinc-100">{formatBytes(storage.usedBytes)}</strong>
            {storage.quotaBytes ? ` of ${formatBytes(storage.quotaBytes)} available` : ''}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={libraryCount === 0}
            onClick={() => void onClearLibrary()}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-[#21242C] disabled:opacity-50 text-sm font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-2 cursor-pointer tabular-nums"
          >
            <Trash2 className="w-4 h-4" />
            <span>Clear saved library ({libraryCount})</span>
          </button>

          <button
            type="button"
            disabled={historyCount === 0}
            onClick={onClearHistory}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-[#21242C] disabled:opacity-50 text-sm font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-2 cursor-pointer tabular-nums"
          >
            <Trash2 className="w-4 h-4" />
            <span>Clear download history ({historyCount})</span>
          </button>
        </div>
      </section>
    </div>
  );
};
