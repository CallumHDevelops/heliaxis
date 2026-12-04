import 'server-only';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';

/**
 * Audio handling with ffmpeg (ffmpeg-static, bundled with the calls routes): every recording is
 * stored once as compressed mono MP3, and the waveform's peaks are worked out here so the timeline
 * draws it without downloading the audio.
 */

function ffmpegPath(): string {
  const env = process.env.FFMPEG_PATH;
  if (env && existsSync(env)) return env;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const p = require('ffmpeg-static') as string | null;
  if (!p) throw new Error('ffmpeg is not available');
  try {
    chmodSync(p, 0o755);
  } catch {
    // read-only file system: it is already executable
  }
  return p;
}

function run(args: string[], input: Uint8Array): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    proc.stdout.on('data', (d: Buffer) => out.push(d));
    proc.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-2000);
    });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg exited ${code}: ${err.split('\n').slice(-3).join(' ').slice(0, 300)}`))));
    proc.stdin.on('error', () => {});
    proc.stdin.end(Buffer.from(input));
  });
}

/** Mono MP3, 48 kbps at 24 kHz: clear for speech, about 360 KB a minute. */
export const toMonoMp3 = (input: Uint8Array) => run(['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '24000', '-b:a', '48k', '-f', 'mp3', 'pipe:1'], input);

/** Decoded 8 kHz mono 16-bit samples, for the peaks and the length. */
const toPcm = (input: Uint8Array) => run(['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], input);

/**
 * Peaks from PCM: `buckets` maximum levels (0..1, two decimals), normalised to the loudest so quiet
 * lines still show a shape. Exported for tests.
 */
export function peaksFromPcm(pcm: Buffer, buckets = 400): number[] {
  const n = Math.floor(pcm.length / 2);
  if (!n) return [];
  const count = Math.min(buckets, n);
  const per = n / count;
  const raw: number[] = [];
  for (let b = 0; b < count; b++) {
    let max = 0;
    const from = Math.floor(b * per);
    const to = Math.min(n, Math.floor((b + 1) * per));
    for (let i = from; i < to; i++) {
      const v = Math.abs(pcm.readInt16LE(i * 2));
      if (v > max) max = v;
    }
    raw.push(max / 32768);
  }
  const top = Math.max(...raw, 0.0001);
  return raw.map((v) => Math.round(Math.min(1, v / top) * 100) / 100);
}

export async function processAudio(input: Uint8Array): Promise<{ mp3: Buffer; peaks: number[]; durationMs: number }> {
  const mp3 = await toMonoMp3(input);
  const pcm = await toPcm(mp3);
  const durationMs = Math.round((pcm.length / 2 / 8000) * 1000);
  // About one bar per 0.75s, between 120 and 600.
  const buckets = Math.max(120, Math.min(600, Math.round(durationMs / 750)));
  return { mp3, peaks: peaksFromPcm(pcm, buckets), durationMs };
}
