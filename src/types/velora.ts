export type PlatformId = 'facebook' | 'instagram' | 'pinterest' | 'direct';

export type MediaKind = 'video' | 'image' | 'audio';

export type AudioConversionFormat = 'original' | 'mp3' | 'wav' | 'm4a' | 'aac' | 'flac';

export interface QualityOption {
  id: string;
  label: string;
  kind: MediaKind;
  height?: number;
  width?: number;
  fps?: number;
  format?: string;
  vcodec?: string;
  acodec?: string;
  filesize?: number | null;
  isOriginal?: boolean;
  isConversion?: boolean;
  detail?: string;
}

export interface AnalysedMediaItem {
  id: string;
  platform: PlatformId;
  kind: MediaKind;
  title: string;
  author?: string | null;
  sourceUrl: string;
  thumbUrl?: string | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  format?: string | null;
  vcodec?: string | null;
  acodec?: string | null;
  filesize?: number | null;
  resumable?: boolean;
  note?: string | null;
  qualities: QualityOption[];
}

export interface AnalyseResponse {
  platform: PlatformId;
  canonicalUrl: string;
  items: AnalysedMediaItem[];
  notice?: string;
}

export type JobStatus =
  | 'queued'
  | 'downloading'
  | 'merging'
  | 'converting'
  | 'paused'
  | 'ready'
  | 'failed'
  | 'cancelled';

export interface DownloadJob {
  id: string;
  itemId: string;
  title: string;
  platform: PlatformId;
  kind: MediaKind;
  choiceId: string;
  choiceLabel: string;
  filename: string;
  format: string;
  status: JobStatus;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  resumable: boolean;
  error?: string;
  createdAt: number;
  completedAt?: number;
  thumbUrl?: string | null;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
}

export interface LibraryItem {
  id: string;
  title: string;
  filename: string;
  platform: PlatformId;
  kind: MediaKind;
  format: string;
  mimeType: string;
  size: number;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  sourceUrl: string;
  createdAt: number;
  favourite: boolean;
  hasLocalBlob: boolean;
  thumbDataUrl?: string | null;
}

export interface HistoryEntry {
  id: string;
  title: string;
  filename: string;
  platform: PlatformId;
  kind: MediaKind;
  format: string;
  choiceLabel: string;
  size: number | null;
  sourceUrl: string;
  downloadedAt: number;
  status: 'ready' | 'failed';
  error?: string;
}

export type ThemePreference = 'system' | 'light' | 'dark';

export interface VeloraSettings {
  defaultVideoQuality: 'original' | '2160' | '1440' | '1080' | '720' | '480';
  preferOriginalQuality: boolean;
  defaultImageQuality: 'original';
  preferredAudioFormat: AudioConversionFormat;
  simultaneousDownloads: number;
  autoFileNaming: boolean;
  downloadNotifications: boolean;
  theme: ThemePreference;
  autoSaveToLibrary: boolean;
  apiBaseUrl: string;
}

export const DEFAULT_SETTINGS: VeloraSettings = {
  defaultVideoQuality: 'original',
  preferOriginalQuality: true,
  defaultImageQuality: 'original',
  preferredAudioFormat: 'original',
  simultaneousDownloads: 2,
  autoFileNaming: true,
  downloadNotifications: false,
  theme: 'system',
  autoSaveToLibrary: true,
  apiBaseUrl: '',
};
