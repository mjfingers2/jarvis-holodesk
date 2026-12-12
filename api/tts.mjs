/**
 * 자비스의 목소리를 한국 수퍼톤(Supertone)의 Supertonic-TTS-2 (44.1kHz, M2 남성 성우) 로 합성해 내려준다.
 * - 로컬(Vite)·맥 앱(Electron)·배포(Vercel Serverless) 세 곳 모두에서 같은 핸들러로 동작한다.
 * - 32-bit float 출력 대신 16-bit PCM WAV 로 감싸 음질 손실 없이 전송 용량을 절반으로 줄인다.
 */

import { env, pipeline } from '@huggingface/transformers';

const MODEL_ID = 'onnx-community/Supertonic-TTS-2-ONNX';
const VOICE_URL =
  'https://huggingface.co/onnx-community/Supertonic-TTS-2-ONNX/resolve/main/voices/M2.bin';
const INFERENCE_STEPS = 8;
const SPEED = 1.03;
const MAX_LEN = 320;
const MAX_CACHE = 64;

// Vercel Serverless 에서는 /tmp 만 쓰기 가능하므로 캐시 폴더를 /tmp 아래로 잡는다.
if (process.env['VERCEL']) {
  env.cacheDir = '/tmp/hf-cache';
}

let synthesizerPromise = null;
const audioCache = new Map();

function getSynthesizer() {
  if (!synthesizerPromise) {
    synthesizerPromise = pipeline('text-to-speech', MODEL_ID, { dtype: 'fp32' }).catch((err) => {
      synthesizerPromise = null;
      throw err;
    });
  }
  return synthesizerPromise;
}

/** Float32Array(-1..1) 오디오 파형을 가벼운 16-bit PCM WAV 버퍼로 바꾼다. */
function encodeWav16(samples, sampleRate) {
  const count = samples.length;
  const buffer = Buffer.allocUnsafe(44 + count * 2);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + count * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format = 1
  buffer.writeUInt16LE(1, 22); // Mono = 1
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // 16-bit
  buffer.write('data', 36);
  buffer.writeUInt32LE(count * 2, 40);

  let offset = 44;
  for (let i = 0; i < count; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    buffer.writeInt16LE(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), offset);
    offset += 2;
  }
  return buffer;
}

export async function synthesizeJarvisWav(rawText) {
  const text = String(rawText ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
  if (!text) return Buffer.alloc(0);

  const hit = audioCache.get(text);
  if (hit) return hit;

  const tts = await getSynthesizer();
  const out = await tts(`<ko>${text}</ko>`, {
    speaker_embeddings: VOICE_URL,
    num_inference_steps: INFERENCE_STEPS,
    speed: SPEED,
  });

  const wav = encodeWav16(out.audio, out.sampling_rate);
  if (wav.length > 44) {
    if (audioCache.size >= MAX_CACHE) {
      const oldest = audioCache.keys().next().value;
      if (oldest !== undefined) audioCache.delete(oldest);
    }
    audioCache.set(text, wav);
  }
  return wav;
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.searchParams.get('warmup') === '1') {
      await getSynthesizer();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end('{"ok":true}');
      return;
    }

    const text = url.searchParams.get('text') ?? '';
    if (!text.trim()) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('text 가 비어 있어요');
      return;
    }

    const wav = await synthesizeJarvisWav(text);
    if (!wav || wav.length <= 44) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('음성을 만들지 못했어요');
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', String(wav.length));
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
    res.end(wav);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(String(err));
  }
}
