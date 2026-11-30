import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportAll, GymDB, importAll, logSet, saveAiNote, saveExerciseNote, setSessionSets, setSessionSuperset, startSession } from './db';

let database: GymDB;
let n = 0;
beforeEach(async () => {
  database = new GymDB(`v2-${n++}`);
  await database.open();
});
afterEach(async () => {
  await database.delete();
});

describe('DB v2 업그레이드 — 기존 기록 보존', () => {
  it('v1 으로 저장된 세션·세트가 v2 로 열어도 그대로', async () => {
    const name = `legacy-${n++}`;
    const old = new Dexie(name);
    old.version(1).stores({ sessions: '++id, startedAt, endedAt, programId', sets: '++id, sessionId, exerciseId, completedAt', checkins: '++id, date', programs: '++id, createdAt', customExercises: 'id' });
    await old.table('sessions').add({ startedAt: 1, endedAt: 2 });
    await old.table('sets').add({ sessionId: 1, exerciseId: 'bench_press', order: 0, weight: 60, reps: 8, rir: 2, completedAt: 1 });
    old.close();
    const upgraded = new GymDB(name);
    await upgraded.open();
    expect(await upgraded.sessions.count()).toBe(1);
    expect(await upgraded.sets.count()).toBe(1);
    expect(await upgraded.notes.count()).toBe(0);
    await upgraded.delete();
  });
});

describe('종목 메모', () => {
  it('종목마다 하나, 고치면 덮어쓰고 비우면 삭제', async () => {
    await saveExerciseNote('bench_press', '  어깨 내리고 \n', database);
    expect((await database.notes.get('bench_press'))?.text).toBe('어깨 내리고');
    await saveExerciseNote('bench_press', '그립 넓게', database);
    expect((await database.notes.get('bench_press'))?.text).toBe('그립 넓게');
    await saveExerciseNote('bench_press', '   ', database);
    expect(await database.notes.count()).toBe(0);
  });
});

describe('운동 중 세트 수 · 슈퍼세트', () => {
  it('종목별 목표 세트 수 저장 (1~10)', async () => {
    const sid = await startSession({}, database);
    await setSessionSets(sid, 'bench_press', 5, database);
    await setSessionSets(sid, 'squat', 30, database);
    expect((await database.sessions.get(sid))?.sets).toEqual({ bench_press: 5, squat: 10 });
  });
  it('슈퍼세트 묶기·풀기', async () => {
    const sid = await startSession({}, database);
    await setSessionSuperset(sid, { bench_press: 'A', lat_pulldown: 'A' }, database);
    expect((await database.sessions.get(sid))?.superset).toEqual({ bench_press: 'A', lat_pulldown: 'A' });
  });
});

describe('AI 코멘트 · 백업', () => {
  it('AI 코멘트를 저장하고 백업에 메모·코멘트가 포함되어 복원됨', async () => {
    const sid = await startSession({}, database);
    await logSet({ sessionId: sid, exerciseId: 'bench_press', weight: 60, reps: 8, rir: 2, rirEstimated: false }, database);
    await saveAiNote({ kind: 'session', sessionId: sid, text: '좋았어요' }, database);
    await saveExerciseNote('bench_press', '메모', database);
    const b = await exportAll(database);
    expect(b.notes).toHaveLength(1);
    expect(b.aiNotes?.[0]?.text).toBe('좋았어요');
    await database.notes.clear();
    await database.aiNotes.clear();
    await importAll(b, database);
    expect(await database.notes.count()).toBe(1);
    expect(await database.aiNotes.count()).toBe(1);
  });
  it('예전 백업(메모·코멘트 없음)도 그대로 복원', async () => {
    const b = await exportAll(database);
    delete b.notes;
    delete b.aiNotes;
    await expect(importAll(b, database)).resolves.toBeUndefined();
  });
});
