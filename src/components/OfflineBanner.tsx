import {WifiOff} from 'lucide-react';
import React from 'react';
import {useOnlineStatus} from '../hooks/useOnlineStatus';

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="border-b border-amber-300/70 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/60 px-4 py-2 text-xs sm:text-sm text-amber-900 dark:text-amber-200"
    >
      <div className="max-w-6xl mx-auto flex items-center justify-center gap-2 text-center">
        <WifiOff className="w-4 h-4 shrink-0" />
        <span>
          You are offline. Saved files in your Media Library remain playable, while analysing or downloading new links requires an internet connection.
        </span>
      </div>
    </div>
  );
};
