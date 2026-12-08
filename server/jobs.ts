import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {DownloadJob} from '../src/types/velora.ts';
import {getStoredItem, type InternalMediaRecord} from './extractor.ts';
import {safeFetch, safePath, sanitizeFilename, ValidationError} from './security.ts';
import {convertAudioWithFfmpeg, runYtDlpDownload} from './ytdlp.ts';

const TEMP_ROOT = path.join(os.tmpdir(), 'velora-jobs');
const JOB_TTL_MS = 60 * 60 * 1000;

interface InternalJobRecord {
  job: DownloadJob;
  itemRecord: InternalMediaRecord;
  folder: string;
  partPath: string;
  finalPath?: string;
  abortController?: AbortController;
}

const JOBS = new Map<string, InternalJobRecord>();

async function ensureTempRoot(): Promise<void> {
  await fsp.mkdir(TEMP_ROOT, {recursive: true});
}

async function cleanupExpiredJobs(): Promise<void> {
  const now = Date.now();
  for (const [id, rec] of JOBS.entries()) {
    if (
      rec.job.status !== 'downloading' &&
      rec.job.status !== 'merging' &&
      rec.job.status !== 'converting' &&
      now - rec.job.createdAt > JOB_TTL_MS
    ) {
      JOBS.delete(id);
      await fsp.rm(rec.folder, {recursive: true, force: true}).catch(() => {});
    }
  }
}

export function listJobs(): DownloadJob[] {
  return [...JOBS.values()]
    .map((r) => r.job)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function getJob(jobId: string): DownloadJob | undefined {
  return JOBS.get(jobId)?.job;
}

export function getJobFile(jobId: string): {filePath: string; filename: string; mimeType: string} | null {
  const rec = JOBS.get(jobId);
  if (!rec || rec.job.status !== 'ready' || !rec.finalPath) return null;
  const resolved = safePath(rec.folder, path.basename(rec.finalPath));
  if (!fs.existsSync(resolved)) return null;
  return {
    filePath: resolved,
    filename: rec.job.filename,
    mimeType: guessMimeType(rec.job.format),
  };
}

function guessMimeType(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mkv':
      return 'video/x-matroska';
    case 'mov':
      return 'video/quicktime';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'wav':
      return 'audio/wav';
    case 'flac':
      return 'audio/flac';
    case 'opus':
    case 'ogg':
      return 'audio/ogg';
    default:
      return 'application/octet-stream';
  }
}

async function downloadWithRangeSupport(
  sourceUrl: string,
  rec: InternalJobRecord,
  destPath: string
): Promise<void> {
  const controller = new AbortController();
  rec.abortController = controller;

  let existingBytes = 0;
  try {
    const st = await fsp.stat(rec.partPath);
    existingBytes = st.size;
  } catch {
    existingBytes = 0;
  }

  const headers: Record<string, string> = {};
  if (existingBytes > 0 && rec.job.resumable) {
    headers['Range'] = `bytes=${existingBytes}-`;
  } else if (existingBytes > 0) {
    await fsp.rm(rec.partPath, {force: true}).catch(() => {});
    existingBytes = 0;
  }

  const {response} = await safeFetch(sourceUrl, {
    allowCdn: true,
    allowDirectMedia: true,
    timeoutMs: 60000,
    signal: controller.signal,
    headers,
  });

  if (response.status === 416 && existingBytes > 0) {
    // Already complete
    await fsp.rename(rec.partPath, destPath);
    rec.job.downloadedBytes = existingBytes;
    rec.job.totalBytes = existingBytes;
    return;
  }

  if (!response.ok) {
    throw new Error(`Source server returned HTTP ${response.status}`);
  }

  const isPartial = response.status === 206;
  if (!isPartial && existingBytes > 0) {
    // Server ignored Range; restart from 0
    await fsp.rm(rec.partPath, {force: true}).catch(() => {});
    existingBytes = 0;
  }

  const acceptRanges = (response.headers.get('accept-ranges') || '').toLowerCase();
  if (isPartial || acceptRanges.includes('bytes')) {
    rec.job.resumable = true;
  }

  const cl = response.headers.get('content-length');
  const chunkTotal = cl ? parseInt(cl, 10) : null;
  if (chunkTotal && !Number.isNaN(chunkTotal)) {
    rec.job.totalBytes = existingBytes + chunkTotal;
  }

  rec.job.downloadedBytes = existingBytes;

  if (!response.body) {
    throw new Error('Empty response body from media source.');
  }

  const writeStream = fs.createWriteStream(rec.partPath, {flags: isPartial ? 'a' : 'w'});
  const reader = response.body.getReader();

  let lastTick = Date.now();
  let bytesSinceTick = 0;

  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (value) {
        const canContinue = writeStream.write(value);
        if (!canContinue) {
          await new Promise<void>((res) => writeStream.once('drain', () => res()));
        }
        rec.job.downloadedBytes += value.byteLength;
        bytesSinceTick += value.byteLength;

        const now = Date.now();
        const elapsed = (now - lastTick) / 1000;
        if (elapsed >= 0.4) {
          const speed = Math.round(bytesSinceTick / elapsed);
          rec.job.speedBps = speed;
          if (rec.job.totalBytes && speed > 0) {
            rec.job.etaSeconds = Math.max(0, Math.round((rec.job.totalBytes - rec.job.downloadedBytes) / speed));
          }
          lastTick = now;
          bytesSinceTick = 0;
        }
      }
    }
  } finally {
    await new Promise<void>((res, rej) => {
      writeStream.end((err?: Error | null) => (err ? rej(err) : res()));
    });
  }

  await fsp.rename(rec.partPath, destPath);
}

async function executeJob(rec: InternalJobRecord): Promise<void> {
  const {job, itemRecord} = rec;
  const choice = itemRecord.item.qualities.find((q) => q.id === job.choiceId) || itemRecord.item.qualities[0];
  const controller = new AbortController();
  rec.abortController = controller;

  try {
    job.status = 'downloading';
    job.error = undefined;
    job.speedBps = null;
    job.etaSeconds = null;

    const targetExt = choice.format || itemRecord.item.format || (itemRecord.item.kind === 'image' ? 'jpg' : 'mp4');
    const cleanBase = sanitizeFilename(itemRecord.item.title, 'velora-media');
    const finalFile = safePath(rec.folder, `${cleanBase}.${targetExt}`);

    // Case 1: Direct HTTP URL (images, direct media, or muxed format URL) and NOT needing audio transcode
    const directUrl =
      itemRecord.directMediaUrl ||
      (itemRecord.directFormatUrls ? itemRecord.directFormatUrls[choice.id] : undefined);

    if (directUrl && !choice.isConversion) {
      await downloadWithRangeSupport(directUrl, rec, finalFile);
      const stat = await fsp.stat(finalFile);
      job.downloadedBytes = stat.size;
      job.totalBytes = stat.size;
      job.filename = path.basename(finalFile);
      job.format = targetExt;
      job.status = 'ready';
      job.completedAt = Date.now();
      job.speedBps = null;
      job.etaSeconds = 0;
      rec.finalPath = finalFile;
      return;
    }

    // Case 2: Direct media file that needs explicit audio format conversion
    if (itemRecord.directMediaUrl && choice.isConversion) {
      const rawPath = safePath(rec.folder, `source-raw.${itemRecord.item.format || 'mp4'}`);
      await downloadWithRangeSupport(itemRecord.directMediaUrl, rec, rawPath);
      job.status = 'converting';
      job.speedBps = null;
      job.etaSeconds = null;
      await convertAudioWithFfmpeg(rawPath, finalFile, targetExt, controller.signal);
      await fsp.rm(rawPath, {force: true}).catch(() => {});
      const stat = await fsp.stat(finalFile);
      job.downloadedBytes = stat.size;
      job.totalBytes = stat.size;
      job.filename = path.basename(finalFile);
      job.format = targetExt;
      job.status = 'ready';
      job.completedAt = Date.now();
      rec.finalPath = finalFile;
      return;
    }

    // Case 3: Platform media via yt-dlp (lossless stream copy merging or audio extraction)
    const isAudioRequest = choice.id.startsWith('audio:');
    let fmtSelector = 'bv*+ba/b';
    if (choice.id === 'audio:original' || choice.isConversion) {
      fmtSelector = 'ba/b';
    } else if (choice.id.startsWith('h:')) {
      const h = choice.id.slice(2);
      fmtSelector = `bv*[height=${h}]+ba/b[height=${h}]/bv*[height<=${h}]+ba/b[height<=${h}]`;
    }

    const outTemplate = safePath(rec.folder, `${cleanBase}.%(ext)s`);
    const ytdlpArgs: string[] = [
      '--no-warnings',
      '--continue',
      '--allowed-extractors',
      'facebook.*,instagram.*,pinterest.*',
      '-f',
      fmtSelector,
      '-o',
      outTemplate,
    ];

    if (itemRecord.playlistIndex) {
      ytdlpArgs.push('--playlist-items', String(itemRecord.playlistIndex));
    } else {
      ytdlpArgs.push('--no-playlist');
    }

    if (!isAudioRequest) {
      ytdlpArgs.push('--merge-output-format', 'mp4/mkv', '--postprocessor-args', 'Merger:-c copy');
    }

    ytdlpArgs.push('--', itemRecord.pageUrl);

    await runYtDlpDownload(
      ytdlpArgs,
      (p) => {
        if (p.phase === 'merging') {
          job.status = 'merging';
          job.speedBps = null;
          job.etaSeconds = null;
        } else {
          job.status = 'downloading';
          if (p.downloadedBytes) job.downloadedBytes = p.downloadedBytes;
          if (p.totalBytes) job.totalBytes = p.totalBytes;
          job.speedBps = p.speedBps;
          job.etaSeconds = p.etaSeconds;
        }
      },
      controller.signal
    );

    const files = (await fsp.readdir(rec.folder)).filter(
      (name) => !name.endsWith('.part') && !name.endsWith('.ytdl') && !name.startsWith('source-raw')
    );
    if (!files.length) {
      throw new Error('Download completed but no media file was produced.');
    }

    let producedPath = safePath(rec.folder, files[0]);

    if (choice.isConversion) {
      job.status = 'converting';
      job.speedBps = null;
      job.etaSeconds = null;
      await convertAudioWithFfmpeg(producedPath, finalFile, targetExt, controller.signal);
      if (producedPath !== finalFile) {
        await fsp.rm(producedPath, {force: true}).catch(() => {});
      }
      producedPath = finalFile;
    }

    const stat = await fsp.stat(producedPath);
    const actualExt = path.extname(producedPath).replace('.', '').toLowerCase() || targetExt;

    job.downloadedBytes = stat.size;
    job.totalBytes = stat.size;
    job.filename = path.basename(producedPath);
    job.format = actualExt;
    job.status = 'ready';
    job.completedAt = Date.now();
    job.speedBps = null;
    job.etaSeconds = 0;
    rec.finalPath = producedPath;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'ABORTED' || controller.signal.aborted) {
      // Status already set to 'paused' or 'cancelled' by caller
      if (job.status !== 'paused' && job.status !== 'cancelled') {
        job.status = 'cancelled';
      }
      return;
    }
    job.status = 'failed';
    job.speedBps = null;
    job.etaSeconds = null;
    job.error = msg.includes('429')
      ? 'Platform rate limit reached while downloading. Wait briefly and retry.'
      : 'Download interrupted or rejected by the source host. Try analysing the link again.';
  }
}

export async function createDownloadJob(itemId: string, choiceId: string, customFilename?: string): Promise<DownloadJob> {
  await ensureTempRoot();
  await cleanupExpiredJobs();

  const itemRecord = getStoredItem(itemId);
  if (!itemRecord) {
    throw new ValidationError('This analysed link has expired. Please analyse the link again.', 404);
  }

  const choice =
    itemRecord.item.qualities.find((q) => q.id === choiceId) || itemRecord.item.qualities[0];

  const id = crypto.randomUUID();
  const folder = safePath(TEMP_ROOT, id);
  await fsp.mkdir(folder, {recursive: true});

  const ext = choice.format || itemRecord.item.format || 'mp4';
  const baseName = sanitizeFilename(customFilename || itemRecord.item.title, 'velora-media');
  const partPath = safePath(folder, `${baseName}.${ext}.part`);

  const directUrl =
    itemRecord.directMediaUrl ||
    (itemRecord.directFormatUrls ? itemRecord.directFormatUrls[choice.id] : undefined);

  const job: DownloadJob = {
    id,
    itemId,
    title: itemRecord.item.title,
    platform: itemRecord.item.platform,
    kind: choice.kind,
    choiceId: choice.id,
    choiceLabel: choice.label,
    filename: `${baseName}.${ext}`,
    format: ext,
    status: 'queued',
    downloadedBytes: 0,
    totalBytes: choice.filesize ?? itemRecord.item.filesize ?? null,
    speedBps: null,
    etaSeconds: null,
    resumable: Boolean(directUrl && !choice.isConversion && (itemRecord.item.resumable ?? true)),
    createdAt: Date.now(),
    thumbUrl: itemRecord.item.thumbUrl,
    width: choice.width ?? itemRecord.item.width ?? null,
    height: choice.height ?? itemRecord.item.height ?? null,
    duration: itemRecord.item.duration ?? null,
  };

  const rec: InternalJobRecord = {
    job,
    itemRecord,
    folder,
    partPath,
  };

  JOBS.set(id, rec);
  void executeJob(rec);
  return job;
}

export async function pauseDownloadJob(jobId: string): Promise<DownloadJob> {
  const rec = JOBS.get(jobId);
  if (!rec) throw new ValidationError('Download job not found.', 404);
  if (rec.job.status !== 'downloading' && rec.job.status !== 'queued') {
    return rec.job;
  }
  rec.job.status = 'paused';
  rec.job.speedBps = null;
  rec.job.etaSeconds = null;
  rec.abortController?.abort();
  return rec.job;
}

export async function resumeDownloadJob(jobId: string): Promise<DownloadJob> {
  const rec = JOBS.get(jobId);
  if (!rec) throw new ValidationError('Download job not found.', 404);
  if (rec.job.status !== 'paused' && rec.job.status !== 'failed') {
    return rec.job;
  }
  void executeJob(rec);
  return rec.job;
}

export async function cancelDownloadJob(jobId: string): Promise<DownloadJob> {
  const rec = JOBS.get(jobId);
  if (!rec) throw new ValidationError('Download job not found.', 404);
  rec.job.status = 'cancelled';
  rec.job.speedBps = null;
  rec.job.etaSeconds = null;
  rec.abortController?.abort();
  await fsp.rm(rec.folder, {recursive: true, force: true}).catch(() => {});
  return rec.job;
}

export async function retryDownloadJob(jobId: string): Promise<DownloadJob> {
  const rec = JOBS.get(jobId);
  if (!rec) throw new ValidationError('Download job not found.', 404);
  await fsp.mkdir(rec.folder, {recursive: true});
  await fsp.rm(rec.partPath, {force: true}).catch(() => {});
  rec.job.downloadedBytes = 0;
  rec.job.error = undefined;
  void executeJob(rec);
  return rec.job;
}
