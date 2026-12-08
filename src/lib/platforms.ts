import type {PlatformId} from '../types/velora';

const FACEBOOK_RE = /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/i;
const INSTAGRAM_RE = /(^|\.)instagram\.com$/i;
const PINTEREST_RE =
  /(^|\.)(pinterest\.(com|co\.uk|ca|fr|de|jp|au|es|it|nz|ch|at|se|dk|no|pt|mx|br|cl|co|pe|ar|ph|kr|in|ru|ie|nl|be)|pin\.it)$/i;
const DIRECT_MEDIA_RE = /\.(mp4|m4v|mov|webm|mkv|jpg|jpeg|png|webp|gif|mp3|m4a|wav|aac|flac|ogg|opus)(\?.*)?$/i;

export type DetectedInput =
  | {valid: false; reason?: string}
  | {valid: true; platform: PlatformId; label: string; normalizedUrl: string};

export function inspectUrlInput(raw: string): DetectedInput {
  const trimmed = raw.trim();
  if (!trimmed) return {valid: false};

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {valid: false, reason: 'Enter a full link starting with https://'};
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {valid: false, reason: 'Only https:// or http:// links are supported.'};
  }

  const host = parsed.hostname.toLowerCase();
  if (FACEBOOK_RE.test(host)) {
    return {valid: true, platform: 'facebook', label: 'Facebook', normalizedUrl: parsed.toString()};
  }
  if (INSTAGRAM_RE.test(host)) {
    return {valid: true, platform: 'instagram', label: 'Instagram', normalizedUrl: parsed.toString()};
  }
  if (PINTEREST_RE.test(host)) {
    return {valid: true, platform: 'pinterest', label: 'Pinterest', normalizedUrl: parsed.toString()};
  }
  if (DIRECT_MEDIA_RE.test(parsed.pathname)) {
    return {valid: true, platform: 'direct', label: 'Direct Media', normalizedUrl: parsed.toString()};
  }

  return {
    valid: true,
    platform: 'direct',
    label: 'External Link',
    normalizedUrl: parsed.toString(),
  };
}

export function platformDisplayName(platform: PlatformId): string {
  switch (platform) {
    case 'facebook':
      return 'Facebook';
    case 'instagram':
      return 'Instagram';
    case 'pinterest':
      return 'Pinterest';
    case 'direct':
      return 'Direct Media';
  }
}

export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return 'Size unavailable';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bps?: number | null): string {
  if (!bps || bps <= 0) return '';
  return `${formatBytes(bps)}/s`;
}

export function formatDuration(seconds?: number | null): string {
  if (!seconds || seconds <= 0) return '';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatEta(seconds?: number | null): string {
  if (seconds == null || seconds < 0) return '';
  if (seconds < 60) return `${Math.round(seconds)}s left`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s left`;
}
