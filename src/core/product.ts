/**
 * 스캔한 물건 두 개로 "신제품 카드" 글귀를 만든다.
 * AI 가 아니라 정해진 틀로 채우는 거라, 같은 입력이면 늘 같은 결과가 나온다.
 * 밖에서 쓰는 것: makeProduct 하나.
 */

export interface Product {
  readonly name: string;
  readonly steps: readonly [string, string, string];
}

function trimName(raw: string, fallback: string): string {
  const name = raw.trim();
  return name === '' ? fallback : name;
}

/**
 * @param bottom 아래에 깔리는 물건 이름
 * @param top 위에 올라가는 물건 이름
 */
export function makeProduct(bottom: string, top: string): Product {
  const base = trimName(bottom, '물건 1');
  const cap = trimName(top, '물건 2');
  return {
    name: `${cap} 올린 ${base}`,
    steps: [
      `1 · ${base} 를 책상에 놓기`,
      `2 · 그 위에 ${cap} 를 덮기`,
      `3 · 뒤집어 올리면 완성`,
    ],
  };
}
