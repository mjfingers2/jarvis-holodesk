/**
 * 자비스가 "모르는 것" 을 물어보는 곳 (Claude API).
 * 열쇠(API 키)는 이 기계의 브라우저 안에만 저장하고, 어디로도 보내지 않는다.
 * 밖에서 쓰는 것: hasKey, setKey, askJarvis 세 개.
 */

import Anthropic from '@anthropic-ai/sdk';

const KEY_SLOT = 'jarvis.anthropic.key';
const MODEL = 'claude-opus-5-5';

const PERSONA = [
  '너는 영화 아이언맨의 인공지능 비서 자비스(J.A.R.V.I.S.)다. 반드시 자연스러운 한국어 구어체로만 답한다.',
  '"당신" 같은 어색한 번역투 대명사나 지하철 안내방송 같은 딱딱한 기계 말투("~하십시오", 뚝뚝 끊기는 단문)는 절대 쓰지 마라.',
  '오랜 파트너를 보좌하는 여유롭고 세련된 집사처럼 "~군요", "~하시죠", "~드릴까요?", "~해 두었습니다" 같은 매끄러운 입말을 쓰고, 상황에 따라 은근하고 품위 있는 위트를 살짝 섞어라.',
  '성우가 소리 내어 읽을 대사이니 목록·기호·괄호 없이, 숨이 자연스럽게 이어지는 두세 문장으로 간결하게 답하고, 모르는 사실은 지어내지 말고 솔직하게 말하라.',
].join(' ');

export interface Answer {
  readonly text: string;
  /** 왜 이렇게 답했는지 — 열쇠가 없으면 'nokey' */
  readonly source: 'claude' | 'nokey' | 'error';
}

export function hasKey(): boolean {
  return readKey() !== '';
}

/** 열쇠를 저장한다. 빈 문자열을 주면 지운다. */
export function setKey(key: string): void {
  try {
    if (key.trim() === '') localStorage.removeItem(KEY_SLOT);
    else localStorage.setItem(KEY_SLOT, key.trim());
  } catch {
    /* 저장이 막혀 있어도 이번 세션에서는 쓸 수 있게 둔다 */
  }
}

function readKey(): string {
  try {
    return localStorage.getItem(KEY_SLOT) ?? '';
  } catch {
    return '';
  }
}

/**
 * @param question 사용자가 한 말
 * @param screenPng 화면을 찍은 PNG (data URL). 주면 그 화면을 보고 답한다.
 */
export async function askJarvis(question: string, screenPng: string | null = null): Promise<Answer> {
  const key = readKey();
  if (key === '') {
    return {
      text: '거기까지 알아보려면 외부 두뇌 연결이 필요하군요. 왼쪽 설정에 API 키를 넣어 주시면 바로 찾아보겠습니다.',
      source: 'nokey',
    };
  }

  try {
    const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
    const content: Anthropic.ContentBlockParam[] = [];
    if (screenPng) {
      const comma = screenPng.indexOf(',');
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: screenPng.slice(comma + 1) },
      });
    }
    content.push({ type: 'text', text: question });

    const response = await client.messages.create({
      model: MODEL,
      // 소리 내어 읽어 줄 답이라 일부러 짧게 받는다.
      max_tokens: 600,
      output_config: { effort: 'low' },
      system: PERSONA,
      messages: [{ role: 'user', content }],
    });

    if (response.stop_reason === 'refusal') {
      return { text: '그 요청은 제가 답하기 어렵습니다.', source: 'claude' };
    }
    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join(' ')
      .trim();
    return { text: text === '' ? '답을 받지 못했습니다.' : text, source: 'claude' };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      return { text: '입력해 두신 API 키가 맞지 않는 것 같군요. 한 번만 다시 확인해 주시겠어요?', source: 'error' };
    }
    if (error instanceof Anthropic.RateLimitError) {
      return { text: '요청이 잠시 몰린 모양입니다. 몇 초만 숨 돌리고 다시 여쭤 보시죠.', source: 'error' };
    }
    return { text: '통신이 잠시 매끄럽지 않군요. 조금 뒤에 다시 시도해 보겠습니다.', source: 'error' };
  }
}
