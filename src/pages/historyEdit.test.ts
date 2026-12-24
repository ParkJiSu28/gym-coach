import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetLog } from '../domain/types';
import { createPendingDelete, manualEntryTarget, nextWorkInput, summarizeSets } from './LogPage';

const set = (over: Partial<SetLog> = {}): SetLog => ({ id: 1, sessionId: 1, exerciseId: 'bench_press', order: 0, weight: 60, reps: 8, rir: 2, completedAt: 1000, ...over });
const suggestion = { weight: 62.5, repsTarget: 6 };

describe('다음 작업 세트 입력값', () => {
  it('워밍업만 했으면 워밍업 무게가 아니라 처방 무게', () => {
    expect(nextWorkInput({ done: [set({ weight: 20, reps: 15, warmup: true })], suggestion, bodyweight: false })).toEqual({ weight: 62.5, reps: 6 });
  });

  it('드랍 세트 뒤에는 마지막 작업 세트 값', () => {
    expect(nextWorkInput({ done: [set(), set({ weight: 40, reps: 12, drop: true })], suggestion, bodyweight: false })).toEqual({ weight: 60, reps: 8 });
  });

  it('처방 무게가 없으면 지난번 작업 세트 (드랍 제외), 그것도 없으면 기본값', () => {
    const none = { weight: null, repsTarget: 10 };
    expect(nextWorkInput({ done: [], suggestion: none, lastTime: [set({ weight: 55 }), set({ weight: 30, drop: true })], bodyweight: false }).weight).toBe(55);
    expect(nextWorkInput({ done: [], suggestion: none, bodyweight: false }).weight).toBe(20);
    expect(nextWorkInput({ done: [], suggestion: none, bodyweight: true }).weight).toBe(0);
  });
});

describe('운동 요약', () => {
  it('워밍업은 세트 수·총량에서 빼고 따로 센다', () => {
    const s = summarizeSets([set({ weight: 20, reps: 10, warmup: true }), set(), set({ weight: 40, reps: 10, drop: true }), set({ exerciseId: 'squat', weight: 100, reps: 5 })]);
    expect(s).toMatchObject({ sets: 3, warmups: 1, tonnage: 60 * 8 + 40 * 10 + 100 * 5 });
    expect(s.exercises.map((e) => e.id)).toEqual(['bench_press', 'squat']);
  });
});

describe('직접 입력 세트를 붙일 세션', () => {
  const at = (d: number, h: number) => new Date(2026, 0, d, h).getTime();
  it('같은 날의 첫 직접 입력 세션만 (앱으로 기록한 세션·다른 날 제외)', () => {
    const sessions = [
      { id: 1, startedAt: at(5, 9) },
      { id: 2, startedAt: at(5, 13), manual: true },
      { id: 3, startedAt: at(5, 12), manual: true },
      { id: 4, startedAt: at(6, 12), manual: true },
    ];
    expect(manualEntryTarget(sessions, at(5, 20))).toBe(3);
    expect(manualEntryTarget(sessions, at(7, 12))).toBeUndefined();
  });
});

describe('세트 삭제 되돌리기', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function setup() {
    const deleted: number[] = [];
    const shown: (number | null)[] = [];
    const q = createPendingDelete(
      async (s) => void deleted.push(s.id!),
      (s) => shown.push(s?.id ?? null),
      1000,
    );
    return { q, deleted, shown };
  }

  it('시간 안에 되돌리면 지우지 않는다', () => {
    const { q, deleted, shown } = setup();
    q.remove(set({ id: 7 }));
    vi.advanceTimersByTime(999);
    expect(q.undo()?.id).toBe(7);
    vi.advanceTimersByTime(5000);
    expect(deleted).toEqual([]);
    expect(shown).toEqual([7, null]);
  });

  it('시간이 지나면 한 번만 지우고, 그 뒤 되돌리기는 아무 일도 없다', async () => {
    const { q, deleted } = setup();
    q.remove(set({ id: 7 }));
    vi.advanceTimersByTime(1000);
    expect(q.undo()).toBeNull();
    await q.flush();
    expect(deleted).toEqual([7]);
  });

  it('연달아 지우면 앞의 것은 확정되고 마지막 것만 되돌릴 수 있다', () => {
    const { q, deleted } = setup();
    q.remove(set({ id: 7 }));
    q.remove(set({ id: 8 }));
    expect(deleted).toEqual([7]);
    expect(q.undo()?.id).toBe(8);
    vi.advanceTimersByTime(5000);
    expect(deleted).toEqual([7]);
  });

  it('flush 는 진행 중인 삭제가 끝날 때까지 기다린다 (다음 세트 저장·운동 종료 전)', async () => {
    let finish = () => {};
    const q = createPendingDelete(() => new Promise<void>((res) => (finish = res)), () => {}, 1000);
    q.remove(set());
    vi.advanceTimersByTime(1000);
    let settled = false;
    const waiting = q.flush().then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    finish();
    await waiting;
    expect(settled).toBe(true);
  });
});
