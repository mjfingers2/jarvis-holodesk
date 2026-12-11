/**
 * "계산기 켜줘", "민수한테 전화해줘" 같은 기계 조작 명령을 알아본다.
 * 실제로 여는 일은 맥 앱 쪽에서 하고, 여기서는 "무엇을 하라는 건지" 만 가린다.
 * 밖에서 쓰는 것: parseSystem 하나.
 */

export type SystemJob =
  | { readonly kind: 'open'; readonly app: string; readonly label: string }
  | { readonly kind: 'call'; readonly who: string; readonly video: boolean }
  | { readonly kind: 'search'; readonly query: string };

interface AppEntry {
  readonly label: string;
  /** 맥에서 실제로 여는 이름 */
  readonly app: string;
  readonly words: readonly string[];
}

const APPS: readonly AppEntry[] = [
  { label: '계산기', app: 'Calculator', words: ['계산기', 'calculator'] },
  { label: '사파리', app: 'Safari', words: ['사파리', '브라우저', 'safari'] },
  { label: '메모', app: 'Notes', words: ['메모', 'notes'] },
  { label: '캘린더', app: 'Calendar', words: ['캘린더', '달력', 'calendar'] },
  { label: '메시지', app: 'Messages', words: ['메시지', '문자', 'messages'] },
  { label: '메일', app: 'Mail', words: ['메일', 'mail'] },
  { label: '음악', app: 'Music', words: ['음악', '노래', 'music'] },
  { label: '사진', app: 'Photos', words: ['사진앱', 'photos'] },
  { label: '지도', app: 'Maps', words: ['지도', 'maps'] },
  { label: '날씨', app: 'Weather', words: ['날씨앱', 'weather'] },
  { label: '미리보기', app: 'Preview', words: ['미리보기', 'preview'] },
  { label: '터미널', app: 'Terminal', words: ['터미널', 'terminal'] },
  { label: '파인더', app: 'Finder', words: ['파인더', '파일', 'finder'] },
  { label: '설정', app: 'System Settings', words: ['시스템설정', '환경설정', 'settings'] },
  { label: '페이스타임', app: 'FaceTime', words: ['페이스타임', 'facetime'] },
];

const OPEN_WORDS = ['켜', '열', '실행', '띄워', '열어', 'open'];
const CALL_WORDS = ['전화', '통화', '걸어', 'call'];
const VIDEO_WORDS = ['영상', '화상', '페이스타임'];
const SEARCH_WORDS = ['검색', '찾아줘', '구글', 'search'];

/** 이름 뒤에 붙는 조사들. 떼어내야 사람 이름만 남는다 */
const PARTICLES = ['한테', '에게', '께', '하고', '이랑', '랑', '에', '한', '번'];

/** @returns 기계 조작 명령이면 그 내용, 아니면 null */
export function parseSystem(said: string): SystemJob | null {
  const text = said.trim();
  if (text === '') return null;
  const squished = text.toLowerCase().replace(/\s+/g, '');

  if (CALL_WORDS.some((word) => squished.includes(word))) {
    const who = takeName(text);
    if (who !== '') {
      return { kind: 'call', who, video: VIDEO_WORDS.some((word) => squished.includes(word)) };
    }
  }

  if (OPEN_WORDS.some((word) => squished.includes(word))) {
    for (const entry of APPS) {
      if (entry.words.some((word) => squished.includes(word))) {
        return { kind: 'open', app: entry.app, label: entry.label };
      }
    }
  }

  if (SEARCH_WORDS.some((word) => squished.includes(word))) {
    const query = text
      .replace(/구글|검색(해줘|해|좀)?|찾아줘|search/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (query !== '') return { kind: 'search', query };
  }

  return null;
}

/** "민수한테 전화해줘" 에서 "민수" 만 꺼낸다. */
function takeName(said: string): string {
  const words = said.split(/\s+/);
  for (const word of words) {
    if (CALL_WORDS.some((call) => word.includes(call))) continue;
    let name = word;
    for (const particle of PARTICLES) {
      if (name.endsWith(particle) && name.length > particle.length) {
        name = name.slice(0, -particle.length);
        break;
      }
    }
    name = name.replace(/[^가-힣a-zA-Z0-9+-]/g, '');
    if (name.length >= 2) return name;
  }
  return '';
}
