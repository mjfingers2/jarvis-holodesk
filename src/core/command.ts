/**
 * 말(음성·타자)을 자비스가 할 일 하나로 바꾼다.
 * 밖에서 쓰는 것: parseCommand, replyFor 두 개.
 */

export type Intent =
  | 'wake'
  | 'open'
  | 'close'
  | 'scan'
  | 'merge'
  | 'export'
  | 'clear'
  | 'none';

interface Rule {
  intent: Intent;
  /** 모두 들어 있어야 함 (각 칸은 "이 중 하나") */
  all: readonly (readonly string[])[];
}

/** 위에서부터 먼저 맞는 규칙을 쓴다. 끄기를 켜기보다 앞에 둔 이유: 둘 다 "홀로데스크"가 들어감. */
const RULES: readonly Rule[] = [
  { intent: 'close', all: [['홀로데스크', 'holodesk', '데스크'], ['꺼', '끄', '닫', '종료', 'off', 'close']] },
  { intent: 'open', all: [['홀로데스크', 'holodesk', '데스크'], ['열', '켜', '실행', 'on', 'open']] },
  { intent: 'scan', all: [['스캔', '스켄', '찍어', '찍자', 'scan']] },
  { intent: 'merge', all: [['합쳐', '합치', '합체', '섞어', '결합', 'merge', 'combine']] },
  { intent: 'export', all: [['블렌더', 'blender', '내보내', '저장해', '다운로드', 'export']] },
  { intent: 'clear', all: [['지워', '비워', '초기화', '다시해', 'reset', 'clear']] },
  { intent: 'wake', all: [['자비스', '쟈비스', 'jarvis', '자비쓰']] },
];

const REPLIES: Record<Intent, string> = {
  wake: '네, 듣고 있습니다.',
  open: '홀로데스크 열게요.',
  close: '홀로데스크 껐어요.',
  scan: '스캔할게요. 물건을 들고 가만히 계세요.',
  merge: '두 개를 합쳐 볼게요.',
  export: '3D 파일로 내보낼게요. 블렌더에서 열 수 있어요.',
  clear: '다 지웠어요.',
  none: '',
};

function normalize(said: string): string {
  return said.toLowerCase().replace(/\s+/g, '');
}

/** 들은 말에서 할 일 하나를 고른다. 못 알아들으면 'none'. */
export function parseCommand(said: string): Intent {
  const text = normalize(said);
  if (text === '') return 'none';
  for (const rule of RULES) {
    const hit = rule.all.every((words) => words.some((w) => text.includes(w)));
    if (hit) return rule.intent;
  }
  return 'none';
}

/** 그 일을 할 때 자비스가 할 대답. */
export function replyFor(intent: Intent): string {
  return REPLIES[intent];
}
