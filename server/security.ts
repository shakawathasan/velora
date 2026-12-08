import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import type {PlatformId} from '../src/types/velora.ts';

const FACEBOOK_RE = /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/i;
const INSTAGRAM_RE = /(^|\.)instagram\.com$/i;
const PINTEREST_RE =
  /(^|\.)(pinterest\.(com|co\.uk|ca|fr|de|jp|au|es|it|nz|ch|at|se|dk|no|pt|mx|br|cl|co|pe|ar|ph|kr|in|ru|ie|nl|be)|pin\.it)$/i;

const CDN_RE =
  /(^|\.)(fbcdn\.net|cdninstagram\.com|pinimg\.com|fbsbx\.com|akamaized\.net|cloudfront\.net)$/i;

export const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class ValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function isPrivateIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isPrivateIp(normalized.slice(7));
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // fc00::/7 ULA
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    return false;
  }

  return true;
}

export function detectPlatformHost(hostname: string): PlatformId | null {
  const h = hostname.toLowerCase();
  if (FACEBOOK_RE.test(h)) return 'facebook';
  if (INSTAGRAM_RE.test(h)) return 'instagram';
  if (PINTEREST_RE.test(h)) return 'pinterest';
  return null;
}

const DIRECT_MEDIA_EXT_RE = /\.(mp4|m4v|mov|webm|mkv|jpg|jpeg|png|webp|gif|mp3|m4a|wav|aac|flac|ogg|opus)(\?.*)?$/i;

export async function validatePublicUrl(
  rawUrl: string,
  options: {allowCdn?: boolean; allowDirectMedia?: boolean} = {}
): Promise<{url: URL; platform: PlatformId}> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ValidationError('Please enter a valid web link starting with https://.', 400);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError('Only http and https links are supported.', 400);
  }

  if (parsed.username || parsed.password) {
    throw new ValidationError('Links containing embedded credentials are not allowed.', 400);
  }

  if (parsed.port && parsed.port !== '443' && parsed.port !== '80') {
    throw new ValidationError('Links with custom network ports are not allowed.', 400);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new ValidationError('Local or internal network addresses cannot be accessed.', 400);
  }

  if (net.isIP(hostname) && isPrivateIp(hostname)) {
    throw new ValidationError('Private network IP addresses are blocked.', 400);
  }

  const platform = detectPlatformHost(hostname);
  const isCdn = options.allowCdn && CDN_RE.test(hostname);

  if (!platform && !isCdn) {
    const looksDirect = options.allowDirectMedia || DIRECT_MEDIA_EXT_RE.test(parsed.pathname);
    if (!looksDirect) {
      throw new ValidationError(
        'VELORA currently supports public Facebook, Instagram, and Pinterest links, or direct public media file URLs.',
        400
      );
    }
  }

  // Enforce HTTPS for social platform links
  if (platform && parsed.protocol !== 'https:') {
    parsed.protocol = 'https:';
  }

  // DNS resolution SSRF check
  try {
    const records = await dns.lookup(hostname, {all: true});
    if (!records.length || records.some((r) => isPrivateIp(r.address))) {
      throw new ValidationError('The target host resolved to a restricted network address.', 400);
    }
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError('Could not resolve that domain name. Check the link and try again.', 400);
  }

  return {url: parsed, platform: platform || 'direct'};
}

export async function safeFetch(
  rawUrl: string,
  init: RequestInit & {allowCdn?: boolean; allowDirectMedia?: boolean; maxRedirects?: number; timeoutMs?: number} = {}
): Promise<{response: Response; finalUrl: string; platform: PlatformId}> {
  const {
    allowCdn = false,
    allowDirectMedia = true,
    maxRedirects = 5,
    timeoutMs = 20000,
    ...fetchInit
  } = init;

  let currentUrl = rawUrl;
  let lastPlatform: PlatformId = 'direct';

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const checked = await validatePublicUrl(currentUrl, {allowCdn, allowDirectMedia});
    lastPlatform = checked.platform;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (fetchInit.signal) {
      if (fetchInit.signal.aborted) {
        clearTimeout(timer);
        throw new Error('Aborted');
      }
      fetchInit.signal.addEventListener('abort', () => controller.abort(), {once: true});
    }

    let response: Response;
    try {
      response = await fetch(checked.url.toString(), {
        ...fetchInit,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept-Language': 'en-US,en;q=0.9',
          ...(fetchInit.headers || {}),
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return {response, finalUrl: checked.url.toString(), platform: lastPlatform};
      }
      currentUrl = new URL(location, checked.url).toString();
      continue;
    }

    return {response, finalUrl: checked.url.toString(), platform: lastPlatform};
  }

  throw new ValidationError('Too many redirects while following this link.', 502);
}

export function safePath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new ValidationError('Invalid file path.', 400);
  }
  return resolvedTarget;
}

export function sanitizeFilename(name: string, fallback = 'velora-media'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
  return cleaned || fallback;
}
