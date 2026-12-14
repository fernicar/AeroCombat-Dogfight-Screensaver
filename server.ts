import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  RADIO_CATALOG,
  RADIO_CATALOG_BY_ID,
  RadioClipDefinition,
} from './src/audio/radioCatalog.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DIR = path.resolve(__dirname, 'public');
const COMM_DIR = path.resolve(PUBLIC_DIR, 'comm');
const DNM_DIR = path.resolve(PUBLIC_DIR, 'dnm');
const DECAL_DIR = path.resolve(PUBLIC_DIR, 'decal');
const DIST_DIR = path.resolve(__dirname, 'dist');
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Dedicated module-scope v1beta TTS client per @google/genai >= 3.0 requirements
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const inFlightGenerations = new Map<string, Promise<{ sizeBytes: number }>>();

function resolveConfinedCommPath(filename: string): string {
  const safeName = path.basename(filename);
  const resolved = path.resolve(COMM_DIR, safeName);
  if (!resolved.startsWith(COMM_DIR + path.sep)) {
    throw new Error('Invalid clip path');
  }
  return resolved;
}

async function ensureCommDir(): Promise<void> {
  await fs.mkdir(COMM_DIR, { recursive: true });
}

async function getClipFileStats(filename: string): Promise<{ exists: boolean; sizeBytes: number }> {
  try {
    const filePath = resolveConfinedCommPath(filename);
    const stat = await fs.stat(filePath);
    if (stat.isFile() && stat.size > 44) {
      return { exists: true, sizeBytes: stat.size };
    }
    return { exists: false, sizeBytes: 0 };
  } catch {
    return { exists: false, sizeBytes: 0 };
  }
}

async function generateClipToDisk(
  clip: RadioClipDefinition,
  force: boolean
): Promise<{ sizeBytes: number; cached: boolean }> {
  await ensureCommDir();
  const existing = await getClipFileStats(clip.filename);
  if (existing.exists && !force) {
    return { sizeBytes: existing.sizeBytes, cached: true };
  }

  const pending = inFlightGenerations.get(clip.id);
  if (pending) {
    const res = await pending;
    return { sizeBytes: res.sizeBytes, cached: false };
  }

  const job = (async () => {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY is not configured on the server.');
    }

    const candidateModels = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;
    let lastError: unknown = null;

    for (const model of candidateModels) {
      try {
        const response = await ttsAi.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: clip.text,
                  speechMetadata: {
                    style: clip.style,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: clip.voiceName },
              },
            },
          },
        });

        const base64Audio =
          response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (!base64Audio) {
          throw new Error(`No audio data returned by Gemini TTS for clip "${clip.id}".`);
        }

        // Unary Gemini 3.8 TTS returns a complete 24kHz mono 16-bit WAV buffer (RIFF header included)
        const wavBuffer = Buffer.from(base64Audio, 'base64');
        if (wavBuffer.length <= 44) {
          throw new Error(`Invalid WAV payload returned for clip "${clip.id}".`);
        }

        const destPath = resolveConfinedCommPath(clip.filename);
        const tmpPath = `${destPath}.tmp.${Date.now()}`;
        await fs.writeFile(tmpPath, wavBuffer);
        await fs.rename(tmpPath, destPath);

        return { sizeBytes: wavBuffer.length };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('429') && !msg.includes('RESOURCE_EXHAUSTED')) {
          throw err;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Gemini TTS rate limit exceeded. Please retry shortly.');
  })();

  inFlightGenerations.set(clip.id, job);
  try {
    const result = await job;
    return { sizeBytes: result.sizeBytes, cached: false };
  } finally {
    inFlightGenerations.delete(clip.id);
  }
}

async function startServer() {
  await ensureCommDir();

  const app = express();
  app.use('/api/comm', express.json({ limit: '64kb' }));

  // Serve generated WAV clips directly from public/comm with no-store so newly regenerated clips reload immediately
  app.use(
    '/comm',
    express.static(COMM_DIR, {
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-store');
      },
    })
  );

  // Serve optional third-party .dnm models from public/dnm and return 404 (not SPA HTML) when absent
  app.use(
    '/dnm',
    express.static(DNM_DIR, {
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    }),
    (_req, res) => {
      res.status(404).end();
    }
  );

  // Serve optional transparent cutout decals from public/decal and return 404 when absent
  app.use(
    '/decal',
    express.static(DECAL_DIR, {
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    }),
    (_req, res) => {
      res.status(404).end();
    }
  );

  // List available .dnm filenames currently present in public/dnm/
  app.get('/api/dnm/available', async (_req, res) => {
    try {
      const entries = await fs.readdir(DNM_DIR, { withFileTypes: true });
      const files = entries
        .filter((entry) => entry.isFile() && /\.dnm$/i.test(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ files });
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ files: [] });
    }
  });

  // List available airframe decal image filenames currently present in public/decal/
  app.get('/api/decal/available', async (_req, res) => {
    try {
      const entries = await fs.readdir(DECAL_DIR, { withFileTypes: true });
      const files = entries
        .filter(
          (entry) =>
            entry.isFile() && /\.(png|webp|jpg|jpeg|svg|gif)$/i.test(entry.name)
        )
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ files });
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ files: [] });
    }
  });

  // Save a transparent PNG/WebP/SVG decal asset directly into public/decal/
  app.post(
    '/api/decal/save',
    express.json({ limit: '12mb' }),
    async (req, res) => {
      try {
        const rawName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
        const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
        const baseName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '');
        if (
          !baseName ||
          !/-(nose|upper|under|tail|tail-l|tail-r)\.(png|webp|svg)$/i.test(baseName)
        ) {
          res.status(400).json({
            error:
              'Decal filename must end with -nose, -upper, -under, -tail, -tail-l, or -tail-r (.png/.webp/.svg).',
          });
          return;
        }

        const dataMatch = dataUrl.match(
          /^data:(image\/(?:png|webp|svg\+xml))(?:;charset=[^;,]+)?(;base64)?,([\s\S]+)$/i
        );
        if (!dataMatch) {
          res.status(400).json({ error: 'Invalid decal image dataUrl.' });
          return;
        }

        const isBase64 = Boolean(dataMatch[2]);
        const payload = dataMatch[3];
        const fileBuffer = isBase64
          ? Buffer.from(payload, 'base64')
          : Buffer.from(decodeURIComponent(payload), 'utf8');

        if (fileBuffer.length === 0 || fileBuffer.length > 8 * 1024 * 1024) {
          res.status(400).json({ error: 'Decal file size must be between 1B and 8MB.' });
          return;
        }

        await fs.mkdir(DECAL_DIR, { recursive: true });
        const destPath = path.resolve(DECAL_DIR, baseName);
        if (!destPath.startsWith(DECAL_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid decal destination path.' });
          return;
        }

        const tmpPath = `${destPath}.tmp.${Date.now()}`;
        await fs.writeFile(tmpPath, fileBuffer);
        await fs.rename(tmpPath, destPath);

        res.json({
          ok: true,
          fileName: baseName,
          url: `/decal/${baseName}`,
          sizeBytes: fileBuffer.length,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to save decal.';
        res.status(500).json({ error: message });
      }
    }
  );

  // List status of all allowlisted radio clips on disk
  app.get('/api/comm/status', async (_req, res) => {
    try {
      const clips = await Promise.all(
        RADIO_CATALOG.map(async (clip) => {
          const stat = await getClipFileStats(clip.filename);
          return {
            id: clip.id,
            filename: clip.filename,
            exists: stat.exists,
            sizeBytes: stat.sizeBytes,
          };
        })
      );
      const readyCount = clips.filter((c) => c.exists).length;
      res.json({
        readyCount,
        totalCount: clips.length,
        clips,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to inspect radio clips.';
      res.status(500).json({ error: message });
    }
  });

  // Generate (or regenerate) a single allowlisted clip via Gemini TTS and save directly to public/comm/
  app.post('/api/comm/generate', async (req, res) => {
    const rawClipId = typeof req.body?.clipId === 'string' ? req.body.clipId.trim() : '';
    const force = Boolean(req.body?.force);

    const clip = RADIO_CATALOG_BY_ID[rawClipId];
    if (!clip) {
      res.status(400).json({ error: 'Unknown radio clip ID.' });
      return;
    }

    try {
      const result = await generateClipToDisk(clip, force);
      res.json({
        ok: true,
        id: clip.id,
        filename: clip.filename,
        url: `/comm/${clip.filename}`,
        sizeBytes: result.sizeBytes,
        cached: result.cached,
      });
    } catch (err) {
      console.error(`[RadioTTS] Generation failed for ${clip.id}:`, err);
      const message =
        err instanceof Error ? err.message : 'Gemini TTS generation failed.';
      if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
        const match =
          message.match(/retry in\s+([\d.]+)s/i) ||
          message.match(/"retryDelay":"(\d+)s"/i);
        const retryAfterSec = match ? Math.ceil(Number(match[1])) + 1 : 22;
        res.status(429).json({
          error: 'Gemini TTS rate limit reached. Retrying shortly.',
          retryAfterSec,
        });
        return;
      }
      res.status(502).json({ error: message });
    }
  });

  // Download a single allowlisted WAV clip as an attachment
  app.get('/api/comm/download/:clipId', async (req, res) => {
    const clip = RADIO_CATALOG_BY_ID[req.params.clipId];
    if (!clip) {
      res.status(400).json({ error: 'Unknown radio clip ID.' });
      return;
    }
    const stat = await getClipFileStats(clip.filename);
    if (!stat.exists) {
      res.status(404).json({ error: 'Clip has not been generated yet.' });
      return;
    }
    const filePath = resolveConfinedCommPath(clip.filename);
    res.download(filePath, clip.filename);
  });

  // Always return JSON errors for /api/* routes (e.g., PayloadTooLargeError / invalid JSON)
  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message = err instanceof Error ? err.message : 'Internal server error.';
      res.status(status).json({ error: message });
    }
  );

  if (IS_PROD) {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[AeroCombat Server] Listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[AeroCombat Server] Fatal startup error:', err);
  process.exit(1);
});
