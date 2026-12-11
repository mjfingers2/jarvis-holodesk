/**
 * 말(음성·타자)을 자비스가 할 일 하나로 바꾼다.
 * 밖에서 쓰는 것: parseCommand, replyFor, WHEEL_ITEMS 세 개.
 */

import type { WheelItem } from './wheel';

export type Intent =
  | 'wake'
  | 'open'
  | 'close'
  | 'scan'
  | 'sidescan'
  | 'merge'
  | 'export'
  | 'clear'
  | 'solid'
  | 'wire'
  | 'blueprint'
  | 'xray'
  | 'explode'
  | 'section'
  | 'measure'
  | 'snapshot'
  | 'menu'
  | 'spin'
  | 'reset'
  | 'none';

interface Rule {
  readonly intent: Intent;
  /** 모두 들어 있어야 함 (각 칸은 "이 중 하나") */
  readonly all: readonly (readonly string[])[];
}

/**
 * 위에서부터 먼저 맞는 규칙을 쓴다. 순서가 중요한 것들:
 * - 끄기가 켜기보다 앞 (둘 다 "홀로데스크" 가 들어감)
 * - 사진이 스캔보다 앞 ("사진 찍어" 가 스캔으로 가지 않게)
 */
const RULES: readonly Rule[] = [
  { intent: 'close', all: [['홀로데스크', 'holodesk', '데스크'], ['꺼', '끄', '닫', '종료', 'off', 'close']] },
  { intent: 'open', all: [['홀로데스크', 'holodesk', '데스크'], ['열', '켜', '실행', 'on', 'open']] },
  { intent: 'snapshot', all: [['사진', '캡처', '캡쳐', '스크린샷', 'snapshot', 'capture']] },
  { intent: 'sidescan', all: [['옆면', '옆모습', '옆에서', '두께', 'side']] },
  { intent: 'scan', all: [['스캔', '스켄', '찍어', '찍자', 'scan']] },
  { intent: 'merge', all: [['합쳐', '합치', '합체', '섞어', '결합', 'merge', 'combine']] },
  { intent: 'export', all: [['블렌더', 'blender', '내보내', '저장해', '다운로드', 'export']] },
  { intent: 'explode', all: [['분해', '펼쳐', '뜯어', '떼어', 'explode']] },
  { intent: 'section', all: [['단면', '잘라', '갈라', '썰어', 'section', 'cut']] },
  { intent: 'measure', all: [['치수', '크기재', '크기를재', '몇센티', '몇미리', '재줘', 'measure']] },
  { intent: 'blueprint', all: [['설계도', '도면', '블루프린트', 'blueprint']] },
  { intent: 'xray', all: [['엑스레이', '엑스선', '투시', 'xray', 'x-ray']] },
  { intent: 'wire', all: [['와이어', '선으로', '뼈대', 'wireframe', 'wire']] },
  { intent: 'solid', all: [['원래대로', '보통으로', '솔리드', '채워', 'solid']] },
  { intent: 'spin', all: [['돌려', '회전', '멈춰', 'spin', 'stop']] },
  { intent: 'menu', all: [['메뉴', '명령창', 'menu']] },
  { intent: 'reset', all: [['제자리', '초기위치', '가운데로', 'reset']] },
  { intent: 'clear', all: [['지워', '비워', '초기화', '다시해', 'clear']] },
  { intent: 'wake', all: [['자비스', '쟈비스', 'jarvis', '자비쓰']] },
];

const REPLIES: Record<Intent, string> = {
  wake: '네, 듣고 있습니다.',
  open: '홀로데스크 열게요.',
  close: '홀로데스크 껐어요.',
  scan: '스캔할게요. 물건을 들고 가만히 계세요.',
  sidescan: '옆에서 한 번 더 볼게요. 물건을 90도 돌려 주세요.',
  merge: '두 개를 합쳐 볼게요.',
  export: '3D 파일로 내보낼게요. 블렌더에서 열 수 있어요.',
  clear: '다 지웠어요.',
  solid: '원래 모습으로 돌릴게요.',
  wire: '뼈대만 보여 드릴게요.',
  blueprint: '설계도로 보여 드릴게요.',
  xray: '속이 비치게 할게요.',
  explode: '부품을 펼쳐 볼게요.',
  section: '반으로 잘라 볼게요. 손을 위아래로 움직이면 자르는 높이가 바뀌어요.',
  measure: '크기를 재 볼게요.',
  snapshot: '화면을 찍었어요.',
  menu: '메뉴 열게요.',
  spin: '회전을 바꿀게요.',
  reset: '제자리로 돌릴게요.',
  none: '',
};

/** 둥근 메뉴에 띄울 항목. id 는 그대로 Intent 로 쓴다. */
export const WHEEL_ITEMS: readonly WheelItem[] = [
  { id: 'scan', label: '스캔' },
  { id: 'sidescan', label: '옆면' },
  { id: 'merge', label: '합치기' },
  { id: 'explode', label: '분해' },
  { id: 'section', label: '단면' },
  { id: 'wire', label: '뼈대' },
  { id: 'blueprint', label: '설계도' },
  { id: 'measure', label: '치수' },
  { id: 'export', label: '내보내기' },
];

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
