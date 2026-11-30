import { describe, expect, it } from 'vitest';
import type { SetLog } from '../domain/types';
import { effectiveSuperset, pairSuperset, supersetPartner, unpairSuperset, workingCount } from './workoutExtras';

const s = (exerciseId: string, extra: Partial<SetLog> = {}): SetLog => ({ sessionId: 1, exerciseId, order: 0, weight: 10, reps: 10, rir: 2, completedAt: 0, ...extra });

describe('드랍세트', () => {
  it('완료 세트 수에는 워밍업·드랍세트를 세지 않음', () => {
    expect(workingCount([s('a'), s('a', { drop: true }), s('a', { warmup: true }), s('a')])).toBe(2);
  });
});

describe('슈퍼세트', () => {
  it('두 종목을 다음 빈 글자로 묶음', () => {
    const m = pairSuperset({}, 'a', 'b');
    expect(m).toEqual({ a: 'A', b: 'A' });
    expect(pairSuperset(m, 'c', 'd')).toEqual({ a: 'A', b: 'A', c: 'B', d: 'B' });
  });
  it('이미 묶인 종목을 다른 종목과 묶으면 예전 짝은 풀림', () => {
    expect(pairSuperset({ a: 'A', b: 'A' }, 'a', 'c')).toEqual({ a: 'A', c: 'A', b: '' });
  });
  it('풀면 짝도 같이 풀림 (빈 글자 = 루틴 설정도 무시)', () => {
    expect(unpairSuperset({ a: 'A', b: 'A' }, 'a')).toEqual({ a: '', b: '' });
  });
  it('세션 설정이 루틴 설정보다 우선', () => {
    const routine = { a: 'A', b: 'A' };
    expect(effectiveSuperset(routine, undefined)).toEqual({ a: 'A', b: 'A' });
    expect(effectiveSuperset(routine, { a: '', b: '' })).toEqual({});
    expect(effectiveSuperset({}, { c: 'B', d: 'B' })).toEqual({ c: 'B', d: 'B' });
  });
  it('짝 찾기', () => {
    expect(supersetPartner({ a: 'A', b: 'A', c: 'B' }, 'a')).toBe('b');
    expect(supersetPartner({ a: 'A', b: 'A', c: 'B' }, 'c')).toBeUndefined();
  });
});
