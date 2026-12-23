import { EXERCISES } from '../domain/exercises';
import { MUSCLES, type AiNote, type Checkin, type Equipment, type Exercise, type ExerciseNote, type Program, type SetLog, type SplitId, type WorkoutSession } from '../domain/types';

export interface Backup {
  version: 1;
  exportedAt: number;
  sessions: WorkoutSession[];
  sets: SetLog[];
  checkins: Checkin[];
  programs: Program[];
  customExercises: Exercise[];
  /** v2 부터 (예전 백업엔 없음) */
  notes?: ExerciseNote[];
  aiNotes?: AiNote[];
}

export class BackupError extends Error {}

// ─────────────────────────────── 값 검사

type Row = Record<string, unknown>;
type Check = (v: unknown) => boolean;

const EQUIPMENT: Record<Equipment, true> = { barbell: true, dumbbell: true, machine: true, cable: true, bodyweight: true, smith: true };
const SPLITS: Record<SplitId, true> = { full_body: true, upper_lower: true, ppl: true, upper_lower_ppl: true, bro: true };
const MUSCLE_IDS: readonly unknown[] = MUSCLES;
const BUILTIN_IDS = new Set(EXERCISES.map((e) => e.id));
/** Date 가 표현할 수 있는 최대 epoch ms */
const MAX_TIME = 8.64e15;

const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const range = (lo: number, hi: number): Check => (v) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const int = (lo: number, hi: number): Check => (v) => Number.isInteger(v) && range(lo, hi)(v);
const oneOf = (allowed: object): Check => (v) => typeof v === 'string' && Object.hasOwn(allowed, v);
const opt = (check: Check): Check => (v) => v === undefined || check(v);
const listOf = (check: Check): Check => (v) => Array.isArray(v) && v.every((x) => check(x));
const mapOf = (check: Check): Check => (v) => isRow(v) && Object.values(v).every((x) => check(x));
const shape = (fields: Record<string, Check>): Check => (v) => isRow(v) && Object.entries(fields).every(([k, check]) => check(v[k]));

const isStr: Check = (v) => typeof v === 'string';
const isKey: Check = (v) => typeof v === 'string' && v.trim() !== '';
const isBool: Check = (v) => typeof v === 'boolean';
const isNum = range(-Number.MAX_VALUE, Number.MAX_VALUE);
const isTime = range(-MAX_TIME, MAX_TIME);
const isId = int(1, Number.MAX_SAFE_INTEGER);
const isScore = int(1, 5);
const isRest = range(0, 3600);
const isSetCount = int(1, 100);

// ─────────────────────────────── 표별 구조
// 범위는 "앱이 실제로 저장할 수 있었던 값" 보다 넓게 잡는다. 입력 검증 수준으로 좁히면
// 검증이 없던 때 저장된 오타 하나(7.5회, 1005kg) 때문에 백업 전체를 못 쓰게 된다.

const isSession = shape({
  id: isId,
  startedAt: isTime,
  endedAt: opt(isTime),
  programId: opt(isId),
  dayId: opt(isStr),
  note: opt(isStr),
  manual: opt(isBool),
  swaps: opt(mapOf(isKey)),
  order: opt(listOf(isKey)),
  rest: opt(mapOf(isRest)),
  added: opt(listOf(isKey)),
  removed: opt(listOf(isKey)),
  sets: opt(mapOf(isSetCount)),
  superset: opt(mapOf(isStr)),
});

const isSet = shape({
  id: opt(isId),
  sessionId: isId,
  exerciseId: isKey,
  order: opt(isNum),
  weight: range(0, 10_000),
  reps: (v) => v !== 0 && range(0, 10_000)(v),
  rir: range(0, 10),
  restSec: opt(isNum), // 기기 시계가 바뀌면 음수도 가능
  completedAt: isTime,
  warmup: opt(isBool),
  rirEstimated: opt(isBool),
  drop: opt(isBool),
});

const isCheckin = shape({ id: opt(isId), date: isTime, sleep: isScore, soreness: isScore, motivation: isScore, stress: isScore });

const isProgramExercise = shape({
  exerciseId: isKey,
  sets: isSetCount,
  // 가져온 루틴은 "10-6회" 처럼 거꾸로 적힌 범위도 그대로 저장되므로 min ≤ max 는 요구하지 않는다
  repMin: int(0, 1000),
  repMax: int(0, 1000),
  restSec: isRest,
  targetWeight: opt(range(0, 10_000)),
  targetReps: opt(int(0, 10_000)),
  superset: opt(isStr),
});

const isProgram = shape({
  id: opt(isId),
  name: isStr,
  splitId: oneOf(SPLITS),
  createdAt: isTime,
  active: isBool,
  days: (v) =>
    listOf(shape({ id: isKey, name: isStr, exercises: listOf(isProgramExercise) }))(v) &&
    new Set((v as { id: string }[]).map((d) => d.id)).size === (v as unknown[]).length,
  mesoStart: isTime,
  mesoWeeks: int(1, 52),
  priorities: listOf((m) => MUSCLE_IDS.includes(m)),
  weekdays: opt(listOf(int(0, 6))),
  source: opt(oneOf({ generated: true, imported: true })),
});

const isCustomExercise = shape({
  id: (v) => isKey(v) && !BUILTIN_IDS.has(v as string),
  name: isKey,
  equipment: oneOf(EQUIPMENT),
  compound: isBool,
  muscles: (v) => mapOf(range(0, 1))(v) && Object.keys(v as Row).every((m) => MUSCLE_IDS.includes(m)),
  increment: range(0, 1000),
  custom: opt(isBool),
});

const isNote = shape({ exerciseId: isKey, text: isStr, updatedAt: isTime });

const isAiNote = shape({
  id: opt(isId),
  kind: oneOf({ session: true, weekly: true }),
  sessionId: opt(isId),
  text: isStr,
  createdAt: isTime,
});

const TABLES: { table: string; label: string; key: string; check: Check; optional?: true }[] = [
  { table: 'sessions', label: '세션 기록', key: 'id', check: isSession },
  { table: 'sets', label: '세트 기록', key: 'id', check: isSet },
  { table: 'checkins', label: '컨디션 기록', key: 'id', check: isCheckin },
  { table: 'programs', label: '루틴', key: 'id', check: isProgram },
  { table: 'customExercises', label: '직접 만든 종목', key: 'id', check: isCustomExercise },
  { table: 'notes', label: '종목 메모', key: 'exerciseId', check: isNote, optional: true },
  { table: 'aiNotes', label: 'AI 코멘트', key: 'id', check: isAiNote, optional: true },
];

/** 백업 전체를 검사. 하나라도 잘못되면 BackupError (DB 는 건드리지 않음) */
export function validateBackup(raw: unknown): Backup {
  if (!isRow(raw)) throw new BackupError('백업 파일 형식이 아닙니다.');
  if (raw.version !== 1) throw new BackupError(`지원하지 않는 백업 버전: ${String(raw.version)}`);
  for (const { table, optional } of TABLES) {
    if (optional && raw[table] === undefined) continue;
    if (!Array.isArray(raw[table])) throw new BackupError(`'${table}' 항목이 없거나 배열이 아닙니다.`);
  }

  for (const { table, label, key, check } of TABLES) {
    const seen = new Set<unknown>();
    ((raw[table] ?? []) as unknown[]).forEach((row, i) => {
      if (!check(row)) throw new BackupError(`${label} 중 잘못된 항목이 있습니다. (${i + 1}번째)`);
      const id = (row as Row)[key];
      if (id === undefined) return;
      if (seen.has(id)) throw new BackupError(`${label}에 중복된 ID가 있습니다: ${String(id)}`);
      seen.add(id);
    });
  }

  const b = raw as unknown as Backup;
  const sessionIds = new Set(b.sessions.map((s) => s.id));
  const orphan = b.sets.find((s) => !sessionIds.has(s.sessionId));
  if (orphan) throw new BackupError(`세트 기록이 가리키는 세션이 백업에 없습니다: ${orphan.sessionId}`);
  return b;
}

/**
 * 예전 버전의 종료·저장 경합으로 세션 없이 남은 세트가 있으면, 그 세트를 담을 세션을 되살려 돌려준다.
 * 이게 없으면 그런 기기에서 내보낸 백업은 검증에 걸려 복원할 수 없다.
 */
export function withRecoveredSessions(sessions: WorkoutSession[], sets: SetLog[]): WorkoutSession[] {
  const known = new Set(sessions.map((s) => s.id));
  const recovered = new Map<number, WorkoutSession>();
  for (const { sessionId, completedAt } of sets) {
    if (known.has(sessionId)) continue;
    const s = recovered.get(sessionId);
    recovered.set(sessionId, {
      id: sessionId,
      startedAt: Math.min(s?.startedAt ?? completedAt, completedAt),
      endedAt: Math.max(s?.endedAt ?? completedAt, completedAt),
    });
  }
  return [...sessions, ...recovered.values()];
}
