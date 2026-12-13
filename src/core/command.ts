/**
 * 말(음성·타자)을 자비스가 할 일 하나로 바꾼다.
 * 밖에서 쓰는 것: parseCommand, replyFor, WHEEL_ITEMS 세 개.
 */

import type { WheelItem } from './wheel';

export type Intent =
  | 'wake'
  | 'open'
  | 'close'
  | 'hide'
  | 'quit'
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
  {
    intent: 'close',
    all: [
      ['홀로데스크', '홀로데스', '홀로드스', 'holodesk', '데스크'],
      ['꺼', '끄', '닫', '종료', 'off', 'close'],
    ],
  },
  {
    intent: 'open',
    all: [
      ['홀로데스크', '홀로데스', '홀로드스', 'holodesk', '데스크'],
      ['열', '켜', '실행', '띄워', 'on', 'open'],
    ],
  },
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
  { intent: 'hide', all: [['숨어', '숨겨', '가려', '뒤로가', '비켜']] },
  { intent: 'quit', all: [['꺼줘', '꺼라', '끄자', '꺼져', '종료', '끝내', '그만', '닫아', '나가', '잘자', '굿나잇', 'quit', 'exit']] },
  { intent: 'wake', all: [['자비스', '쟈비스', 'jarvis', '자비쓰', '저비스', '차비스']] },
];

const REPLIES: Record<Intent, string> = {
  wake: '네, 듣고 있습니다. 무엇을 도와드릴까요?',
  open: '홀로데스크 바로 띄워 드리겠습니다.',
  close: '홀로데스크는 닫아 두겠습니다. 필요하시면 언제든 다시 불러 주시죠.',
  hide: '화면은 조용히 숨겨 두겠습니다. 필요하실 때 자비스 하고 다시 불러 주십시오.',
  quit: '알겠습니다. 시스템을 종료하겠습니다. 편히 쉬십시오.',
  scan: '스캔 들어가겠습니다. 물건을 화면 가운데에 잠시만 그대로 들고 계셔 주시겠어요?',
  sidescan: '이번엔 옆모습도 잡아 보죠. 물건을 옆으로 살짝 돌려 주시겠어요?',
  merge: '두 모델을 하나로 결합해 보죠. 어떤 형태가 나올지 저도 궁금하군요.',
  export: '블렌더에서 바로 열어 보실 수 있도록 입체 파일로 내보내 두었습니다.',
  clear: '작업대 위 데이터는 전부 치워 두었습니다. 새로 시작하시죠.',
  solid: '표면 질감이 그대로 보이도록 기본 모드로 돌렸습니다.',
  wire: '외곽 골격만 확인하실 수 있게 와이어프레임으로 전환했습니다.',
  blueprint: '설계 구조를 보기 편하도록 청사진 도면으로 바꿔 두었습니다.',
  xray: '내부까지 투과해 보실 수 있도록 엑스레이 모드로 전환했습니다.',
  explode: '부품별 구조를 보실 수 있게 위아래로 분리해 띄웠습니다.',
  section: '단면 분석 모드입니다. 손 높이를 위아래로 움직여 내부 단면을 확인해 보시죠.',
  measure: '모델의 외곽 치수와 예상 무게를 계산해 화면에 띄웠습니다.',
  snapshot: '지금 보고 계신 홀로데스크 화면을 사진으로 저장해 두었습니다.',
  menu: '허공에 명령 메뉴를 띄웠습니다. 손을 뻗어 골라 보시죠.',
  spin: '모델의 회전 상태를 전환했습니다.',
  reset: '모델을 원래 위치와 크기로 다시 정렬해 두었습니다.',
  none: '',
};

/**
 * 홀로데스크(웹캠·홀로그램)가 떠 있어야만 할 수 있는 일들.
 * 대기 중에 이 명령이 들어오면 홀로데스크부터 띄우고 이어서 한다.
 */
const DESK_ONLY: readonly Intent[] = [
  'scan',
  'sidescan',
  'merge',
  'export',
  'clear',
  'solid',
  'wire',
  'blueprint',
  'xray',
  'explode',
  'section',
  'measure',
  'snapshot',
  'menu',
  'spin',
  'reset',
];

/** 이 일을 하려면 홀로데스크가 켜져 있어야 하나? */
export function needsHolodesk(intent: Intent): boolean {
  return DESK_ONLY.includes(intent);
}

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
