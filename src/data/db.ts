import { sortWeekdays } from '../engine/schedule';
import Dexie, { type Table } from 'dexie';
import { allExercises, getExercise, registerCustomExercises } from '../domain/exercises';
import { clampRest } from '../engine/sessionEdit';
import { workingSets, type RoutineDay } from '../engine/routineImport';
import type { AiNote, Checkin, Exercise, ExerciseNote, Muscle, Program, SetLog, WorkoutSession } from '../domain/types';
import {
  DEFAULT_UNKNOWN_RIR,
  ManualRecordError,
  manualSetTimes,
  validateManualEntry,
  validateSetValues,
  type ManualEntry,
} from '../engine/records';
import { validateBackup, withRecoveredSessions, type Backup } from './backup';

export class GymDB extends Dexie {
  sessions!: Table<WorkoutSession, number>;
  sets!: Table<SetLog, number>;
  checkins!: Table<Checkin, number>;
  programs!: Table<Program, number>;
  customExercises!: Table<Exercise, string>;
  notes!: Table<ExerciseNote, string>;
  aiNotes!: Table<AiNote, number>;

  constructor(name = 'gym-coach') {
    super(name);
    this.version(1).stores({
      sessions: '++id, startedAt, endedAt, programId',
      sets: '++id, sessionId, exerciseId, completedAt',
      checkins: '++id, date',
      programs: '++id, createdAt',
      customExercises: 'id',
    });
    // v2: 표만 추가 (기존 기록은 그대로)
    this.version(2).stores({
      notes: 'exerciseId',
      aiNotes: '++id, kind, sessionId, createdAt',
    });
  }
}

export const db = new GymDB();

export async function loadCustomExercises(database: GymDB = db): Promise<void> {
  registerCustomExercises(await database.customExercises.toArray());
}

// ─────────────────────────────── 세션·세트

export async function startSession(
  init: Pick<WorkoutSession, 'programId' | 'dayId'> = {},
  database: GymDB = db,
): Promise<number> {
  const open = await database.sessions.filter((s) => !s.endedAt).first();
  if (open?.id) return open.id;
  return database.sessions.add({ startedAt: Date.now(), ...init });
}

export async function finishSession(id: number, database: GymDB = db): Promise<void> {
  await database.transaction('rw', database.sessions, database.sets, database.aiNotes, async () => {
    const count = await database.sets.where('sessionId').equals(id).count();
    if (count === 0) await dropSession(id, database);
    else await database.sessions.update(id, { endedAt: Date.now() });
  });
}

/** 세션과 그에 딸린 세트·AI 코멘트를 함께 삭제. sessions·sets·aiNotes 쓰기 트랜잭션 안에서 부른다 */
async function dropSession(id: number, database: GymDB): Promise<void> {
  await database.sets.where('sessionId').equals(id).delete();
  await database.aiNotes.where('sessionId').equals(id).delete();
  await database.sessions.delete(id);
}

/** 진행 중인 세션에 세트 추가. 값이 잘못됐거나 세션이 없거나 이미 끝났으면 저장하지 않고 ManualRecordError */
export async function logSet(
  input: Omit<SetLog, 'id' | 'order' | 'completedAt' | 'restSec'> & { completedAt?: number },
  database: GymDB = db,
): Promise<number> {
  validateSetValues(input);
  const completedAt = input.completedAt ?? Date.now();
  return database.transaction('rw', database.sessions, database.sets, async () => {
    const session = await database.sessions.get(input.sessionId);
    if (!session) throw new ManualRecordError('세션을 찾을 수 없습니다.');
    if (session.endedAt !== undefined) throw new ManualRecordError('이미 종료된 운동에는 세트를 추가할 수 없습니다.');
    const inSession = await database.sets.where('sessionId').equals(input.sessionId).sortBy('completedAt');
    const prev = inSession.at(-1);
    const restSec = prev ? Math.round((completedAt - prev.completedAt) / 1000) : undefined;
    return database.sets.add({ ...input, completedAt, order: inSession.length, restSec });
  });
}

/** 끝난 과거 세션에 세트 추가 (기록 정정용). 순서·시각은 세션 안 마지막 세트 뒤. */
export async function addSetToSession(
  input: Omit<SetLog, 'id' | 'order' | 'completedAt' | 'restSec'>,
  database: GymDB = db,
): Promise<number> {
  validateSetValues(input);
  return database.transaction('rw', database.sessions, database.sets, async () => {
    const session = await database.sessions.get(input.sessionId);
    if (!session) throw new ManualRecordError('세션을 찾을 수 없습니다.');
    const inSession = await database.sets.where('sessionId').equals(input.sessionId).sortBy('completedAt');
    const prev = inSession.at(-1);
    const completedAt = prev ? prev.completedAt + 1000 : session.startedAt;
    return database.sets.add({ ...input, completedAt, order: inSession.length });
  });
}

export async function deleteSession(id: number, database: GymDB = db): Promise<void> {
  await database.transaction('rw', database.sessions, database.sets, database.aiNotes, () => dropSession(id, database));
}

export async function setSessionOrder(id: number, order: string[], database: GymDB = db): Promise<void> {
  await database.sessions.update(id, { order });
}

export async function setSessionRest(id: number, exerciseId: string, restSec: number, database: GymDB = db): Promise<void> {
  const s = await database.sessions.get(id);
  if (!s) return;
  await database.sessions.update(id, { rest: { ...s.rest, [exerciseId]: clampRest(restSec) } });
}

/** 잘못 시작한 운동 취소: 기록한 세트가 없을 때만 (기록 보호) */
export async function cancelSession(id: number, database: GymDB = db): Promise<void> {
  await database.transaction('rw', database.sessions, database.sets, database.aiNotes, async () => {
    if ((await database.sets.where('sessionId').equals(id).count()) > 0) throw new Error('이미 기록한 세트가 있어 취소할 수 없습니다.');
    await dropSession(id, database);
  });
}

/** 진행 중 운동의 루틴(날)을 바꿈: 세트는 그대로, 이전 루틴 기준의 순서·교체·뺀 종목은 초기화 */
export async function changeSessionDay(id: number, init: Pick<WorkoutSession, 'programId' | 'dayId'>, database: GymDB = db): Promise<void> {
  const s = await database.sessions.get(id);
  if (!s) throw new Error('세션을 찾을 수 없습니다.');
  const next: WorkoutSession = { ...s, programId: init.programId, dayId: init.dayId };
  delete next.order;
  delete next.swaps;
  delete next.removed;
  if (!init.dayId) delete next.dayId;
  if (init.programId === undefined) delete next.programId;
  await database.sessions.put(next);
}

/** 운동 중 종목별 목표 세트 수 (1~10) */
export async function setSessionSets(id: number, exerciseId: string, sets: number, database: GymDB = db): Promise<void> {
  const s = await database.sessions.get(id);
  if (!s) throw new Error('세션을 찾을 수 없습니다.');
  await database.sessions.update(id, { sets: { ...s.sets, [exerciseId]: Math.min(10, Math.max(1, Math.round(sets))) } });
}

/** 운동 중 슈퍼세트 묶음 저장 */
export async function setSessionSuperset(id: number, superset: Record<string, string>, database: GymDB = db): Promise<void> {
  await database.sessions.update(id, { superset });
}

/** 종목 메모 저장. 비우면 삭제 */
export async function saveExerciseNote(exerciseId: string, text: string, database: GymDB = db): Promise<void> {
  const t = text.trim();
  if (!t) await database.notes.delete(exerciseId);
  else await database.notes.put({ exerciseId, text: t, updatedAt: Date.now() });
}

/** Claude 코멘트 저장 (같은 세션 코멘트는 새로 받은 것으로 교체) */
export async function saveAiNote(note: Omit<AiNote, 'id' | 'createdAt'> & { createdAt?: number }, database: GymDB = db): Promise<number> {
  return database.transaction('rw', database.aiNotes, async () => {
    if (note.kind === 'session' && note.sessionId !== undefined) await database.aiNotes.where('sessionId').equals(note.sessionId).delete();
    return database.aiNotes.add({ ...note, createdAt: note.createdAt ?? Date.now() });
  });
}

/** 운동 중 종목 추가: 세션에 저장해 화면을 나갔다 와도 남게. 뺐던 종목이면 다시 보이게 */
export async function addSessionExercise(id: number, exerciseId: string, database: GymDB = db): Promise<void> {
  const s = await database.sessions.get(id);
  if (!s) throw new Error('세션을 찾을 수 없습니다.');
  const added = s.added ?? [];
  await database.sessions.update(id, {
    added: added.includes(exerciseId) ? added : [...added, exerciseId],
    removed: (s.removed ?? []).filter((x) => x !== exerciseId),
  });
}

/** 운동 중 종목 삭제: 이 세션에서 그 종목 세트를 지우고 목록에서 뺀다. 세션과 다른 종목 기록은 그대로 */
export async function removeSessionExercise(id: number, exerciseId: string, database: GymDB = db): Promise<void> {
  await database.transaction('rw', database.sessions, database.sets, async () => {
    const s = await database.sessions.get(id);
    if (!s) throw new Error('세션을 찾을 수 없습니다.');
    await database.sets.where('sessionId').equals(id).filter((x) => x.exerciseId === exerciseId).delete();
    const removed = s.removed ?? [];
    await database.sessions.update(id, {
      added: (s.added ?? []).filter((x) => x !== exerciseId),
      removed: removed.includes(exerciseId) ? removed : [...removed, exerciseId],
      order: (s.order ?? []).filter((x) => x !== exerciseId),
    });
  });
}

/** 목록에 없는 종목을 이름으로 추가. 같은 이름이 이미 있으면 그 id */
export async function createCustomExercise(
  input: { name: string; muscle: Muscle; compound: boolean },
  database: GymDB = db,
): Promise<string> {
  const name = input.name.trim().replace(/\s+/g, ' ');
  const same = allExercises().find((e) => e.name === name) ?? (await database.customExercises.filter((e) => e.name === name).first());
  if (same) return same.id;
  const id = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await database.customExercises.add({ id, name, equipment: 'machine', compound: input.compound, muscles: { [input.muscle]: 1 }, increment: 2.5, custom: true });
  await loadCustomExercises(database);
  return id;
}

// ─────────────────────────────── 직접 입력 · 수정 · 교체

/** 다른 앱 기록을 손으로 입력: 같은 날짜는 하나의 manual 세션으로 묶는다 */
export async function addManualEntry(entry: ManualEntry, now = Date.now(), database: GymDB = db): Promise<number> {
  const v = validateManualEntry(entry, now);
  const dayStart = new Date(v.date).setHours(0, 0, 0, 0);
  const dayEnd = dayStart + 24 * 60 * 60 * 1000;

  return database.transaction('rw', database.sessions, database.sets, async () => {
    let session = await database.sessions
      .where('startedAt')
      .between(dayStart, dayEnd, true, false)
      .filter((s) => s.manual === true)
      .first();
    const existing = session?.id ? await database.sets.where('sessionId').equals(session.id).count() : 0;
    const times = manualSetTimes(v.date, v.sets.length, now, existing);

    if (!session?.id) {
      const id = await database.sessions.add({ startedAt: times[0]!, endedAt: times.at(-1)!, manual: true });
      session = { id, startedAt: times[0]!, manual: true };
    }
    const sessionId = session.id!;
    await database.sets.bulkAdd(
      v.sets.map((s, i) => ({
        sessionId,
        exerciseId: v.exerciseId,
        order: existing + i,
        weight: s.weight,
        reps: s.reps,
        rir: s.rir,
        rirEstimated: s.rirEstimated,
        completedAt: times[i]!,
      })),
    );
    const all = await database.sets.where('sessionId').equals(sessionId).toArray();
    await database.sessions.update(sessionId, {
      startedAt: Math.min(...all.map((s) => s.completedAt)),
      endedAt: Math.max(...all.map((s) => s.completedAt)),
    });
    return sessionId;
  });
}

/** 세션에서 한 종목의 세트를 모두 삭제. 남은 세트가 없으면 세션도 삭제 */
export async function deleteExerciseSets(sessionId: number, exerciseId: string, database: GymDB = db): Promise<void> {
  await database.transaction('rw', database.sessions, database.sets, database.aiNotes, async () => {
    await database.sets.where('sessionId').equals(sessionId).filter((s) => s.exerciseId === exerciseId).delete();
    if ((await database.sets.where('sessionId').equals(sessionId).count()) === 0) await dropSession(sessionId, database);
  });
}

/** 기록한 세트 수정. RIR 을 입력하면 "추정" 표시를 해제한다 */
export async function updateSet(id: number, patch: { weight?: number; reps?: number; rir?: number | null; warmup?: boolean; drop?: boolean }, database: GymDB = db): Promise<void> {
  validateSetValues(patch);
  const cur = await database.sets.get(id);
  if (!cur) throw new ManualRecordError('세트를 찾을 수 없습니다.');
  const next: Partial<SetLog> = {};
  if (patch.weight !== undefined) next.weight = patch.weight;
  if (patch.reps !== undefined) next.reps = patch.reps;
  if (patch.warmup !== undefined) next.warmup = patch.warmup;
  if (patch.drop !== undefined) next.drop = patch.drop;
  if (patch.rir === null) {
    next.rir = DEFAULT_UNKNOWN_RIR;
    next.rirEstimated = true;
  } else if (patch.rir !== undefined) {
    next.rir = patch.rir;
    next.rirEstimated = false;
  }
  await database.sets.update(id, next);
}

/** 운동 중 종목 교체: 계획 종목(from) → 실제 종목(to). to === from 이면 교체 취소 */
export async function swapExercise(sessionId: number, from: string, to: string, database: GymDB = db): Promise<void> {
  const s = await database.sessions.get(sessionId);
  if (!s) throw new Error('세션을 찾을 수 없습니다.');
  const swaps = { ...(s.swaps ?? {}) };
  const shown = swaps[from] ?? from;
  if (from === to) delete swaps[from];
  else swaps[from] = to;
  // 순서를 바꿔 둔 세션이면 그 자리의 id 도 새 종목으로 (안 그러면 모르는 종목으로 보고 맨 끝에 붙음)
  await database.sessions.update(sessionId, { swaps, ...(s.order ? { order: renameIn(s.order, shown, to) } : {}) });
}

/** 루틴 자체를 바꿨을 때 세션 교체 내역만 지운다 (순서는 이미 새 종목 기준이라 그대로) */
export async function forgetSwap(sessionId: number, from: string, database: GymDB = db): Promise<void> {
  const s = await database.sessions.get(sessionId);
  if (!s?.swaps || !(from in s.swaps)) return;
  const swaps = { ...s.swaps };
  delete swaps[from];
  await database.sessions.update(sessionId, { swaps });
}

/** 운동 중 추가한 종목을 다른 종목으로: 추가 목록·순서에서 같은 자리를 바꾼다 */
export async function swapAddedExercise(sessionId: number, from: string, to: string, database: GymDB = db): Promise<void> {
  const s = await database.sessions.get(sessionId);
  if (!s) throw new Error('세션을 찾을 수 없습니다.');
  const added = s.added ?? [];
  await database.sessions.update(sessionId, {
    added: added.includes(from) ? renameIn(added, from, to) : [...added.filter((x) => x !== to), to],
    ...(s.order ? { order: renameIn(s.order, from, to) } : {}),
  });
}

/** 목록에서 a 를 b 로 바꾸되 같은 자리 유지, b 가 이미 있으면 중복 제거 */
function renameIn(list: string[], a: string, b: string): string[] {
  if (a === b || !list.includes(a)) return list;
  const out = list.filter((x) => x !== b);
  out.splice(out.indexOf(a), 1, b);
  return out;
}

// ─────────────────────────────── 프로그램

/**
 * 분석한 루틴을 운동 기록으로 저장: 루틴마다 고른 날짜에 본세트(워밍업 제외)만, RIR 은 모름(추정).
 * 날짜가 null 인 루틴과 앱에 없는 종목은 건너뛴다. 하나라도 잘못되면 아무것도 저장하지 않는다.
 */
export async function saveRoutineRecords(
  days: RoutineDay[],
  dates: (number | null)[],
  now = Date.now(),
  database: GymDB = db,
): Promise<{ sessions: number; sets: number }> {
  const jobs: { day: number; entry: ManualEntry }[] = [];
  days.forEach((d, i) => {
    const date = dates[i];
    if (date === null || date === undefined) return;
    for (const e of d.entries) {
      if (!e.exerciseId || !getExercise(e.exerciseId) || e.added) continue;
      const work = workingSets(e.sets).filter((s) => s.weight > 0 || getExercise(e.exerciseId!)!.equipment === 'bodyweight');
      if (work.length) jobs.push({ day: i, entry: { date, exerciseId: e.exerciseId, sets: work.map((s) => ({ weight: s.weight, reps: s.reps })) } });
    }
  });
  for (const j of jobs) validateManualEntry(j.entry, now);
  for (const j of jobs) await addManualEntry(j.entry, now, database);
  return { sessions: new Set(jobs.map((j) => j.day)).size, sets: jobs.reduce((a, j) => a + j.entry.sets.length, 0) };
}

export async function saveActiveProgram(p: Program, database: GymDB = db): Promise<number> {
  return database.transaction('rw', database.programs, async () => {
    await database.programs.toCollection().modify({ active: false });
    const rest: Program = { ...p, active: true };
    delete rest.id;
    return database.programs.add(rest);
  });
}

// ─────────────────────────────── 백업

export { BackupError, validateBackup, type Backup } from './backup';

/** 모든 표를 읽기 트랜잭션 하나로 읽어, 도중에 기록이 바뀌어도 한 시점의 내용만 담는다 */
export async function exportAll(database: GymDB = db): Promise<Backup> {
  return database.transaction('r', database.tables, async () => {
    const sets = await database.sets.toArray();
    return {
      version: 1 as const,
      exportedAt: Date.now(),
      sessions: withRecoveredSessions(await database.sessions.toArray(), sets),
      sets,
      checkins: await database.checkins.toArray(),
      programs: await database.programs.toArray(),
      customExercises: await database.customExercises.toArray(),
      notes: await database.notes.toArray(),
      aiNotes: await database.aiNotes.toArray(),
    };
  });
}

/**
 * 복원 후 남길 AI 코멘트.
 * 예전 백업(aiNotes 없음)이면 지금 기기의 코멘트를 두되, 세션 코멘트는 백업에도 같은 세션(id·시작 시각)이 있을 때만.
 * 세션이 없는 코멘트는 버린다 (예전 버전은 세션을 지워도 코멘트를 남겨, 정상 백업에도 들어 있을 수 있음).
 */
async function aiNotesAfterImport(b: Backup, database: GymDB): Promise<AiNote[]> {
  const restored = new Map(b.sessions.map((s) => [s.id, s.startedAt]));
  if (b.aiNotes) return b.aiNotes.filter((n) => n.sessionId === undefined || restored.has(n.sessionId));
  const current = new Map((await database.sessions.toArray()).map((s) => [s.id, s.startedAt]));
  return (await database.aiNotes.toArray()).filter(
    (n) => n.sessionId === undefined || (restored.has(n.sessionId) && restored.get(n.sessionId) === current.get(n.sessionId)),
  );
}

/** 기존 데이터를 모두 지우고 백업으로 교체. 백업이 잘못됐으면 기존 데이터를 건드리기 전에 BackupError */
export async function importAll(raw: unknown, database: GymDB = db): Promise<void> {
  const b = validateBackup(raw);
  const tables = [database.sessions, database.sets, database.checkins, database.programs, database.customExercises];
  await database.transaction('rw', [...tables, database.notes, database.aiNotes], async () => {
    const aiNotes = await aiNotesAfterImport(b, database); // 지금 세션과 비교하므로 지우기 전에
    await Promise.all(tables.map((t) => t.clear()));
    await database.sessions.bulkAdd(b.sessions);
    await database.sets.bulkAdd(b.sets);
    await database.checkins.bulkAdd(b.checkins);
    await database.programs.bulkAdd(b.programs);
    await database.customExercises.bulkAdd(b.customExercises);
    // 예전 백업엔 메모가 없음 → 그때는 지금 기기의 메모를 그대로 둔다
    if (b.notes) {
      await database.notes.clear();
      await database.notes.bulkAdd(b.notes);
    }
    await database.aiNotes.clear();
    await database.aiNotes.bulkAdd(aiNotes);
  });
  registerCustomExercises(b.customExercises);
}

/** 수동 루틴은 가져온 루틴과 같이 지정한 세트 수를 유지한다. */
export function manualProgram(now = Date.now()): Program {
  return {
    name: '', active: true, source: 'imported', splitId: 'full_body',
    createdAt: now, mesoStart: now, mesoWeeks: 4, priorities: [], weekdays: [],
    days: [{ id: 'day-1', name: '운동 1', exercises: [] }],
  };
}

export function programError(p: Program): string | undefined {
  if (!p.name.trim()) return '루틴 이름을 입력하세요.';
  if (!p.days.length || p.days.some(d => !d.exercises.length)) return '각 운동일에 종목을 추가하세요.';
  if (p.days.some(d => d.exercises.some(e =>
    !Number.isSafeInteger(e.repMin) || !Number.isSafeInteger(e.repMax) || e.repMin < 1 || e.repMax > 1000 || e.repMax < e.repMin
  ))) return '반복 횟수는 1~1000 사이의 정수로, 최대는 최소 이상으로 입력하세요.';
}

export async function updateActiveProgram(
  id: number, changes: Pick<Program, 'name' | 'days'> | { weekdays: number[] }, database: GymDB = db,
): Promise<boolean> {
  return database.transaction('rw', database.programs, async () => {
    if (!(await database.programs.get(id))?.active) return false;
    const patch = 'days' in changes
      ? { name: changes.name.trim(), days: changes.days }
      : { weekdays: sortWeekdays(changes.weekdays) };
    return (await database.programs.update(id, patch)) === 1;
  });
}
