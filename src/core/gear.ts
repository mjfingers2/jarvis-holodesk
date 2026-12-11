/**
 * 말로 부르면 몸에 맞춰 붙는 장비들.
 * "어디에 붙일지" 는 장비마다 정해져 있고, 실제 위치·기울기·크기는
 * 웹캠이 찾은 손·얼굴 점으로 그때그때 계산한다.
 * 밖에서 쓰는 것: GEAR_LIST, findGear, fitGear 세 개.
 */

import type { HandPoint } from './pinch';

/** 어디에 붙는 장비인가 */
export type Anchor = 'palm' | 'wrist' | 'forearm' | 'head' | 'chest' | 'space';

/** 어떤 모양으로 그릴지 (그리는 쪽에서 알아본다) */
export type GearShape = 'plate' | 'emitter' | 'launcher' | 'visor' | 'core' | 'drone';

export interface Gear {
  readonly id: string;
  readonly name: string;
  /** 이 말이 들리면 이 장비 */
  readonly words: readonly string[];
  readonly anchor: Anchor;
  readonly shape: GearShape;
  /** 손 크기(손목→손바닥) 대비 길이 배수 */
  readonly span: number;
  readonly color: number;
}

export interface FaceBox {
  /** 얼굴 가운데 (0~1 화면) */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Placement {
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
  /** 손이 앞으로 나올수록 작아지는 값. 화면 깊이에 쓴다 */
  readonly depth: number;
  /** 화면 안에서 기운 각도 (라디안) */
  readonly roll: number;
  /** 화면 비율 기준 크기 */
  readonly size: number;
}

const WRIST = 0;
const INDEX_MCP = 5;
const MIDDLE_MCP = 9;
const PINKY_MCP = 17;

const HIDDEN: Placement = { visible: false, x: 0.5, y: 0.5, depth: 0, roll: 0, size: 0 };

/** 전부 직접 만든 장비들. 어디에 붙을지는 자비스가 이 표를 보고 정한다. */
export const GEAR_LIST: readonly Gear[] = [
  {
    id: 'plate',
    name: '팔뚝 장갑',
    words: ['장갑', '건틀릿', '팔뚝', '아머', 'gauntlet'],
    anchor: 'forearm',
    shape: 'plate',
    span: 2.6,
    color: 0xffc761,
  },
  {
    id: 'emitter',
    name: '손바닥 발사기',
    words: ['손바닥', '빔', '리펄서', '발사기', 'emitter'],
    anchor: 'palm',
    shape: 'emitter',
    span: 1.3,
    color: 0x9df1ff,
  },
  {
    id: 'launcher',
    name: '손목 사출기',
    words: ['사출기', '웹슈터', '슈터', '손목', '발사대', 'launcher'],
    anchor: 'wrist',
    shape: 'launcher',
    span: 1.5,
    color: 0xff7a6d,
  },
  {
    id: 'visor',
    name: '눈가리개',
    words: ['바이저', '눈가리개', '고글', '헬멧', '안경', 'visor'],
    anchor: 'head',
    shape: 'visor',
    span: 1.15,
    color: 0x5fe3ff,
  },
  {
    id: 'core',
    name: '가슴 코어',
    words: ['코어', '가슴', '반응로', '리액터', 'core'],
    anchor: 'chest',
    shape: 'core',
    span: 0.55,
    color: 0xbff6ff,
  },
  {
    id: 'drone',
    name: '떠 있는 드론',
    words: ['드론', '위성', '보조기', '떠있는', 'drone'],
    anchor: 'space',
    shape: 'drone',
    span: 0.26,
    color: 0xc8a8ff,
  },
];

/** 들은 말에 장비 이름이 들어 있으면 그 장비를 돌려준다. */
export function findGear(said: string): Gear | null {
  const text = said.toLowerCase().replace(/\s+/g, '');
  if (text === '') return null;
  for (const gear of GEAR_LIST) {
    if (gear.words.some((word) => text.includes(word))) return gear;
    if (text.includes(gear.name.replace(/\s+/g, ''))) return gear;
  }
  return null;
}

/**
 * 장비를 지금 몸(또는 공간)에 맞춰 어디에 얼마나 크게 놓을지 계산한다.
 * @param hand 손가락 점 21개 (이미 거울 반전을 마친 화면 좌표). 없으면 손 장비는 안 보인다.
 * @param face 얼굴 상자. 없으면 머리·가슴 장비는 안 보인다.
 */
export function fitGear(gear: Gear, hand: readonly HandPoint[] | null, face: FaceBox | null): Placement {
  switch (gear.anchor) {
    case 'space':
      return { visible: true, x: 0.78, y: 0.3, depth: 0, roll: 0, size: gear.span };
    case 'head':
      if (!face) return HIDDEN;
      return {
        visible: true,
        x: face.x,
        y: face.y - face.height * 0.08,
        depth: 0,
        roll: 0,
        size: face.width * gear.span,
      };
    case 'chest':
      if (!face) return HIDDEN;
      return {
        visible: true,
        x: face.x,
        y: face.y + face.height * 1.45,
        depth: 0,
        roll: 0,
        size: face.width * gear.span,
      };
    default:
      return fitToHand(gear, hand);
  }
}

function fitToHand(gear: Gear, hand: readonly HandPoint[] | null): Placement {
  const wrist = hand?.[WRIST];
  const palm = hand?.[MIDDLE_MCP];
  const index = hand?.[INDEX_MCP];
  const pinky = hand?.[PINKY_MCP];
  if (!hand || hand.length < 21 || !wrist || !palm || !index || !pinky) return HIDDEN;

  const handSize = Math.hypot(palm.x - wrist.x, palm.y - wrist.y);
  if (handSize <= 1e-5) return HIDDEN;

  // 손목 → 손바닥 방향이 손이 향한 쪽. 장비는 이 축에 맞춰 눕는다.
  const alongX = palm.x - wrist.x;
  const alongY = palm.y - wrist.y;
  const roll = Math.atan2(alongY, alongX);
  const depth = (wrist.z + palm.z) / 2;
  const size = handSize * gear.span;

  if (gear.anchor === 'palm') {
    return {
      visible: true,
      x: (wrist.x + index.x + pinky.x) / 3,
      y: (wrist.y + index.y + pinky.y) / 3,
      depth,
      roll,
      size,
    };
  }
  if (gear.anchor === 'wrist') {
    return { visible: true, x: wrist.x, y: wrist.y, depth, roll, size };
  }
  // 팔뚝: 손목에서 손가락 반대쪽으로 조금 더 내려간 자리
  const back = handSize * 0.85;
  return {
    visible: true,
    x: wrist.x - (alongX / handSize) * back,
    y: wrist.y - (alongY / handSize) * back,
    depth,
    roll,
    size,
  };
}
