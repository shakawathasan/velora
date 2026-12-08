import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import {analyseMediaUrl, getStoredItem} from './server/extractor.ts';
import {
  cancelDownloadJob,
  createDownloadJob,
  getJob,
  getJobFile,
  listJobs,
  pauseDownloadJob,
  resumeDownloadJob,
  retryDownloadJob,
} from './server/jobs.ts';
import {safeFetch, ValidationError} from './server/security.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || '3000', 10);

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({limit: '1mb'}));

  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Analyse a submitted URL
  app.post('/api/analyse', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    if (!rawUrl.trim()) {
      res.status(400).json({error: 'Please paste a Facebook, Instagram, Pinterest, or direct media link.'});
      return;
    }
    try {
      const result = await analyseMediaUrl(rawUrl);
      res.json(result);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.status).json({error: err.message});
        return;
      }
      const message = err instanceof Error ? err.message : 'Unable to analyse that link right now.';
      res.status(502).json({error: message});
    }
  });

  // Safe thumbnail/preview image proxy for analysed items
  app.get('/api/preview/:itemId', async (req, res) => {
    const item = getStoredItem(req.params.itemId);
    const src = item?.thumbSourceUrl;
    if (!src) {
      res.status(404).end();
      return;
    }
    try {
      const {response} = await safeFetch(src, {allowCdn: true, allowDirectMedia: true, timeoutMs: 15000});
      if (!response.ok || !response.body) {
        res.status(404).end();
        return;
      }
      const ct = response.headers.get('content-type') || 'image/jpeg';
      if (!ct.startsWith('image/') && !ct.startsWith('video/')) {
        res.status(415).end();
        return;
      }
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'private, max-age=1800');
      const cl = response.headers.get('content-length');
      if (cl) res.setHeader('Content-Length', cl);
      Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
    } catch {
      res.status(502).end();
    }
  });

  // Create download job
  app.post('/api/jobs', async (req, res) => {
    const itemId = typeof req.body?.itemId === 'string' ? req.body.itemId : '';
    const choiceId = typeof req.body?.choiceId === 'string' ? req.body.choiceId : 'original';
    const customFilename = typeof req.body?.filename === 'string' ? req.body.filename : undefined;
    if (!itemId) {
      res.status(400).json({error: 'Missing media item identifier.'});
      return;
    }
    try {
      const job = await createDownloadJob(itemId, choiceId, customFilename);
      res.status(201).json(job);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.status).json({error: err.message});
        return;
      }
      res.status(500).json({error: 'Could not start download job.'});
    }
  });

  // List jobs
  app.get('/api/jobs', (_req, res) => {
    res.json({jobs: listJobs()});
  });

  // Get single job status
  app.get('/api/jobs/:id', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) {
      res.status(404).json({error: 'Download job not found or expired.'});
      return;
    }
    res.json(job);
  });

  // Pause, resume, cancel, retry
  app.post('/api/jobs/:id/pause', async (req, res) => {
    try {
      res.json(await pauseDownloadJob(req.params.id));
    } catch (err) {
      const status = err instanceof ValidationError ? err.status : 500;
      res.status(status).json({error: err instanceof Error ? err.message : 'Unable to pause.'});
    }
  });

  app.post('/api/jobs/:id/resume', async (req, res) => {
    try {
      res.json(await resumeDownloadJob(req.params.id));
    } catch (err) {
      const status = err instanceof ValidationError ? err.status : 500;
      res.status(status).json({error: err instanceof Error ? err.message : 'Unable to resume.'});
    }
  });

  app.post('/api/jobs/:id/cancel', async (req, res) => {
    try {
      res.json(await cancelDownloadJob(req.params.id));
    } catch (err) {
      const status = err instanceof ValidationError ? err.status : 500;
      res.status(status).json({error: err instanceof Error ? err.message : 'Unable to cancel.'});
    }
  });

  app.post('/api/jobs/:id/retry', async (req, res) => {
    try {
      res.json(await retryDownloadJob(req.params.id));
    } catch (err) {
      const status = err instanceof ValidationError ? err.status : 500;
      res.status(status).json({error: err instanceof Error ? err.message : 'Unable to retry.'});
    }
  });

  // Serve completed file with HTTP Range support (for both browser download & inline playback)
  app.get('/api/files/:id', async (req, res) => {
    const info = getJobFile(req.params.id);
    if (!info) {
      res.status(404).json({error: 'Downloaded file has expired. Please download it again.'});
      return;
    }

    const stat = await fs.promises.stat(info.filePath);
    const total = stat.size;
    const inline = req.query.inline === '1';
    const encodedName = encodeURIComponent(info.filename);
    const asciiName = info.filename.replace(/[^\x20-\x7e"]/g, '_');

    res.setHeader('Content-Type', info.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`
    );

    const range = req.headers.range;
    if (range) {
      const match = range.match(/bytes=(\d*)-(\d*)/);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
        if (start >= total || end < start) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(info.filePath, {start, end}).pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', String(total));
    fs.createReadStream(info.filePath).pipe(res);
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VELORA server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VELORA server:', err);
  process.exit(1);
});
