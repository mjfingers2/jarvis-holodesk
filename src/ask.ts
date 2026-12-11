/**
 * 자비스가 "모르는 것" 을 물어보는 곳 (Claude API).
 * 열쇠(API 키)는 이 기계의 브라우저 안에만 저장하고, 어디로도 보내지 않는다.
 * 밖에서 쓰는 것: hasKey, setKey, askJarvis 세 개.
 */

import Anthropic from '@anthropic-ai/sdk';

const KEY_SLOT = 'jarvis.anthropic.key';
const MODEL = 'claude-opus-5-5';

const PERSONA = [
  '너는 자비스다. 한국어로만 답한다.',
  '말로 읽어 줄 답이니 세 문장 안으로 짧게, 목록이나 기호 없이 말하듯 답한다.',
  '차분하고 공손한 집사 말투를 쓰고, 아주 가끔만 가볍게 농담한다.',
  '모르면 모른다고 말한다. 지어내지 않는다.',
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
      text: '그건 제가 바로 알 수 없습니다. 설정에 열쇠를 넣어 주시면 찾아보겠습니다.',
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
      return { text: '열쇠가 맞지 않습니다. 설정에서 다시 넣어 주세요.', source: 'error' };
    }
    if (error instanceof Anthropic.RateLimitError) {
      return { text: '잠시 너무 많이 물으셨습니다. 조금 뒤에 다시 여쭤 주세요.', source: 'error' };
    }
    return { text: '지금은 알아보지 못했습니다.', source: 'error' };
  }
}
