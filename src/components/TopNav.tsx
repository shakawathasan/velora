import {Download, FolderOpen, Link2, Settings} from 'lucide-react';
import React from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {PWAInstallButton} from './PWAInstallButton';

export type AppTab = 'downloader' | 'downloads' | 'library' | 'settings';

interface TopNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  activeJobCount: number;
  libraryCount: number;
}

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onSelectTab,
  activeJobCount,
  libraryCount,
}) => {
  const {isInstallable, isInstalled, isIOS} = usePWAInstall();
  const showInstallCta = !isInstalled && (isInstallable || isIOS);

  const navItems: Array<{id: AppTab; label: string}> = [
    {id: 'downloader', label: 'Downloader'},
    {id: 'downloads', label: activeJobCount > 0 ? `Downloads (${activeJobCount})` : 'Downloads'},
    {id: 'library', label: libraryCount > 0 ? `Library (${libraryCount})` : 'Library'},
    {id: 'settings', label: 'Settings'},
  ];

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 dark:border-zinc-800/90 bg-[#F7F7F5]/90 dark:bg-[#111216]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto h-12 sm:h-16 px-4 sm:px-6 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => onSelectTab('downloader')}
            className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-[#141519] dark:text-[#F3F4F6] whitespace-nowrap shrink-0 cursor-pointer"
          >
            VELORA
          </button>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer tabular-nums ${
                    active
                      ? 'text-[#141519] dark:text-white border-[#5B46F6] dark:border-[#7C6AFF]'
                      : 'text-zinc-600 dark:text-zinc-400 border-transparent hover:text-[#141519] dark:hover:text-zinc-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            {showInstallCta ? (
              <PWAInstallButton variant="header" />
            ) : (
              <button
                type="button"
                onClick={() => onSelectTab(activeTab === 'downloads' ? 'downloader' : 'downloads')}
                className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#141519] dark:bg-[#F3F4F6] text-white dark:text-[#111216] hover:bg-zinc-800 dark:hover:bg-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
              >
                {activeTab === 'downloads' ? 'New Link' : activeJobCount > 0 ? `Queue (${activeJobCount})` : 'History'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar — compact height to respect 15% mobile sticky cap */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-zinc-200 dark:border-zinc-800 bg-[#F7F7F5]/95 dark:bg-[#111216]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-4 h-14">
          <button
            type="button"
            onClick={() => onSelectTab('downloader')}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] cursor-pointer ${
              activeTab === 'downloader'
                ? 'text-[#5B46F6] dark:text-[#7C6AFF]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Link2 className="w-5 h-5" />
            <span className="text-[11px] font-medium whitespace-nowrap">Analyse</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('downloads')}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] cursor-pointer ${
              activeTab === 'downloads'
                ? 'text-[#5B46F6] dark:text-[#7C6AFF]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Download className="w-5 h-5" />
            <span className="text-[11px] font-medium whitespace-nowrap tabular-nums">
              {activeJobCount > 0 ? `Queue (${activeJobCount})` : 'Downloads'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('library')}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] cursor-pointer ${
              activeTab === 'library'
                ? 'text-[#5B46F6] dark:text-[#7C6AFF]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <FolderOpen className="w-5 h-5" />
            <span className="text-[11px] font-medium whitespace-nowrap">Library</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] cursor-pointer ${
              activeTab === 'settings'
                ? 'text-[#5B46F6] dark:text-[#7C6AFF]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Settings className="w-5 h-5" />
            <span className="text-[11px] font-medium whitespace-nowrap">Settings</span>
          </button>
        </div>
      </nav>
    </>
  );
};
