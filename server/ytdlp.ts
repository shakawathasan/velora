import {execFile, spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {safeFetch} from './security.ts';

const execFileAsync = promisify(execFile);

const BIN_DIR = '/tmp/velora-bin';
const YTDLP_PATH = path.join(BIN_DIR, 'yt-dlp');
const YTDLP_RELEASE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

let ensurePromise: Promise<{cmd: string; prefixArgs: string[]}> | null = null;

async function findExecutable(name: string): Promise<string | null> {
  try {
    const {stdout} = await execFileAsync('which', [name], {timeout: 3000});
    const resolved = stdout.trim();
    return resolved || null;
  } catch {
    return null;
  }
}

export async function ensureYtDlp(): Promise<{cmd: string; prefixArgs: string[]}> {
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    const sysPath = await findExecutable('yt-dlp');
    if (sysPath) {
      return {cmd: sysPath, prefixArgs: []};
    }

    try {
      const stat = await fs.stat(YTDLP_PATH);
      if (stat.size > 100_000) {
        return {cmd: '/usr/bin/python3', prefixArgs: [YTDLP_PATH]};
      }
    } catch {
      // Not downloaded yet
    }

    await fs.mkdir(BIN_DIR, {recursive: true});
    const {response} = await safeFetch(YTDLP_RELEASE_URL, {
      allowDirectMedia: true,
      timeoutMs: 30000,
    });
    if (!response.ok) {
      throw new Error(`Unable to initialize media extractor (HTTP ${response.status}).`);
    }
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length < 100_000) {
      throw new Error('Downloaded extractor binary appears incomplete.');
    }
    await fs.writeFile(YTDLP_PATH, buf, {mode: 0o755});
    return {cmd: '/usr/bin/python3', prefixArgs: [YTDLP_PATH]};
  })();

  try {
    return await ensurePromise;
  } catch (err) {
    ensurePromise = null;
    throw err;
  }
}

export interface YtDlpFormat {
  format_id?: string;
  ext?: string;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  url?: string;
  tbr?: number | null;
  abr?: number | null;
  protocol?: string;
}

export interface YtDlpInfo {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  thumbnail?: string;
  duration?: number | null;
  webpage_url?: string;
  ext?: string;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  formats?: YtDlpFormat[];
  entries?: YtDlpInfo[];
  _type?: string;
}

export async function probeWithYtDlp(url: string, extractors: string[]): Promise<YtDlpInfo> {
  const {cmd, prefixArgs} = await ensureYtDlp();
  const args = [
    ...prefixArgs,
    '--dump-single-json',
    '--no-warnings',
    '--ignore-errors',
    '--playlist-end',
    '15',
    '--socket-timeout',
    '15',
    '--allowed-extractors',
    extractors.join(','),
    '--',
    url,
  ];

  try {
    const {stdout} = await execFileAsync(cmd, args, {
      timeout: 30000,
      maxBuffer: 25 * 1024 * 1024,
    });
    return JSON.parse(stdout) as YtDlpInfo;
  } catch (err: unknown) {
    const e = err as {stderr?: string; stdout?: string; message?: string};
    if (e.stdout && e.stdout.trim().startsWith('{')) {
      try {
        return JSON.parse(e.stdout) as YtDlpInfo;
      } catch {
        // ignore
      }
    }
    const detail = (e.stderr || e.message || 'Extractor error').trim();
    throw new Error(detail);
  }
}

export interface YtDlpProgress {
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  phase?: 'downloading' | 'merging';
}

function parseSizeToken(val: string, unit: string): number {
  const num = parseFloat(val);
  if (Number.isNaN(num)) return 0;
  const u = unit.toLowerCase();
  if (u.startsWith('kib')) return num * 1024;
  if (u.startsWith('mib')) return num * 1024 * 1024;
  if (u.startsWith('gib')) return num * 1024 * 1024 * 1024;
  if (u.startsWith('kb')) return num * 1000;
  if (u.startsWith('mb')) return num * 1000 * 1000;
  if (u.startsWith('gb')) return num * 1000 * 1000 * 1000;
  return num;
}

export function runYtDlpDownload(
  args: string[],
  onProgress: (p: YtDlpProgress) => void,
  signal?: AbortSignal
): Promise<void> {
  return new Promise(async (resolve, reject) => {
    let bin: {cmd: string; prefixArgs: string[]};
    try {
      bin = await ensureYtDlp();
    } catch (err) {
      reject(err);
      return;
    }

    const child = spawn(bin.cmd, [...bin.prefixArgs, '--newline', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      child.kill('SIGTERM');
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, {once: true});
      }
    }

    const handleLine = (line: string) => {
      if (line.includes('[Merger]') || line.includes('Merging formats')) {
        onProgress({downloadedBytes: 0, totalBytes: null, speedBps: null, etaSeconds: null, phase: 'merging'});
        return;
      }
      // Example: [download]  42.5% of ~  14.20MiB at    1.80MiB/s ETA 00:05
      const match = line.match(
        /\[download\]\s+([\d.]+)%\s+of\s+~?\s*([\d.]+)([KMG]?i?B)(?:\s+at\s+([\d.]+)([KMG]?i?B)\/s)?(?:\s+ETA\s+(\d+):(\d+))?/i
      );
      if (match) {
        const pct = parseFloat(match[1]) / 100;
        const total = Math.round(parseSizeToken(match[2], match[3]));
        const done = Math.round(total * pct);
        const speed = match[4] && match[5] ? Math.round(parseSizeToken(match[4], match[5])) : null;
        const eta = match[6] && match[7] ? parseInt(match[6], 10) * 60 + parseInt(match[7], 10) : null;
        onProgress({
          downloadedBytes: done,
          totalBytes: total || null,
          speedBps: speed,
          etaSeconds: eta,
          phase: 'downloading',
        });
      }
    };

    let outBuf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      outBuf += chunk.toString();
      const lines = outBuf.split(/\r?\n/);
      outBuf = lines.pop() || '';
      lines.forEach(handleLine);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (aborted) {
        reject(new Error('ABORTED'));
      } else if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
      }
    });
  });
}

export interface FfprobeSummary {
  width: number | null;
  height: number | null;
  fps: number | null;
  duration: number | null;
  vcodec: string | null;
  acodec: string | null;
  format: string | null;
}

export async function probeMediaWithFfprobe(url: string): Promise<FfprobeSummary | null> {
  try {
    const {stdout} = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', url],
      {timeout: 12000}
    );
    const data = JSON.parse(stdout) as {
      format?: {duration?: string; format_name?: string};
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        avg_frame_rate?: string;
      }>;
    };
    const v = data.streams?.find((s) => s.codec_type === 'video');
    const a = data.streams?.find((s) => s.codec_type === 'audio');
    let fps: number | null = null;
    if (v?.avg_frame_rate && v.avg_frame_rate.includes('/')) {
      const [num, den] = v.avg_frame_rate.split('/').map(Number);
      if (den > 0 && num > 0) fps = Math.round((num / den) * 100) / 100;
    }
    const duration = data.format?.duration ? parseFloat(data.format.duration) : null;
    return {
      width: v?.width ?? null,
      height: v?.height ?? null,
      fps,
      duration: duration && !Number.isNaN(duration) ? duration : null,
      vcodec: v?.codec_name ?? null,
      acodec: a?.codec_name ?? null,
      format: data.format?.format_name?.split(',')[0] ?? null,
    };
  } catch {
    return null;
  }
}

export async function convertAudioWithFfmpeg(
  inputPath: string,
  outputPath: string,
  targetFormat: string,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    const args: string[] = ['-y', '-i', inputPath, '-vn'];
    if (targetFormat === 'mp3') {
      args.push('-c:a', 'libmp3lame', '-b:a', '320k');
    } else if (targetFormat === 'wav') {
      args.push('-c:a', 'pcm_s16le');
    } else if (targetFormat === 'flac') {
      args.push('-c:a', 'flac');
    } else if (targetFormat === 'aac') {
      args.push('-c:a', 'aac', '-b:a', '256k', '-f', 'adts');
    } else if (targetFormat === 'm4a') {
      args.push('-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart');
    }
    args.push(outputPath);

    const child = spawn('ffmpeg', args, {stdio: ['ignore', 'ignore', 'pipe']});
    let stderr = '';
    const onAbort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', onAbort, {once: true});

    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString();
    });
    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
    });
  });
}
