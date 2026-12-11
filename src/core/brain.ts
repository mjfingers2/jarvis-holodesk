/**
 * 들은 말 한 마디를 "자비스가 할 일" 하나로 바꾸는 곳.
 * 명령인지, 장비를 입으라는 건지, 잡담인지, 더 똑똑한 쪽에 물어봐야 하는지 고른다.
 * 밖에서 쓰는 것: react 하나.
 */

import { parseCommand, type Intent } from './command';
import { findGear, type Gear } from './gear';
import { fallback, smallTalk, type Mood } from './banter';
import { parseSystem, type SystemJob } from './system';

export type Reaction =
  | { readonly kind: 'command'; readonly intent: Intent }
  | { readonly kind: 'gear'; readonly gear: Gear; readonly off: boolean }
  | { readonly kind: 'say'; readonly line: string }
  | { readonly kind: 'system'; readonly job: SystemJob }
  | { readonly kind: 'ask'; readonly question: string }
  | { readonly kind: 'none' };

/** 이 말이 들어 있으면 "물어보는 것" 으로 본다 */
const QUESTION_WORDS = ['뭐', '무엇', '어떻게', '왜', '언제', '누가', '어디', '알려줘', '설명', '추천', '방법', '얼마'];
const TAKE_OFF = ['벗', '빼', '떼', '치워', '해제', '끄'];

/**
 * @param roll 0~1 사이 숫자. 같은 말에도 대답이 조금씩 달라지게 하는 용도.
 */
export function react(said: string, mood: Mood, roll: number): Reaction {
  const text = said.trim();
  if (text === '') return { kind: 'none' };
  const squished = text.toLowerCase().replace(/\s+/g, '');

  // 1) 장비 — "장갑 껴줘" / "장갑 벗어"
  const gear = findGear(text);
  if (gear) {
    return { kind: 'gear', gear, off: TAKE_OFF.some((word) => squished.includes(word)) };
  }

  // 2) 기계 조작 — 앱 열기, 전화, 검색
  const job = parseSystem(text);
  if (job) return { kind: 'system', job };

  // 3) 정해진 명령 (스캔·합치기·단면 …)
  const intent = parseCommand(text);
  if (intent !== 'none' && intent !== 'wake') return { kind: 'command', intent };

  // 4) 아는 잡담
  const chat = smallTalk(text, mood, roll);
  if (chat !== null) return { kind: 'say', line: chat };

  // 5) 이름만 불렀다면 대답만
  if (intent === 'wake') return { kind: 'command', intent };

  // 6) 질문처럼 생겼으면 더 똑똑한 쪽에 넘긴다
  const asksSomething = text.includes('?') || QUESTION_WORDS.some((word) => squished.includes(word));
  if (asksSomething) return { kind: 'ask', question: text };

  return { kind: 'say', line: fallback(roll) };
}
