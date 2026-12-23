import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseRoutinePlan, planToProgram } from '../engine/claudeBridge';
import { ManualRecordError } from '../engine/records';
import { parseRoutineText, routineToProgram } from '../engine/routineImport';
import { generateProgram } from '../engine/splits';
import {
  BackupError,
  cancelSession,
  deleteExerciseSets,
  deleteSession,
  exportAll,
  finishSession,
  GymDB,
  importAll,
  logSet,
  saveActiveProgram,
  saveAiNote,
  saveExerciseNote,
  startSession,
  validateBackup,
} from './db';

let database: GymDB;
let n = 0;
beforeEach(async () => {
  database = new GymDB(`safety-${n++}`);
  await database.open();
});
afterEach(async () => {
  await database.delete();
});

const set = (sessionId: number, over = {}) => ({ sessionId, exerciseId: 'bench_press', weight: 60, reps: 8, rir: 2, ...over });

async function orphanCount() {
  const ids = new Set((await database.sessions.toArray()).map((s) => s.id));
  return (await database.sets.toArray()).filter((s) => !ids.has(s.sessionId)).length;
}

/** 모든 표가 채워진 정상 백업 */
function goodBackup() {
  return {
    version: 1,
    exportedAt: 1,
    sessions: [{ id: 1, startedAt: 1000, endedAt: 2000, order: ['bench_press'], rest: { bench_press: 90 }, superset: { bench_press: '' } }],
    sets: [{ id: 1, sessionId: 1, exerciseId: 'bench_press', order: 0, weight: 60, reps: 8, rir: 2, completedAt: 1500 }],
    checkins: [{ id: 1, date: 1000, sleep: 3, soreness: 3, motivation: 3, stress: 3 }],
    programs: [{ id: 1, ...generateProgram({ daysPerWeek: 4, sessionMinutes: 60, priorities: ['chest'], now: 1000, weekdays: [1, 2, 4, 5] }) }],
    customExercises: [{ id: 'custom_1', name: '내 종목', equipment: 'machine', compound: false, muscles: { biceps: 1 }, increment: 2.5, custom: true }],
    notes: [{ exerciseId: 'bench_press', text: '메모', updatedAt: 1000 }],
    aiNotes: [{ id: 1, kind: 'session', sessionId: 1, text: '좋아요', createdAt: 1000 }],
  };
}
type Rows = Record<string, unknown>[];
type Loose = Record<string, Rows>;
const broken = (change: (b: Loose) => void) => {
  const b = JSON.parse(JSON.stringify(goodBackup())) as Loose;
  change(b);
  return b;
};
const firstExercise = (b: Loose) => (b.programs![0]!.days as { exercises: Rows }[])[0]!.exercises[0]!;

describe('1. validateBackup — 손상된 백업 거부', () => {
  it('정상 백업은 통과', () => {
    expect(() => validateBackup(goodBackup())).not.toThrow();
  });

  it.each<[string, (b: Loose) => void]>([
    ['세션 없는 세트', (b) => (b.sets![0]!.sessionId = 99)],
    ['세션 ID 중복', (b) => b.sessions!.push({ ...b.sessions![0]! })],
    ['세트 ID 중복', (b) => b.sets!.push({ ...b.sets![0]! })],
    ['체크인 ID 중복', (b) => b.checkins!.push({ ...b.checkins![0]! })],
    ['루틴 ID 중복', (b) => b.programs!.push({ ...b.programs![0]! })],
    ['종목 ID 중복', (b) => b.customExercises!.push({ ...b.customExercises![0]! })],
    ['메모 종목 중복', (b) => b.notes!.push({ ...b.notes![0]! })],
    ['AI 코멘트 ID 중복', (b) => b.aiNotes!.push({ ...b.aiNotes![0]! })],
    ['음수 무게', (b) => (b.sets![0]!.weight = -1)],
    ['0회', (b) => (b.sets![0]!.reps = 0)],
    ['세션 순서가 배열이 아님', (b) => (b.sessions![0]!.order = 'bench_press')],
    ['표현할 수 없는 시각', (b) => (b.sessions![0]!.startedAt = 1e300)],
    ['체크인 점수 범위 밖', (b) => (b.checkins![0]!.sleep = 6)],
    ['체크인 점수 누락', (b) => delete b.checkins![0]!.stress],
    ['항목이 null', (b) => ((b.checkins as unknown[])[0] = null)],
    ['루틴 days 누락', (b) => delete b.programs![0]!.days],
    ['루틴 날 ID 중복', (b) => (b.programs![0]!.days as unknown[]).push((b.programs![0]!.days as unknown[])[0])],
    ['루틴 종목 세트 수 음수', (b) => (firstExercise(b).sets = -3)],
    ['루틴 종목 휴식이 글자', (b) => (firstExercise(b).restSec = '90')],
    ['루틴 분할 이름 모름', (b) => (b.programs![0]!.splitId = 'toString')],
    ['메소사이클 길이 0', (b) => (b.programs![0]!.mesoWeeks = 0)],
    ['요일 범위 밖', (b) => (b.programs![0]!.weekdays = [7])],
    ['직접 만든 종목의 근육 누락', (b) => delete b.customExercises![0]!.muscles],
    ['직접 만든 종목의 모르는 근육', (b) => (b.customExercises![0]!.muscles = { wing: 1 })],
    ['직접 만든 종목이 기본 종목 ID 를 덮어씀', (b) => (b.customExercises![0]!.id = 'bench_press')],
    ['메모 글자 아님', (b) => (b.notes![0]!.text = 3)],
    ['메모가 배열 아님', (b) => ((b as Record<string, unknown>).notes = {})],
    ['AI 코멘트 종류 모름', (b) => (b.aiNotes![0]!.kind = 'daily')],
  ])('%s → 거부하고 기존 데이터는 그대로', async (_label, change) => {
    const sid = await startSession({}, database);
    await logSet(set(sid), database);
    await saveExerciseNote('squat', '기존 메모', database);
    const { exportedAt: _a, ...before } = await exportAll(database);
    await expect(importAll(broken(change), database)).rejects.toThrow(BackupError);
    const { exportedAt: _b, ...after } = await exportAll(database);
    expect(after).toEqual(before);
  });

  it('앱이 만드는 루틴(자동·Claude·메모 가져오기)은 모두 백업 왕복 가능', async () => {
    await saveActiveProgram(generateProgram({ daysPerWeek: 6, sessionMinutes: 90, priorities: [] }), database);
    await saveActiveProgram(planToProgram(parseRoutinePlan('### 상체A\n- 바벨 벤치프레스 | 4세트 | 10-6회 | 62.5kg | 휴식 0초')), database);
    await saveActiveProgram(routineToProgram(parseRoutineText('상체A 루틴 (벤치프레스 50*8 12세트)')), database);
    const b = JSON.parse(JSON.stringify(await exportAll(database)));
    await importAll(b, database);
    expect(await database.programs.count()).toBe(3);
  });

  it('입력 검증이 없던 때 저장된 오타(7.5회·1005kg)는 백업을 막지 않음', () => {
    expect(() => validateBackup(broken((b) => Object.assign(b.sets![0]!, { reps: 7.5, weight: 1005 })))).not.toThrow();
  });
});

describe('2. finishSession / logSet 경합', () => {
  it('종료가 먼저: 빈 세션은 삭제되고 늦은 세트는 거부 (고아 세트 없음)', async () => {
    const sid = await startSession({}, database);
    const [, logged] = await Promise.allSettled([finishSession(sid, database), logSet(set(sid), database)]);
    expect(logged.status).toBe('rejected');
    expect(await database.sessions.count()).toBe(0);
    expect(await database.sets.count()).toBe(0);
  });

  it('저장이 먼저: 세트가 남고 세션은 정상 종료', async () => {
    const sid = await startSession({}, database);
    await Promise.all([logSet(set(sid), database), finishSession(sid, database)]);
    expect(await orphanCount()).toBe(0);
    expect(await database.sets.count()).toBe(1);
    expect((await database.sessions.get(sid))?.endedAt).toBeDefined();
  });

  it('없는 세션·끝난 세션에는 기록할 수 없음', async () => {
    await expect(logSet(set(999), database)).rejects.toThrow(/찾을 수 없/);
    const sid = await startSession({}, database);
    await logSet(set(sid), database);
    await finishSession(sid, database);
    await expect(logSet(set(sid), database)).rejects.toThrow(/종료/);
    expect(await database.sets.count()).toBe(1);
  });

  it('동시에 저장해도 순서 번호가 겹치지 않음', async () => {
    const sid = await startSession({}, database);
    await Promise.all([logSet(set(sid), database), logSet(set(sid), database), logSet(set(sid), database)]);
    expect((await database.sets.toArray()).map((s) => s.order).sort()).toEqual([0, 1, 2]);
  });
});

describe('3. logSet 입력 검증', () => {
  it.each([
    ['0회', { reps: 0 }],
    ['소수 반복', { reps: 7.5 }],
    ['101회', { reps: 101 }],
    ['음수 무게', { weight: -1 }],
    ['1001kg', { weight: 1001 }],
    ['NaN 무게', { weight: NaN }],
    ['RIR 11', { rir: 11 }],
  ])('%s → 저장하지 않고 ManualRecordError', async (_label, over) => {
    const sid = await startSession({}, database);
    await expect(logSet(set(sid, over), database)).rejects.toThrow(ManualRecordError);
    expect(await database.sets.count()).toBe(0);
  });

  it('맨몸(0kg)과 경계값은 허용', async () => {
    const sid = await startSession({}, database);
    await logSet(set(sid, { weight: 0, reps: 1, rir: 0 }), database);
    await logSet(set(sid, { weight: 1000, reps: 100, rir: 10 }), database);
    expect(await database.sets.count()).toBe(2);
  });
});

describe('5. exportAll 스냅샷', () => {
  it('내보내는 도중 세션이 삭제돼도 세션과 세트가 같은 시점', async () => {
    const sid = await startSession({}, database);
    await logSet(set(sid), database);
    const [b] = await Promise.all([exportAll(database), deleteSession(sid, database)]);
    expect(b.sets).toHaveLength(b.sessions.length);
    expect(await database.sessions.count()).toBe(0);
  });

  it('예전 버그로 이미 고아가 된 세트도 세션을 되살려 복원 가능한 백업으로', async () => {
    await database.sets.bulkAdd([
      { ...set(7), order: 0, completedAt: 5000 },
      { ...set(7), order: 1, completedAt: 3000 },
    ]);
    const b = await exportAll(database);
    expect(b.sessions).toEqual([{ id: 7, startedAt: 3000, endedAt: 5000 }]);
    await importAll(b, database);
    expect(await database.sets.count()).toBe(2);
    expect(await orphanCount()).toBe(0);
  });
});

describe('6. 세션과 AI 코멘트', () => {
  async function sessionWithNotes() {
    const sid = await startSession({}, database);
    await logSet(set(sid), database);
    await saveAiNote({ kind: 'session', sessionId: sid, text: '세션' }, database);
    await saveAiNote({ kind: 'weekly', text: '주간' }, database);
    return sid;
  }
  const noteTexts = async () => (await database.aiNotes.toArray()).map((x) => x.text).sort();

  it('세션을 삭제하면 그 세션 코멘트만 삭제', async () => {
    await deleteSession(await sessionWithNotes(), database);
    expect(await noteTexts()).toEqual(['주간']);
  });

  it('종목 삭제: 다른 종목이 남으면 코멘트 유지, 마지막 종목이면 함께 삭제', async () => {
    const sid = await sessionWithNotes();
    await logSet(set(sid, { exerciseId: 'squat' }), database);
    await deleteExerciseSets(sid, 'squat', database);
    expect(await noteTexts()).toEqual(['세션', '주간']);
    await deleteExerciseSets(sid, 'bench_press', database);
    expect(await database.sessions.count()).toBe(0);
    expect(await noteTexts()).toEqual(['주간']);
  });

  it.each([
    ['종료', finishSession],
    ['시작 취소', cancelSession],
  ])('세트 없는 세션이 %s 로 지워질 때도 코멘트 삭제', async (_label, end) => {
    const sid = await sessionWithNotes();
    await database.sets.clear();
    await end(sid, database);
    expect(await database.sessions.count()).toBe(0);
    expect(await noteTexts()).toEqual(['주간']);
  });

  it('구버전 백업: 같은 id 의 다른 세션에는 기존 코멘트가 붙지 않음', async () => {
    const sid = await sessionWithNotes();
    const old = broken((b) => {
      delete b.aiNotes;
      b.sessions![0]!.id = sid;
      b.sets![0]!.sessionId = sid;
    });
    await importAll(old, database);
    expect((await database.sessions.get(sid))?.startedAt).toBe(1000);
    expect(await noteTexts()).toEqual(['주간']);
  });

  it('구버전 백업: 백업에 같은 세션이 있으면 기존 코멘트 유지', async () => {
    await sessionWithNotes();
    const old = await exportAll(database);
    delete old.aiNotes;
    await importAll(old, database);
    expect(await noteTexts()).toEqual(['세션', '주간']);
  });

  it('이미 지운 세션의 코멘트가 남은 백업은 거부하지 않고 그 코멘트만 버림', async () => {
    await importAll(broken((b) => b.aiNotes!.push({ id: 2, kind: 'session', sessionId: 99, text: '주인 없음', createdAt: 1 })), database);
    expect(await noteTexts()).toEqual(['좋아요']);
  });
});
