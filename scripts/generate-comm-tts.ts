import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { RADIO_CATALOG, RadioClipDefinition } from '../src/audio/radioCatalog.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const COMM_DIR = path.resolve(__dirname, '..', 'public', 'comm');

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'] as const;

function parseRetrySeconds(errMsg: string): number {
  const m = errMsg.match(/retry in\s+([\d.]+)s/i) || errMsg.match(/"retryDelay":"(\d+)s"/i);
  if (m) return Math.ceil(Number(m[1])) + 1;
  return 22;
}

async function generateOne(clip: RadioClipDefinition, force: boolean): Promise<string> {
  const dest = path.resolve(COMM_DIR, path.basename(clip.filename));
  if (!dest.startsWith(COMM_DIR + path.sep)) {
    throw new Error(`Invalid destination path for ${clip.id}`);
  }

  if (!force) {
    try {
      const stat = await fs.stat(dest);
      if (stat.isFile() && stat.size > 44) {
        return `cached (${stat.size} B)`;
      }
    } catch {
      // File missing; proceed to generate
    }
  }

  for (let round = 1; round <= 3; round++) {
    let shortestWait = 65;
    for (const model of MODELS) {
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
          throw new Error('Empty audio payload');
        }

        const wavBuffer = Buffer.from(base64Audio, 'base64');
        if (wavBuffer.length <= 44) {
          throw new Error('Truncated WAV buffer');
        }

        await fs.writeFile(dest, wavBuffer);
        return `generated [${model}] (${wavBuffer.length} B)`;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
          shortestWait = Math.min(shortestWait, parseRetrySeconds(msg));
          continue;
        }
        throw err;
      }
    }

    if (round < 3) {
      const waitSec = Math.min(65, Math.max(5, shortestWait));
      console.log(`  [rate-limit] sleeping ${waitSec}s before retrying ${clip.filename}...`);
      await new Promise((r) => setTimeout(r, waitSec * 1000));
    }
  }

  throw new Error('Rate limit persisted after retries');
}

async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error('Missing GEMINI_API_KEY in environment.');
    process.exit(1);
  }

  const force = process.argv.includes('--force');
  const speakerArg = process.argv.find((a) => a.startsWith('--speaker='));
  const speakerFilter = speakerArg
    ? new Set(speakerArg.slice('--speaker='.length).split(',').map((s) => s.trim()))
    : null;
  const targets = speakerFilter
    ? RADIO_CATALOG.filter((c) => speakerFilter.has(c.speakerId))
    : RADIO_CATALOG;

  await fs.mkdir(COMM_DIR, { recursive: true });

  let okCount = 0;
  let failCount = 0;

  for (const clip of targets) {
    try {
      const status = await generateOne(clip, force);
      okCount++;
      console.log(`[${okCount}/${targets.length}] ${clip.filename} -> ${status}`);
    } catch (err) {
      failCount++;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[FAIL] ${clip.filename}: ${msg}`);
    }
  }

  console.log(`Done: ${okCount} ok, ${failCount} failed.`);
  if (failCount > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
