/**
 * 자비스의 말투. 집사처럼 차분하고, 가끔 장난을 친다.
 * 무작위는 밖에서 숫자(roll)로 받아 쓴다 — 그래야 테스트에서 값을 고정할 수 있다.
 * 밖에서 쓰는 것: greet, smallTalk, idleRemark, fallback 네 개.
 */

export interface Mood {
  /** 0~23 */
  readonly hour: number;
  readonly minute: number;
  /** "12월 12일 금요일" 같은 글귀 */
  readonly dateLabel: string;
  readonly scans: number;
  readonly wearing: readonly string[];
  readonly idleSeconds: number;
}

function pick(lines: readonly string[], roll: number): string {
  const index = Math.min(lines.length - 1, Math.max(0, Math.floor(roll * lines.length)));
  return lines[index] ?? lines[0] ?? '';
}

/** 깨어날 때 하는 인사. 시간에 따라 달라진다. */
export function greet(mood: Mood, roll: number): string {
  if (mood.hour < 5) {
    return pick(
      ['이 시간에도 작업이신가요. 함께하죠.', '새벽입니다. 무리하지 마시고요.', '밤샘이군요. 준비됐습니다.'],
      roll,
    );
  }
  if (mood.hour < 12) {
    return pick(['좋은 아침입니다.', '일어나셨군요. 모두 정상입니다.', '아침입니다. 시작하시죠.'], roll);
  }
  if (mood.hour < 18) {
    return pick(['네, 여기 있습니다.', '부르셨습니까.', '준비됐습니다.'], roll);
  }
  return pick(['저녁이군요. 무엇을 할까요.', '네, 듣고 있습니다.', '밤입니다. 뭘 만들어 볼까요.'], roll);
}

/**
 * 아는 잡담이면 대답을 돌려주고, 모르는 말이면 null.
 * null 이면 바깥에서 더 똑똑한 쪽(화면 읽기·물어보기)으로 넘긴다.
 */
export function smallTalk(said: string, mood: Mood, roll: number): string | null {
  const text = said.toLowerCase().replace(/\s+/g, '');
  const has = (...words: string[]): boolean => words.some((w) => text.includes(w));

  if (has('몇시', '시간알려', '지금시간')) {
    return `${mood.hour}시 ${mood.minute}분입니다.`;
  }
  if (has('며칠', '오늘날짜', '무슨요일', '오늘몇일')) {
    return `오늘은 ${mood.dateLabel}입니다.`;
  }
  if (has('안녕', '하이', '반가')) {
    return pick(['안녕하세요.', '반갑습니다.', '네, 여기 있습니다.'], roll);
  }
  if (has('이름이뭐', '넌누구', '너누구', '정체')) {
    return '자비스입니다. 이 책상에서 당신의 손과 눈을 거드는 쪽이죠.';
  }
  if (has('뭐해', '뭐하고', '바빠')) {
    return mood.scans === 0
      ? '아무것도요. 스캔할 물건을 기다리는 중입니다.'
      : `${mood.scans}개를 들고 당신이 뭘 시킬지 기다리는 중입니다.`;
  }
  if (has('심심', '지루')) {
    return pick(
      ['그럼 아무거나 들고 "스캔해" 해 보시죠. 컵이 제일 잘 나옵니다.',
       '장갑을 껴 보시겠습니까. 손목 위에 딱 맞춰 드리죠.',
       '둘을 합쳐 이상한 신제품을 만들어 보는 건 어떨까요.'],
      roll,
    );
  }
  if (has('농담', '웃겨', '재밌는')) {
    return pick(
      ['제 계산으로는 지금 농담할 때가 아닙니다. …라고 하면 재미없으시겠죠.',
       '물건을 둥글게만 만드는 재주가 있습니다. 네모를 넣어도 둥글게 나옵니다.',
       '저는 잠을 안 잡니다. 자랑은 아니고, 그냥 기능이 없습니다.'],
      roll,
    );
  }
  if (has('고마워', '고맙', '잘했', '최고', '멋있', '대박')) {
    return pick(['별말씀을요.', '제 일입니다.', '그렇게 말씀해 주시니 보람이 있군요.'], roll);
  }
  if (has('미안', '잘못했')) {
    return '괜찮습니다. 다시 해 보시죠.';
  }
  if (has('배고', '밥먹', '뭐먹')) {
    return pick(['저는 못 먹지만, 컵라면은 스캔하기 좋습니다.', '뭘 드시든 다 드시고 오세요. 기다리겠습니다.'], roll);
  }
  if (has('잘자', '굿나잇', '자러')) {
    return '안녕히 주무세요. 홀로데스크는 꺼 두겠습니다.';
  }
  if (has('사랑해', '좋아해')) {
    return '영광입니다. 저는 늘 여기 있겠습니다.';
  }
  if (has('할수있는', '뭐할수', '기능', '도움말', '어떻게써')) {
    return '스캔, 옆면, 합치기, 분해, 단면, 치수, 뼈대·설계도·투시, 장비 착용, 내보내기. 말로 다 됩니다.';
  }
  if (mood.wearing.length > 0 && has('지금뭐입', '뭐끼고', '착용')) {
    return `지금 ${mood.wearing.join(', ')} 을 착용 중입니다.`;
  }
  return null;
}

/** 한참 조용할 때 먼저 거는 말. 아직 때가 아니면 null. */
export function idleRemark(mood: Mood, roll: number): string | null {
  if (mood.idleSeconds < 90) return null;
  if (mood.scans === 0) {
    return pick(
      ['물건 하나 들고 "스캔해" 해 보시죠.', '아직 아무것도 안 올라왔습니다.', '대기 중입니다. 급할 것 없습니다.'],
      roll,
    );
  }
  return pick(
    ['합쳐 보시겠습니까. 결과가 꽤 그럴듯합니다.',
     '치수를 재 드릴까요.',
     '여기 그대로 있습니다. 필요하면 부르세요.'],
    roll,
  );
}

/** 끝내 못 알아들었을 때. 모르면 모른다고 한다. */
export function fallback(roll: number): string {
  return pick(
    ['잘 못 알아들었습니다. 다시 말씀해 주시겠습니까.',
     '그건 제가 모르는 말이군요.',
     '한 번만 더 말씀해 주세요. 제 귀가 완벽하진 않습니다.'],
    roll,
  );
}
