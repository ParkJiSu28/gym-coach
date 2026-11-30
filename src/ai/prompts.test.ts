import { describe, expect, it } from 'vitest';
import type { Program, SetLog, WorkoutSession } from '../domain/types';
import { routineSystemPrompt, SAVE_ROUTINE_TOOL, sessionAnalysisInput, toolInputToPlan, weeklyAnalysisInput } from './prompts';

const DAY = 86_400_000;
const NOW = new Date(2026, 10, 30, 20).getTime();
const prog = {
  id: 1,
  name: 'p',
  active: true,
  createdAt: 0,
  mesoStart: 0,
  mesoWeeks: 4,
  priorities: [],
  splitId: 'upper_lower',
  days: [{ id: 'a', name: '상체A', exercises: [{ exerciseId: 'bench_press', sets: 3, repMin: 6, repMax: 10, restSec: 150 }] }],
} as Program;
const sessions: WorkoutSession[] = [
  { id: 1, startedAt: NOW - 8 * DAY, endedAt: NOW - 8 * DAY + 50 * 60_000, programId: 1, dayId: 'a' },
  { id: 2, startedAt: NOW - 60 * 60_000, endedAt: NOW, programId: 1, dayId: 'a', superset: { bench_press: 'A', lat_pulldown: 'A' } },
];
const st = (id: number, sessionId: number, exerciseId: string, weight: number, reps: number, extra: Partial<SetLog> = {}): SetLog => ({
  id,
  sessionId,
  exerciseId,
  order: id,
  weight,
  reps,
  rir: 2,
  completedAt: sessions.find((x) => x.id === sessionId)!.startedAt + id * 1000,
  ...extra,
});
const sets = [st(1, 1, 'bench_press', 57.5, 8), st(2, 2, 'bench_press', 60, 8), st(3, 2, 'bench_press', 40, 10, { drop: true }), st(4, 2, 'lat_pulldown', 50, 10)];
const data = { programs: [prog], sessions, sets, notes: [{ exerciseId: 'bench_press', text: '어깨 통증 주의', updatedAt: 0 }], now: NOW };

describe('운동 후 분석에 보낼 글', () => {
  const t = sessionAnalysisInput(2, data);
  it('오늘 세트 (드랍세트·슈퍼세트 표시) 와 루틴 계획', () => {
    expect(t).toContain('상체A');
    expect(t).toContain('60kg×8회');
    expect(t).toContain('드랍');
    expect(t).toContain('슈퍼세트 A');
    expect(t).toContain('계획 3세트 6-10회');
  });
  it('지난번 같은 종목과 종목 메모, 7일 부위별 세트', () => {
    expect(t).toContain('57.5kg×8');
    expect(t).toContain('어깨 통증 주의');
    expect(t).toMatch(/부위별/);
  });
});

describe('주간 분석에 보낼 글', () => {
  it('최근 7일 세션과 부위별 세트, 지난 코멘트 요약', () => {
    const t = weeklyAnalysisInput(NOW, data, [{ kind: 'session', sessionId: 2, text: '벤치 좋음', createdAt: NOW }]);
    expect(t).toContain('상체A');
    expect(t).toContain('가슴');
    expect(t).toContain('벤치 좋음');
    expect(t).not.toContain('57.5kg×8회'); // 7일 넘은 세션은 제외
  });
});

describe('루틴 상담', () => {
  it('시스템 글에 종목 목록·내 기록·등록 도구 사용법', () => {
    const t = routineSystemPrompt(data);
    expect(t).toContain('save_routine');
    expect(t).toContain('바벨 벤치프레스');
    expect(t).toContain('상체A');
  });
  it('도구는 strict 스키마', () => {
    expect(SAVE_ROUTINE_TOOL.name).toBe('save_routine');
    expect(SAVE_ROUTINE_TOOL.strict).toBe(true);
  });
  it('도구 입력 → 앱 루틴 (이름으로 종목 매칭, 무게 null 은 생략, 세트 1~10)', () => {
    const plan = toolInputToPlan({
      summary: 's',
      days: [
        {
          name: '상체A',
          exercises: [
            { name: '바벨 벤치프레스', sets: 4, repMin: 6, repMax: 10, restSec: 150, weightKg: 60 },
            { name: '없는운동이름', sets: 99, repMin: 8, repMax: 12, restSec: 90, weightKg: null },
          ],
        },
      ],
    });
    expect(plan.days[0]!.items[0]).toEqual({ rawName: '바벨 벤치프레스', exerciseId: 'bench_press', sets: 4, repMin: 6, repMax: 10, weight: 60, restSec: 150 });
    expect(plan.days[0]!.items[1]).toMatchObject({ exerciseId: null, sets: 10 });
    expect(plan.days[0]!.items[1]).not.toHaveProperty('weight');
  });
});
