import { describe, expect, it } from 'vitest';
import type { SetLog, WorkoutSession } from '../domain/types';
import { reviewSession } from './sessionReview';
import { DAY_MS } from './volume';

const T0 = Date.UTC(2026, 0, 5, 10);
let id = 1;

function rows(sessionId: number, at: number, exerciseId: string, list: [number, number, number, number?][], extra: Partial<SetLog> = {}): SetLog[] {
  return list.map(([weight, reps, rir, restSec], i) => ({ id: id++, sessionId, exerciseId, order: i, weight, reps, rir, restSec, completedAt: at + i * 180_000, ...extra }));
}

const sess = (sid: number, at: number, extra: Partial<WorkoutSession> = {}): WorkoutSession => ({ id: sid, startedAt: at, endedAt: at + 60 * 60_000, ...extra });

describe('오늘 운동 규칙 기반 피드백', () => {
  it('지난번 처방 목표를 달성했는지, 추정 1RM 변화, 다음 목표를 알려줌', () => {
    const prev = rows(1, T0 - 4 * DAY_MS, 'bench_press', [[80, 7, 2], [80, 7, 2], [80, 7, 2]]);
    const today = rows(2, T0, 'bench_press', [[80, 8, 2, 150], [80, 8, 2, 150], [80, 8, 2, 150]]);
    const r = reviewSession({ sessionId: 2, sessions: [sess(1, T0 - 4 * DAY_MS), sess(2, T0)], sets: [...prev, ...today], programs: [], checkins: [] })!;
    const bench = r.exercises.find((e) => e.exerciseId === 'bench_press')!;
    expect(bench.summary).toBe('80kg × 8 · 8 · 8');
    expect(bench.lines.some((l) => l.tone === 'good' && l.text.includes('목표') && l.text.includes('달성'))).toBe(true);
    expect(bench.lines.some((l) => l.text.includes('추정 1RM') && l.text.includes('+'))).toBe(true);
    expect(bench.next).toContain('82.5kg');
    expect(r.headline).toContain('1/1');
  });

  it('목표 미달·세트 간 반복 급감 + 짧은 휴식을 짚어줌', () => {
    const prev = rows(1, T0 - 4 * DAY_MS, 'bench_press', [[80, 8, 2], [80, 8, 2], [80, 8, 2]]);
    const today = rows(2, T0, 'bench_press', [[82.5, 7, 1, 50], [82.5, 5, 0, 50], [82.5, 4, 0, 50]]);
    const r = reviewSession({ sessionId: 2, sessions: [sess(1, T0 - 4 * DAY_MS), sess(2, T0)], sets: [...prev, ...today], programs: [], checkins: [] })!;
    const lines = r.exercises[0]!.lines;
    expect(lines.some((l) => l.tone === 'warn' && l.text.includes('미달'))).toBe(true);
    const rest = lines.find((l) => l.text.includes('휴식'))!;
    expect(rest.tone).toBe('warn');
    expect(rest.citations).toContain('singer2024');
  });

  it('첫 기록은 기준점, RIR 4 이상 세트는 자극이 약하다고 알려줌', () => {
    const today = rows(2, T0, 'cable_fly', [[20, 12, 5], [20, 12, 5]]);
    const r = reviewSession({ sessionId: 2, sessions: [sess(2, T0)], sets: today, programs: [], checkins: [] })!;
    const lines = r.exercises[0]!.lines;
    expect(lines.some((l) => l.text.includes('첫 기록'))).toBe(true);
    expect(lines.some((l) => l.tone === 'warn' && l.text.includes('RIR 4'))).toBe(true);
  });

  it('계획 세트보다 적게 했으면 알려주고, 오늘 한 부위의 주간 볼륨 상태를 정리', () => {
    const program = { id: 7, name: 'p', splitId: 'x', mesoStart: T0 - 3 * DAY_MS, mesoWeeks: 4, createdAt: 0, active: true, days: [{ id: 'd1', name: '가슴', exercises: [{ exerciseId: 'bench_press', sets: 4, repMin: 6, repMax: 10, restSec: 150 }] }] };
    const today = rows(2, T0, 'bench_press', [[80, 8, 2], [80, 8, 2]]);
    const r = reviewSession({ sessionId: 2, sessions: [sess(2, T0, { programId: 7, dayId: 'd1' })], sets: today, programs: [program as never], checkins: [] })!;
    expect(r.exercises[0]!.lines.some((l) => l.text.includes('계획 4세트 중 2세트'))).toBe(true);
    expect(r.overall.some((l) => l.text.includes('가슴'))).toBe(true);
  });

  it('횟수는 목표보다 적어도 RIR 여유가 충분했으면 달성으로 보고, 더 밀어붙이라고 안내', () => {
    const prev = rows(1, T0 - 4 * DAY_MS, 'triceps_pushdown', [[30, 12, 2], [30, 12, 2]]);
    const today = rows(2, T0, 'triceps_pushdown', [[30, 12, 4], [30, 12, 5]]);
    const r = reviewSession({ sessionId: 2, sessions: [sess(1, T0 - 4 * DAY_MS), sess(2, T0)], sets: [...prev, ...today], programs: [], checkins: [] })!;
    const lines = r.exercises[0]!.lines;
    expect(r.exercises[0]!.met).toBe(true);
    expect(lines.some((l) => l.text.includes('미달'))).toBe(false);
    expect(lines.some((l) => l.text.includes('여유'))).toBe(true);
  });

  it('개인 최고 기록이면 축하', () => {
    const prev = rows(1, T0 - 4 * DAY_MS, 'squat', [[100, 5, 2]]);
    const today = rows(2, T0, 'squat', [[110, 6, 2]]);
    const r = reviewSession({ sessionId: 2, sessions: [sess(1, T0 - 4 * DAY_MS), sess(2, T0)], sets: [...prev, ...today], programs: [], checkins: [] })!;
    expect(r.exercises[0]!.lines.some((l) => l.text.includes('최고'))).toBe(true);
    expect(r.prs).toBe(1);
  });

  it('세트가 없는 세션은 null', () => {
    expect(reviewSession({ sessionId: 9, sessions: [sess(9, T0)], sets: [], programs: [], checkins: [] })).toBeNull();
  });
});
