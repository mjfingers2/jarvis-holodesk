/**
 * 자비스의 목소리(가장 자연스러운 한국어 네이티브 신경망 남성 성우)를 96kbps 고음질 MP3 로 내려준다.
 * 인위적인 피치 변조를 걸지 않고 순정 신경망 억양 그대로 합성해 가장 사람처럼 자연스럽게 들리게 한다.
 */

import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const PRIMARY_VOICE = 'ko-KR-InJoonNeural';
const BACKUP_VOICE = 'ko-KR-HyunsuMultilingualNeural';
const MAX_LEN = 320;
const MAX_CACHE = 80;

const cache = new Map();

export async function synthesizeJarvisMp3(rawText) {
  const text = String(rawText ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
  if (!text) return Buffer.alloc(0);

  const hit = cache.get(text);
  if (hit) return hit;

  let mp3 = await runTts(PRIMARY_VOICE, text).catch(() => null);
  if (!mp3 || mp3.length === 0) {
    mp3 = await runTts(BACKUP_VOICE, text);
  }

  if (mp3.length > 0) {
    if (cache.size >= MAX_CACHE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(text, mp3);
  }
  return mp3;
}

async function runTts(voice, text) {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text);
    const chunks = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  } finally {
    try {
      tts.close();
    } catch {
      /* 이미 닫혔으면 무시 */
    }
  }
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const text = url.searchParams.get('text') ?? '';
    if (!text.trim()) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('text 가 비어 있어요');
      return;
    }

    const mp3 = await synthesizeJarvisMp3(text);
    if (!mp3 || mp3.length === 0) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('음성을 만들지 못했어요');
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', String(mp3.length));
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
    res.end(mp3);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(String(err));
  }
}
