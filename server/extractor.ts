import crypto from 'node:crypto';
import path from 'node:path';
import * as cheerio from 'cheerio';
import type {
  AnalyseResponse,
  AnalysedMediaItem,
  MediaKind,
  PlatformId,
  QualityOption,
} from '../src/types/velora.ts';
import {detectImageMetadata} from './imageProbe.ts';
import {safeFetch, sanitizeFilename, validatePublicUrl, ValidationError} from './security.ts';
import {probeMediaWithFfprobe, probeWithYtDlp, type YtDlpFormat, type YtDlpInfo} from './ytdlp.ts';

export interface InternalMediaRecord {
  item: AnalysedMediaItem;
  pageUrl: string;
  directMediaUrl?: string;
  thumbSourceUrl?: string;
  playlistIndex?: number | null;
  directFormatUrls?: Record<string, string>;
  hasAudio?: boolean;
  createdAt: number;
}

const ITEM_TTL_MS = 60 * 60 * 1000;
const ITEM_STORE = new Map<string, InternalMediaRecord>();

export function getStoredItem(id: string): InternalMediaRecord | undefined {
  const rec = ITEM_STORE.get(id);
  if (!rec) return undefined;
  if (Date.now() - rec.createdAt > ITEM_TTL_MS) {
    ITEM_STORE.delete(id);
    return undefined;
  }
  return rec;
}

function pruneExpiredItems(): void {
  const now = Date.now();
  for (const [id, rec] of ITEM_STORE.entries()) {
    if (now - rec.createdAt > ITEM_TTL_MS) {
      ITEM_STORE.delete(id);
    }
  }
}

function storeItem(rec: Omit<InternalMediaRecord, 'createdAt'>): AnalysedMediaItem {
  pruneExpiredItems();
  ITEM_STORE.set(rec.item.id, {...rec, createdAt: Date.now()});
  return rec.item;
}

function resolutionLabel(height: number): string {
  if (height >= 2160) return `4K (${height}p)`;
  if (height >= 1440) return `1440p`;
  return `${height}p`;
}

function buildAudioOptions(nativeExt?: string | null, acodec?: string | null, size?: number | null): QualityOption[] {
  const ext = (nativeExt || 'm4a').toLowerCase();
  const codecTag = acodec && acodec !== 'none' ? acodec.toUpperCase() : ext.toUpperCase();
  const options: QualityOption[] = [
    {
      id: 'audio:original',
      label: `Original audio (${codecTag})`,
      kind: 'audio',
      format: ext,
      acodec: acodec || undefined,
      filesize: size ?? null,
      isOriginal: true,
      detail: 'No re-encoding',
    },
    {
      id: 'audio:mp3',
      label: 'MP3 (320 kbps)',
      kind: 'audio',
      format: 'mp3',
      isConversion: true,
      detail: 'Converted via FFmpeg',
    },
    {
      id: 'audio:m4a',
      label: 'M4A (AAC 256 kbps)',
      kind: 'audio',
      format: 'm4a',
      isConversion: true,
      detail: 'Converted via FFmpeg',
    },
    {
      id: 'audio:wav',
      label: 'WAV (Lossless PCM)',
      kind: 'audio',
      format: 'wav',
      isConversion: true,
      detail: 'Converted via FFmpeg',
    },
    {
      id: 'audio:aac',
      label: 'AAC (256 kbps)',
      kind: 'audio',
      format: 'aac',
      isConversion: true,
      detail: 'Converted via FFmpeg',
    },
    {
      id: 'audio:flac',
      label: 'FLAC (Lossless)',
      kind: 'audio',
      format: 'flac',
      isConversion: true,
      detail: 'Converted via FFmpeg',
    },
  ];
  return options;
}

function pickBestFormat(formats: YtDlpFormat[]): YtDlpFormat | undefined {
  return [...formats].sort((a, b) => {
    const hDiff = (b.height || 0) - (a.height || 0);
    if (hDiff !== 0) return hDiff;
    const fpsDiff = (b.fps || 0) - (a.fps || 0);
    if (fpsDiff !== 0) return fpsDiff;
    return (b.tbr || 0) - (a.tbr || 0);
  })[0];
}

function buildVideoRecord(
  entry: YtDlpInfo,
  platform: PlatformId,
  pageUrl: string,
  playlistIndex: number | null
): Omit<InternalMediaRecord, 'createdAt'> | null {
  const formats = entry.formats || [];
  const videoFormats = formats.filter((f) => f.vcodec && f.vcodec !== 'none');
  const audioFormats = formats.filter((f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none');

  if (!videoFormats.length) return null;

  const bestVideo = pickBestFormat(videoFormats);
  const bestAudio = [...audioFormats].sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0];
  const hasMuxedAudio = videoFormats.some((f) => f.acodec && f.acodec !== 'none');
  const hasAudio = Boolean(bestAudio || hasMuxedAudio);

  const estVideoSize = bestVideo?.filesize ?? bestVideo?.filesize_approx ?? null;
  const estAudioSize = bestAudio?.filesize ?? bestAudio?.filesize_approx ?? null;
  const estTotalSize =
    estVideoSize && estAudioSize && bestVideo?.acodec === 'none'
      ? estVideoSize + estAudioSize
      : estVideoSize;

  const bestHeight = bestVideo?.height || entry.height || null;
  const bestWidth = bestVideo?.width || entry.width || null;
  const bestFps = bestVideo?.fps || entry.fps || null;
  const bestExt = bestVideo?.ext || entry.ext || 'mp4';

  const qualities: QualityOption[] = [
    {
      id: 'original',
      label: bestHeight ? `Original quality (${resolutionLabel(bestHeight)})` : 'Original quality',
      kind: 'video',
      height: bestHeight || undefined,
      width: bestWidth || undefined,
      fps: bestFps || undefined,
      format: bestExt === 'webm' && bestAudio?.ext === 'webm' ? 'webm' : 'mp4',
      vcodec: bestVideo?.vcodec || undefined,
      acodec: bestAudio?.acodec || bestVideo?.acodec || undefined,
      filesize: estTotalSize,
      isOriginal: true,
      detail: 'Preserves source streams',
    },
  ];

  // Collect genuine distinct heights
  const byHeight = new Map<number, YtDlpFormat>();
  for (const f of videoFormats) {
    if (!f.height) continue;
    const existing = byHeight.get(f.height);
    if (!existing || (f.tbr || 0) > (existing.tbr || 0)) {
      byHeight.set(f.height, f);
    }
  }

  const sortedHeights = [...byHeight.keys()].sort((a, b) => b - a);
  const directFormatUrls: Record<string, string> = {};

  for (const h of sortedHeights) {
    const fmt = byHeight.get(h)!;
    const fSize = fmt.filesize ?? fmt.filesize_approx ?? null;
    // Skip duplicating identical label if only one height and already represented? Keep explicit height option if multiple heights exist
    if (sortedHeights.length > 1 || h !== bestHeight) {
      qualities.push({
        id: `h:${h}`,
        label: resolutionLabel(h),
        kind: 'video',
        height: h,
        width: fmt.width || undefined,
        fps: fmt.fps || undefined,
        format: 'mp4',
        vcodec: fmt.vcodec || undefined,
        acodec: bestAudio?.acodec || fmt.acodec || undefined,
        filesize: fSize && estAudioSize && fmt.acodec === 'none' ? fSize + estAudioSize : fSize,
      });
    }
    // If single muxed HTTP format exists for this height, keep direct URL for resumable download
    if (fmt.url && fmt.acodec && fmt.acodec !== 'none' && (!fmt.protocol || fmt.protocol.startsWith('http'))) {
      directFormatUrls[`h:${h}`] = fmt.url;
      if (h === bestHeight) directFormatUrls['original'] = fmt.url;
    }
  }

  if (hasAudio) {
    qualities.push(...buildAudioOptions(bestAudio?.ext || 'm4a', bestAudio?.acodec || bestVideo?.acodec, estAudioSize));
    if (bestAudio?.url && (!bestAudio.protocol || bestAudio.protocol.startsWith('http'))) {
      directFormatUrls['audio:original'] = bestAudio.url;
    }
  }

  const id = crypto.randomUUID();
  const title = sanitizeFilename(entry.title || `${platform} video`, `${platform} video`);

  const item: AnalysedMediaItem = {
    id,
    platform,
    kind: 'video',
    title,
    author: entry.uploader || entry.channel || null,
    sourceUrl: entry.webpage_url || pageUrl,
    thumbUrl: entry.thumbnail ? `/api/preview/${id}` : null,
    duration: entry.duration ?? null,
    width: bestWidth,
    height: bestHeight,
    fps: bestFps,
    format: qualities[0].format || 'mp4',
    vcodec: bestVideo?.vcodec || null,
    acodec: bestAudio?.acodec || bestVideo?.acodec || null,
    filesize: estTotalSize,
    resumable: Boolean(directFormatUrls['original']),
    note:
      bestVideo?.acodec === 'none' && bestAudio
        ? 'Separate video & audio streams will be merged without re-encoding.'
        : null,
    qualities,
  };

  return {
    item,
    pageUrl,
    thumbSourceUrl: entry.thumbnail || undefined,
    playlistIndex,
    directFormatUrls,
    hasAudio,
  };
}

async function probeImageCandidate(
  imgUrl: string,
  platform: PlatformId,
  pageUrl: string,
  titleHint?: string | null
): Promise<Omit<InternalMediaRecord, 'createdAt'> | null> {
  let targetUrl = imgUrl;
  let note: string | null = null;

  // Pinterest original resolution probe
  try {
    const u = new URL(imgUrl);
    if (u.hostname.endsWith('pinimg.com')) {
      const base = imgUrl.replace(/\.com\/[^/]+\//, '.com/originals/').replace(/\.[a-z0-9]+(\?.*)?$/i, '');
      for (const ext of ['jpg', 'png', 'webp', 'gif']) {
        const candidate = `${base}.${ext}`;
        try {
          const {response} = await safeFetch(candidate, {method: 'HEAD', allowCdn: true, timeoutMs: 8000});
          if (response.ok && (response.headers.get('content-type') || '').startsWith('image/')) {
            targetUrl = candidate;
            note = 'Original resolution file from Pinterest.';
            break;
          }
        } catch {
          // Try next extension
        }
      }
      if (!note) {
        note = 'Highest publicly available Pinterest image resolution.';
      }
    }
  } catch {
    return null;
  }

  let contentLength: number | null = null;
  let contentType: string | null = null;
  let resumable = false;

  try {
    const head = await safeFetch(targetUrl, {method: 'HEAD', allowCdn: true, timeoutMs: 10000});
    if (!head.response.ok) return null;
    contentType = head.response.headers.get('content-type');
    if (contentType && !contentType.startsWith('image/')) return null;
    const cl = head.response.headers.get('content-length');
    contentLength = cl ? parseInt(cl, 10) || null : null;
    resumable = (head.response.headers.get('accept-ranges') || '').toLowerCase().includes('bytes');
  } catch {
    // Fallback to small range GET
  }

  // Read first 64KB to detect genuine dimensions & format
  let width: number | null = null;
  let height: number | null = null;
  let format: string | null = null;
  try {
    const probe = await safeFetch(targetUrl, {
      method: 'GET',
      allowCdn: true,
      timeoutMs: 12000,
      headers: {Range: 'bytes=0-65535'},
    });
    if (probe.response.ok) {
      contentType = contentType || probe.response.headers.get('content-type');
      const cr = probe.response.headers.get('content-range');
      if (!contentLength && cr && cr.includes('/')) {
        const totalStr = cr.split('/')[1];
        const parsed = parseInt(totalStr, 10);
        if (!Number.isNaN(parsed)) contentLength = parsed;
      } else if (!contentLength) {
        const cl = probe.response.headers.get('content-length');
        contentLength = cl ? parseInt(cl, 10) || null : null;
      }
      if (probe.response.status === 206 || (probe.response.headers.get('accept-ranges') || '').includes('bytes')) {
        resumable = true;
      }
      const buf = Buffer.from(await probe.response.arrayBuffer());
      const meta = detectImageMetadata(buf, contentType);
      width = meta.width;
      height = meta.height;
      format = meta.format;
    }
  } catch {
    // Non-fatal; we may still have HEAD info
  }

  const ext = format || (contentType?.split('/')[1]?.split(';')[0]?.replace('jpeg', 'jpg') ?? 'jpg');
  const id = crypto.randomUUID();
  const title = sanitizeFilename(titleHint || `${platform} image`, `${platform} image`);

  const qualities: QualityOption[] = [
    {
      id: 'original',
      label: width && height ? `Original image (${width} × ${height})` : 'Original image',
      kind: 'image',
      width: width || undefined,
      height: height || undefined,
      format: ext,
      filesize: contentLength,
      isOriginal: true,
      detail: 'Uncompressed original',
    },
  ];

  return {
    item: {
      id,
      platform,
      kind: 'image',
      title,
      sourceUrl: pageUrl,
      thumbUrl: `/api/preview/${id}`,
      width,
      height,
      format: ext,
      filesize: contentLength,
      resumable,
      note,
      qualities,
    },
    pageUrl,
    directMediaUrl: targetUrl,
    thumbSourceUrl: targetUrl,
  };
}

function collectJsonLdMedia(rawJson: string): {images: string[]; videos: string[]; title?: string} {
  const images: string[] = [];
  const videos: string[] = [];
  let title: string | undefined;

  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (!title && typeof obj.name === 'string') title = obj.name;
    if (!title && typeof obj.headline === 'string') title = obj.headline;

    if (typeof obj.contentUrl === 'string' && obj.contentUrl.startsWith('https://')) {
      const typeStr = String(obj['@type'] || '').toLowerCase();
      if (typeStr.includes('video')) videos.push(obj.contentUrl);
      else images.push(obj.contentUrl);
    }
    if (typeof obj.image === 'string' && obj.image.startsWith('https://')) {
      images.push(obj.image);
    } else if (Array.isArray(obj.image)) {
      for (const im of obj.image) {
        if (typeof im === 'string' && im.startsWith('https://')) images.push(im);
        else visit(im);
      }
    } else if (obj.image && typeof obj.image === 'object') {
      const url = (obj.image as Record<string, unknown>).url;
      if (typeof url === 'string' && url.startsWith('https://')) images.push(url);
    }
    if (typeof obj.url === 'string' && obj.url.startsWith('https://') && /\.(jpe?g|png|webp|gif)(\?|$)/i.test(obj.url)) {
      images.push(obj.url);
    }
    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') visit(val);
    }
  };

  try {
    visit(JSON.parse(rawJson));
  } catch {
    // ignore malformed JSON-LD
  }
  return {images, videos, title};
}

async function extractFromPageHtml(url: string, platform: PlatformId): Promise<{records: Array<Omit<InternalMediaRecord, 'createdAt'>>; blockedReason?: string}> {
  const {response, finalUrl} = await safeFetch(url, {timeoutMs: 20000});

  if (response.status === 429) {
    return {records: [], blockedReason: 'rate_limit'};
  }
  if (response.status === 404) {
    return {records: [], blockedReason: 'not_found'};
  }
  if (finalUrl.includes('/login') || finalUrl.includes('accounts/login')) {
    return {records: [], blockedReason: 'login_required'};
  }

  const html = await response.text();
  if (!html) return {records: []};

  const lower = html.toLowerCase();
  if (
    (lower.includes('log in to facebook') || lower.includes('login • instagram') || lower.includes('accounts/login')) &&
    !lower.includes('og:image') &&
    !lower.includes('og:video')
  ) {
    return {records: [], blockedReason: 'login_required'};
  }

  const $ = cheerio.load(html);
  const ogTitle =
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('title').text() ||
    null;

  const ogVideo = $('meta[property="og:video"]').attr('content') || $('meta[property="og:video:secure_url"]').attr('content');
  const ogImage = $('meta[property="og:image"]').attr('content') || $('meta[name="twitter:image"]').attr('content');

  const imageCandidates = new Set<string>();
  const videoCandidates = new Set<string>();

  if (ogVideo && ogVideo.startsWith('https://')) videoCandidates.add(ogVideo);
  if (ogImage && ogImage.startsWith('https://')) imageCandidates.add(ogImage);

  let jsonLdTitle: string | undefined;
  $('script[type="application/ld+json"]').each((_, el) => {
    const parsed = collectJsonLdMedia($(el).text());
    if (!jsonLdTitle && parsed.title) jsonLdTitle = parsed.title;
    parsed.videos.forEach((v) => videoCandidates.add(v));
    parsed.images.forEach((i) => imageCandidates.add(i));
  });

  // Pinterest pin image fallback in page markup
  if (platform === 'pinterest') {
    const pinMatches = html.match(/https:\/\/i\.pinimg\.com\/(?:originals|736x|564x)\/[a-zA-Z0-9/_-]+\.(?:jpg|jpeg|png|webp|gif)/g) || [];
    for (const m of pinMatches.slice(0, 6)) {
      imageCandidates.add(m);
    }
  }

  const records: Array<Omit<InternalMediaRecord, 'createdAt'>> = [];
  const titleBase = jsonLdTitle || ogTitle;

  for (const vUrl of [...videoCandidates].slice(0, 5)) {
    try {
      const directRec = await probeDirectMediaUrl(vUrl, platform, finalUrl, titleBase, ogImage || undefined);
      if (directRec) records.push(directRec);
    } catch {
      // skip inaccessible candidate
    }
  }

  // Filter out generic platform logo placeholders if a real image exists
  const filteredImages = [...imageCandidates].filter(
    (u) => !u.includes('static.cdninstagram.com/rsrc.php') && !u.includes('static.xx.fbcdn.net/rsrc.php')
  );

  for (const imgUrl of filteredImages.slice(0, 12)) {
    // Avoid adding thumbnail duplicate if we already got a video from og:video
    if (records.length > 0 && imgUrl === ogImage) continue;
    try {
      const imgRec = await probeImageCandidate(imgUrl, platform, finalUrl, titleBase);
      if (imgRec) records.push(imgRec);
    } catch {
      // skip
    }
  }

  return {records};
}

async function probeDirectMediaUrl(
  mediaUrl: string,
  platform: PlatformId,
  pageUrl: string,
  titleHint?: string | null,
  thumbUrl?: string
): Promise<Omit<InternalMediaRecord, 'createdAt'> | null> {
  const head = await safeFetch(mediaUrl, {method: 'HEAD', allowCdn: true, allowDirectMedia: true, timeoutMs: 12000});
  let contentType = (head.response.headers.get('content-type') || '').toLowerCase();
  let contentLengthStr = head.response.headers.get('content-length');
  let acceptRanges = (head.response.headers.get('accept-ranges') || '').toLowerCase();

  if (head.response.status === 405 || !contentType) {
    const probe = await safeFetch(mediaUrl, {
      method: 'GET',
      allowCdn: true,
      allowDirectMedia: true,
      timeoutMs: 12000,
      headers: {Range: 'bytes=0-1023'},
    });
    contentType = (probe.response.headers.get('content-type') || '').toLowerCase();
    acceptRanges = (probe.response.headers.get('accept-ranges') || '').toLowerCase();
    const cr = probe.response.headers.get('content-range');
    if (cr && cr.includes('/')) contentLengthStr = cr.split('/')[1];
    else if (!contentLengthStr) contentLengthStr = probe.response.headers.get('content-length');
  }

  const contentLength = contentLengthStr ? parseInt(contentLengthStr, 10) || null : null;
  const resumable = acceptRanges.includes('bytes');

  if (contentType.startsWith('image/')) {
    const imgBase = path.basename(new URL(mediaUrl).pathname).replace(/\.[a-z0-9]+$/i, '');
    return probeImageCandidate(mediaUrl, platform, pageUrl, titleHint || imgBase || undefined);
  }

  const isVideo = contentType.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv)(\?|$)/i.test(mediaUrl);
  const isAudio = contentType.startsWith('audio/') || /\.(mp3|m4a|wav|aac|flac|ogg|opus)(\?|$)/i.test(mediaUrl);
  if (!isVideo && !isAudio) return null;

  const probe = await probeMediaWithFfprobe(mediaUrl);
  const urlPath = new URL(mediaUrl).pathname;
  const baseName = path.basename(urlPath).replace(/\.[a-z0-9]+$/i, '') || `${platform} media`;
  const title = sanitizeFilename(titleHint || baseName, baseName);
  const extFromUrl = path.extname(urlPath).replace('.', '').toLowerCase();

  if (isAudio && !probe?.width) {
    const ext = extFromUrl || contentType.split('/')[1]?.split(';')[0] || 'm4a';
    const id = crypto.randomUUID();
    const qualities = buildAudioOptions(ext, probe?.acodec, contentLength);
    return {
      item: {
        id,
        platform,
        kind: 'audio',
        title,
        sourceUrl: pageUrl,
        thumbUrl: thumbUrl ? `/api/preview/${id}` : null,
        duration: probe?.duration ?? null,
        format: ext,
        acodec: probe?.acodec ?? null,
        filesize: contentLength,
        resumable,
        qualities,
      },
      pageUrl,
      directMediaUrl: mediaUrl,
      thumbSourceUrl: thumbUrl,
      hasAudio: true,
    };
  }

  const ext = extFromUrl || (contentType.includes('webm') ? 'webm' : 'mp4');
  const id = crypto.randomUUID();
  const qualities: QualityOption[] = [
    {
      id: 'original',
      label: probe?.height ? `Original quality (${resolutionLabel(probe.height)})` : 'Original quality',
      kind: 'video',
      width: probe?.width ?? undefined,
      height: probe?.height ?? undefined,
      fps: probe?.fps ?? undefined,
      format: ext,
      vcodec: probe?.vcodec ?? undefined,
      acodec: probe?.acodec ?? undefined,
      filesize: contentLength,
      isOriginal: true,
      detail: 'Direct original file',
    },
  ];
  if (probe?.acodec) {
    qualities.push(...buildAudioOptions(ext === 'webm' ? 'opus' : 'm4a', probe.acodec, null));
  }

  return {
    item: {
      id,
      platform,
      kind: 'video',
      title,
      sourceUrl: pageUrl,
      thumbUrl: thumbUrl ? `/api/preview/${id}` : null,
      duration: probe?.duration ?? null,
      width: probe?.width ?? null,
      height: probe?.height ?? null,
      fps: probe?.fps ?? null,
      format: ext,
      vcodec: probe?.vcodec ?? null,
      acodec: probe?.acodec ?? null,
      filesize: contentLength,
      resumable,
      qualities,
    },
    pageUrl,
    directMediaUrl: mediaUrl,
    thumbSourceUrl: thumbUrl,
    hasAudio: Boolean(probe?.acodec),
  };
}

export async function analyseMediaUrl(rawUrl: string): Promise<AnalyseResponse> {
  const validated = await validatePublicUrl(rawUrl, {allowDirectMedia: true});
  let targetUrl = validated.url.toString();
  let platform: PlatformId = validated.platform;

  // Resolve shortlinks safely (pin.it, fb.watch, l.facebook.com)
  const host = validated.url.hostname.toLowerCase();
  if (host === 'pin.it' || host === 'fb.watch' || host === 'l.facebook.com') {
    const resolved = await safeFetch(targetUrl, {method: 'GET', timeoutMs: 15000});
    targetUrl = resolved.finalUrl;
    platform = resolved.platform;
  }

  if (platform === 'direct') {
    const rec = await probeDirectMediaUrl(targetUrl, 'direct', targetUrl);
    if (!rec) {
      throw new ValidationError(
        'That link does not point to a supported Facebook, Instagram, or Pinterest post, or a direct video, image, or audio file.',
        422
      );
    }
    return {
      platform: 'direct',
      canonicalUrl: targetUrl,
      items: [storeItem(rec)],
    };
  }

  // Primary extraction via yt-dlp for supported social platforms
  let ytdlpError = '';
  const records: Array<Omit<InternalMediaRecord, 'createdAt'>> = [];
  const extractors = ['facebook.*', 'instagram.*', 'pinterest.*'];

  try {
    const info = await probeWithYtDlp(targetUrl, extractors);
    const entries = info.entries?.length ? info.entries.filter(Boolean) : [info];
    entries.forEach((entry, idx) => {
      const rec = buildVideoRecord(entry, platform, targetUrl, info.entries?.length ? idx + 1 : null);
      if (rec) records.push(rec);
    });
  } catch (err) {
    ytdlpError = err instanceof Error ? err.message : String(err);
  }

  // Fallback / image extraction via page HTML + OpenGraph + JSON-LD + Pinterest original probe
  let blockedReason: string | undefined;
  if (!records.length) {
    const htmlResult = await extractFromPageHtml(targetUrl, platform);
    records.push(...htmlResult.records);
    blockedReason = htmlResult.blockedReason;
  }

  if (!records.length) {
    const low = ytdlpError.toLowerCase();
    if (blockedReason === 'login_required' || low.includes('login') || low.includes('private') || low.includes('cookies')) {
      throw new ValidationError(
        'This post requires a platform login or belongs to a private account. VELORA only accesses publicly available media and does not collect account credentials.',
        422
      );
    }
    if (blockedReason === 'rate_limit' || low.includes('429') || low.includes('rate')) {
      throw new ValidationError(
        'The source platform is temporarily rate-limiting requests from this server. Please wait a moment and try again.',
        429
      );
    }
    if (blockedReason === 'not_found' || low.includes('not available') || low.includes('404')) {
      throw new ValidationError(
        'This post could not be found. It may have been deleted, expired, or removed by the creator.',
        404
      );
    }
    throw new ValidationError(
      'No publicly downloadable media was found at this link. The post may be private, region-restricted, DRM-protected, or require signing in on the source platform.',
      422
    );
  }

  return {
    platform,
    canonicalUrl: targetUrl,
    items: records.map(storeItem),
  };
}
