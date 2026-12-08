import {loadSettings} from './storage';

export function getApiBase(): string {
  const configured = loadSettings().apiBaseUrl?.trim() || '';
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  return '';
}

export function apiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBase();
  return base ? `${base}${cleanPath}` : cleanPath;
}
