import { describe, expect, it } from 'vitest';
import { makeProduct } from './product';

describe('makeProduct', () => {
  it('두 이름으로 신제품 이름과 3단계를 만든다', () => {
    const product = makeProduct('육개장 사발면', '모래시계');
    expect(product.name).toBe('모래시계 올린 육개장 사발면');
    expect(product.steps).toHaveLength(3);
    expect(product.steps[0]).toContain('육개장 사발면');
  });

  it('같은 입력이면 늘 같은 결과', () => {
    expect(makeProduct('컵', '뚜껑')).toEqual(makeProduct('컵', '뚜껑'));
  });

  it('이름이 비어 있으면 기본 이름을 쓴다', () => {
    expect(makeProduct('   ', '')).toEqual(makeProduct('물건 1', '물건 2'));
  });
});
