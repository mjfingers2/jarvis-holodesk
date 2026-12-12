/**
 * 오프라인 폴백(브라우저 내장 음성)을 쓸 때 구식 기계음(Eddy, Reed 등 Eloquence)을 피하고
 * 가장 사람에 가까운 자연스러운 한국어 음성을 고른다.
 * 밖에서 쓰는 것: pickJarvisVoice 하나.
 */

export interface VoiceInfo {
  readonly name: string;
  readonly lang: string;
}

const QUALITY_HINTS: readonly (readonly [RegExp, number])[] = [
  [/injoon|bongjin|gookmin/i, 120],
  [/hyunsu/i, 100],
  [/natural|neural|online/i, 80],
  [/premium|enhanced|siri/i, 65],
  [/google/i, 50],
  [/\bmale\b|남성|남자/i, 25],
];

/** macOS Eloquence 구식 기계음 — 사람 같지 않고 로봇 소리가 나서 최하위로 밀어낸다 */
const ROBOTIC_NOVELTY =
  /\b(eddy|reed|rocko|flo|sandy|shelley|grandma|grandpa|albert|bad news|bahh|bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|whisper|wobble|zarvox)\b/i;

export function pickJarvisVoice<T extends VoiceInfo>(voices: readonly T[]): T | null {
  let best: T | null = null;
  let bestScore = -Infinity;

  for (const voice of voices) {
    const lang = voice.lang.toLowerCase();
    if (!lang.startsWith('ko')) continue;

    let score = 100;
    for (const [pattern, bonus] of QUALITY_HINTS) {
      if (pattern.test(voice.name)) score += bonus;
    }
    if (ROBOTIC_NOVELTY.test(voice.name)) score -= 160;

    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }

  return best;
}
