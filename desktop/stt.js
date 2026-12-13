// 맥 앱 전용 로컬 한국어 음성 인식기 (ONNX Whisper).
// macOS 에서 SFSpeechRecognizer 권한 창이 뜨지 않거나 오프라인일 때도
// 마이크 권한만으로 "자비스" 호출과 모든 한국어 음성 명령을 기기 안에서 알아듣는다.
import { pipeline } from '@huggingface/transformers';

const MODEL_ID = 'onnx-community/whisper-small';

/** Whisper 가 조용한 숨소리나 잡음에 가끔 만들어 내는 가짜 자막 문구들 */
const HALLUCINATIONS = [
  '시청해주셔서감사합니다',
  '구독과좋아요',
  '자막제공',
  '자막by',
  'mbc뉴스',
  'kbs뉴스',
  'sbs뉴스',
  '감사합니다.',
  '고맙습니다.',
];

let asrPromise = null;
let busy = false;

export function warmupStt() {
  if (!asrPromise) {
    asrPromise = pipeline('automatic-speech-recognition', MODEL_ID, {
      dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
    }).catch((err) => {
      asrPromise = null;
      throw err;
    });
  }
  return asrPromise;
}

/**
 * 16kHz 모노 Int16(LE) base64 오디오를 한국어 문자열로 바꾼다.
 * @returns 알아들은 문장 (잡음이거나 비어 있으면 '')
 */
export async function transcribePcm16kBase64(base64) {
  if (busy || !base64) return '';
  const bytes = Buffer.from(base64, 'base64');
  const count = Math.floor(bytes.length / 2);
  // 0.25초(4000 샘플) 미만의 너무 짧은 소리는 말소리가 아니다.
  if (count < 4000) return '';

  const samples = new Float32Array(count);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const v = bytes.readInt16LE(i * 2) / 32768;
    samples[i] = v;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / count);
  if (rms < 0.004) return '';

  busy = true;
  try {
    const asr = await warmupStt();
    const out = await asr(samples, {
      language: 'korean',
      task: 'transcribe',
    });
    const raw = typeof out?.text === 'string' ? out.text.trim() : '';
    if (!raw) return '';
    // 괄호 효과음 표기 예: (박수), [음악] 제거
    const cleaned = raw.replace(/\([^)]*\)|\[[^\]]*\]/g, '').trim();
    if (cleaned.length < 2) return '';
    const squished = cleaned.toLowerCase().replace(/\s+/g, '');
    if (HALLUCINATIONS.some((h) => squished === h || squished.includes('시청해주셔서'))) {
      return '';
    }
    return cleaned;
  } catch {
    return '';
  } finally {
    busy = false;
  }
}
