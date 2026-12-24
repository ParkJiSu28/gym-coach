import { beforeEach, afterEach, expect, it } from 'vitest';
import { GymDB, manualProgram, programError, saveActiveProgram, setSessionOrder, setSessionRest, setSessionSets, setSessionSuperset, startSession, updateActiveProgram } from './db';

const db = new GymDB('manual-program-test');
beforeEach(async () => { await db.open(); });
afterEach(() => db.delete());

function routine() {
  const p = manualProgram(100);
  p.name = '직접 작성';
  p.days[0]!.exercises.push({ exerciseId: 'bench_press', sets: 4, repMin: 6, repMax: 8, restSec: 90 });
  return p;
}

it('빈 이름, 빈 운동일, 잘못된 반복 범위를 막는다', () => {
  const p = routine();
  expect(programError(p)).toBeUndefined();
  expect(programError({ ...p, name: ' ' })).toBeTruthy();
  expect(programError({ ...manualProgram(), name: 'A' })).toBeTruthy();
  p.days[0]!.exercises[0]!.repMin = 9;
  expect(programError(p)).toBeTruthy();
});

it('교체 전 초안은 비활성 루틴에도 저장하지 않는다', async () => {
  const id = await saveActiveProgram(routine(), db);
  const next = await saveActiveProgram({ ...routine(), name: '새 루틴' }, db);
  expect(await updateActiveProgram(id, { ...routine(), name: '초안' }, db)).toBe(false);
  expect((await db.programs.get(id))?.name).toBe('직접 작성');
  expect((await db.programs.get(next))?.name).toBe('새 루틴');
});

it('요일만 변경하고 기존 초안을 저장해도 일정과 주차를 보존한다', async () => {
  const p = routine();
  const id = await saveActiveProgram(p, db);
  await updateActiveProgram(id, { weekdays: [0, 3, 1] }, db);
  expect(await db.programs.get(id)).toEqual({ ...p, id, weekdays: [1, 3, 0] });
  await updateActiveProgram(id, { ...p, name: '수정' }, db);
  expect(await db.programs.get(id)).toEqual({ ...p, id, name: '수정', weekdays: [1, 3, 0] });
});

it('세션 저장 함수 자체는 원본을 변경하지 않는다', async () => {
  const p = routine();
  const programId = await saveActiveProgram(p, db);
  const sid = await startSession({ programId, dayId: p.days[0]!.id }, db);
  await setSessionOrder(sid, ['lat_pulldown', 'bench_press'], db);
  await setSessionRest(sid, 'bench_press', 120, db);
  await setSessionSets(sid, 'bench_press', 2, db);
  await setSessionSuperset(sid, { bench_press: 'A', lat_pulldown: 'A' }, db);
  expect(await db.programs.get(programId)).toEqual({ ...p, id: programId });
});

import { addSetToSession, finishSession, logSet, updateSet } from './db';
it('끝난 세션에 세트 추가, 워밍업 표시 수정', async () => {
  const sid = await startSession({}, db);
  const id = await logSet({ sessionId: sid, exerciseId: 'bench_press', weight: 60, reps: 8, rir: 2, rirEstimated: false }, db);
  await finishSession(sid, db);
  await addSetToSession({ sessionId: sid, exerciseId: 'bench_press', weight: 60, reps: 7, rir: 1, rirEstimated: false }, db);
  await updateSet(id, { warmup: true }, db);
  const sets = await db.sets.where('sessionId').equals(sid).sortBy('order');
  expect(sets.map((x) => [x.reps, !!x.warmup])).toEqual([[8, true], [7, false]]);
});
