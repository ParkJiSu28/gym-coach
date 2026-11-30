import { describe, expect, it } from 'vitest';
import type { Program, SetLog, WorkoutSession } from '../domain/types';
import { weekSummary } from './weekSummary';

const DAY = 86_400_000;
const NOW = new Date(2026, 10, 30, 20).getTime();
const prog = { id: 1, active: true, days: [{ id: 'a', name: '상체A', exercises: [] }] } as unknown as Program;
const sessions: WorkoutSession[] = [
  { id: 1, startedAt: NOW - 2 * DAY, endedAt: NOW - 2 * DAY + 60 * 60_000, programId: 1, dayId: 'a' },
  { id: 2, startedAt: NOW - 10 * DAY, endedAt: NOW - 10 * DAY + 60 * 60_000 },
  { id: 3, startedAt: NOW - 1 * DAY, endedAt: NOW - 1 * DAY + 30 * 60_000 },
];
const st = (id: number, sessionId: number, exerciseId: string, weight: number, reps: number, extra: Partial<SetLog> = {}): SetLog => ({
  id,
  sessionId,
  exerciseId,
  order: id,
  weight,
  reps,
  rir: 2,
  completedAt: sessions.find((x) => x.id === sessionId)!.startedAt + id,
  ...extra,
});
const sets = [st(1, 1, 'bench_press', 60, 8), st(2, 1, 'bench_press', 62.5, 6), st(3, 1, 'bench_press', 20, 10, { warmup: true }), st(4, 2, 'squat', 100, 5), st(5, 3, 'lat_pulldown', 50, 10)];

describe('최근 7일 요약', () => {
  const w = weekSummary(NOW, { programs: [prog], sessions, sets });
  it('7일 안의 세션만, 최신순', () => {
    expect(w.sessions.map((s) => s.id)).toEqual([3, 1]);
  });
  it('세션별 루틴명·시간·세트·종목 최고 세트 (워밍업 제외)', () => {
    const s1 = w.sessions.find((s) => s.id === 1)!;
    expect(s1.label).toBe('상체A');
    expect(s1.minutes).toBe(60);
    expect(s1.sets).toBe(2);
    expect(s1.tonnage).toBe(60 * 8 + 62.5 * 6);
    expect(s1.exercises).toEqual([{ id: 'bench_press', name: '바벨 벤치프레스', sets: 2, top: '62.5kg×6' }]);
    expect(w.sessions.find((s) => s.id === 3)!.label).toBe('자유 운동');
  });
  it('합계와 부위별 세트', () => {
    expect(w.totals).toEqual({ sessions: 2, sets: 3, tonnage: 60 * 8 + 62.5 * 6 + 500, minutes: 90 });
    expect(w.muscles.chest).toBe(2);
    expect(w.muscles.lats).toBe(1);
  });
});
