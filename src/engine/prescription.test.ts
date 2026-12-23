import { expect, it } from 'vitest';
import type { SetLog } from '../domain/types';
import { buildContext, planExercise } from './planner';
import { generateProgram } from './splits';
import { replaceInProgram } from './swap';
import { DAY_MS, WEEK_MS } from './volume';

const program = { ...generateProgram({ daysPerWeek: 4, sessionMinutes: 75, priorities: [], now: 0 }), id: 1 };
const deload = program.mesoStart + program.mesoWeeks * WEEK_MS;
const normal = deload - DAY_MS;
const pe = { exerciseId: 'bench_press', sets: 4, repMin: 8, repMax: 12, restSec: 150 };
function log(exerciseId: string, weight: number, reps: number, completedAt = normal): SetLog {
  return { exerciseId, weight, reps, completedAt, sessionId: completedAt, order: 0, rir: 2 };
}
function context(sets: SetLog[], now = normal + 1000) {
  return buildContext({ program, sets, now, checkins: [] });
}

it.each(['pull_up', 'dips'])('%s 맨몸 하한 미달은 반복부터 쌓는다', (id) => {
  expect(planExercise(context([log(id, 0, 5)]), id, { ...pe, exerciseId: id })!.suggestion)
    .toMatchObject({ action: 'hold', weight: 0, repsTarget: 6 });
});

const history = ['bench_press', 'squat'].flatMap(id => [log(id, 100, 9), log(id, 90, 8, deload)]);
it('두 번째 디로딩과 다음 사이클 모두 일반 세션 기준', () => {
  const weight = (now: number) => planExercise(context(history, now), pe.exerciseId, pe)!.suggestion.weight;
  expect(weight(deload + DAY_MS)).toBe(90);
  expect(weight(deload + WEEK_MS)).toBe(100);
});
it('디로딩 중 두 종목의 감량으로 다음 주 디로딩을 재권장하지 않는다', () => {
  expect(context(history, deload + WEEK_MS).advice.recommend).toBe(false);
});

it('교체 시 목표만 제거하고 슈퍼세트는 유지한다', () => {
  const day = { id: 'a', name: 'A', exercises: [{ ...pe, targetWeight: 100, targetReps: 9, superset: 'A' }] };
  const result = replaceInProgram({ ...program, days: [day] }, day.id, pe.exerciseId, 'dips');
  const swapped = result.days[0]!.exercises[0]!;
  expect(swapped).not.toHaveProperty('targetWeight');
  expect(swapped).not.toHaveProperty('targetReps');
  expect(swapped.superset).toBe('A');
});

it.each([[12, 25], [5, 35], [10, 30]] as const)('어시스트 %i회 보조 무게', (reps, weight) => {
  const exerciseId = 'assisted_pull_up';
  expect(planExercise(context([log(exerciseId, 30, reps)]), exerciseId, { ...pe, exerciseId })!.suggestion.weight).toBe(weight);
});
it('어시스트 디로딩은 보조를 늘린다', () => {
  expect(planExercise(context([log('assisted_dip', 30, 9)], deload), 'assisted_dip')!.suggestion.weight).toBe(35);
});

it.each([undefined, 100])('기록 없는 디로딩 (시작 무게 %s)', (targetWeight) => {
  expect(planExercise(context([], deload), pe.exerciseId, { ...pe, targetWeight })!.suggestion)
    .toMatchObject({ action: 'deload', sets: 2, rir: 4, weight: targetWeight ? 90 : null });
});
