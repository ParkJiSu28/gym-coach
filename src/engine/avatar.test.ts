import { describe, expect, it } from 'vitest';
import type { SetLog } from '../domain/types';
import { avatarGrowth, buildAvatar, GEAR, STAGES } from './avatar';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 2, 12);
let id = 1;
const sets = (exerciseId: string, n: number, daysAgo: number, extra: Partial<SetLog> = {}): SetLog[] =>
  Array.from({ length: n }, (_, i) => ({ id: id++, sessionId: 1000 + daysAgo, exerciseId, order: i, weight: 60, reps: 8, rir: 2, completedAt: NOW - daysAgo * DAY + i * 60_000, ...extra }));

describe('캐릭터 성장 (기록 기반)', () => {
  it('기록이 없으면 멸치(무직), 모든 부위 0', () => {
    const g = avatarGrowth([], NOW);
    expect(g.stage).toBe(0);
    expect(STAGES[g.stage]!.name).toBe('멸치');
    expect(Object.values(g.level).every((v) => v === 0)).toBe(true);
  });

  it('한 부위만 하면 그 부위만 자라고, 워밍업·RIR 5 이상은 안 셈', () => {
    const g = avatarGrowth([...sets('bench_press', 60, 10), ...sets('squat', 30, 10, { warmup: true }), ...sets('squat', 30, 10, { rir: 6 })], NOW);
    expect(g.level.chest).toBeGreaterThan(0.2);
    expect(g.level.legs).toBe(0);
    expect(g.level.chest).toBeGreaterThan(g.level.back);
  });

  it('최근 3일 안에 운동한 부위는 펌핑 표시', () => {
    const g = avatarGrowth([...sets('bench_press', 5, 1), ...sets('squat', 5, 6)], NOW);
    expect(g.pumped).toContain('chest');
    expect(g.pumped).not.toContain('legs');
  });

  it('많이 할수록 단계가 오르고 최대치는 1을 넘지 않음', () => {
    const lots = ['bench_press', 'lat_pulldown', 'barbell_row', 'ohp', 'lateral_raise', 'barbell_curl', 'triceps_pushdown', 'squat', 'rdl', 'standing_calf_raise', 'cable_crunch'].flatMap((e) => sets(e, 600, 20));
    const g = avatarGrowth(lots, NOW);
    expect(g.stage).toBeGreaterThanOrEqual(3);
    expect(Math.max(...Object.values(g.level))).toBeLessThanOrEqual(1);
  });

  it('전직 단계별 장비 해금', () => {
    expect(GEAR.filter((x) => x.at <= 0)).toHaveLength(0);
    expect(GEAR.filter((x) => x.at <= 1).map((x) => x.id)).toEqual(['shoes', 'gloves']);
    expect(GEAR.filter((x) => x.at <= 4)).toHaveLength(GEAR.length);
  });

  it('그림: 초반은 픽셀, 진 각성은 일러스트', () => {
    const lv = { chest: 0.3, back: 0.3, shoulders: 0.3, arms: 0.3, legs: 0.3, core: 0.3 };
    const pix = buildAvatar(lv, [], 0, '#c6ff3d');
    expect(pix.runs.length).toBeGreaterThan(20);
    expect(pix.shapes).toHaveLength(0);
    const hd = buildAvatar(lv, [], 3, '#c6ff3d');
    expect(hd.runs.length).toBeGreaterThan(pix.runs.length);
    const real = buildAvatar(lv, [], 4, '#c6ff3d');
    expect(real.runs).toHaveLength(0);
    expect(real.shapes.length).toBeGreaterThan(20);
  });
});
