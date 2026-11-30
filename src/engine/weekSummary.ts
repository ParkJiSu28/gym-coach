import { getExercise } from '../domain/exercises';
import type { Muscle, Program, SetLog, WorkoutSession } from '../domain/types';
import { routineKey } from './recordExport';
import { WEEK_MS, weeklyVolume } from './volume';

export interface WeekSession {
  id: number;
  startedAt: number;
  label: string;
  minutes: number | null;
  sets: number;
  tonnage: number;
  exercises: { id: string; name: string; sets: number; top: string }[];
}

export interface WeekSummary {
  sessions: WeekSession[];
  totals: { sessions: number; sets: number; tonnage: number; minutes: number };
  muscles: Record<Muscle, number>;
}

function labelOf(s: WorkoutSession, programs: Program[]): string {
  const k = routineKey(s);
  if (k === 'manual') return '직접 입력';
  if (k === 'free') return '자유 운동';
  const day = programs.find((p) => p.id === s.programId)?.days.find((d) => d.id === s.dayId);
  return day?.name ?? '루틴';
}

/** 최근 7일 수행 루틴·운동 요약 (워밍업 제외) */
export function weekSummary(now: number, data: { programs: Program[]; sessions: WorkoutSession[]; sets: SetLog[] }): WeekSummary {
  const from = now - WEEK_MS;
  const work = data.sets.filter((x) => !x.warmup);
  const out: WeekSession[] = [];
  for (const s of data.sessions) {
    if (s.id === undefined || s.startedAt < from || s.startedAt > now) continue;
    const mine = work.filter((x) => x.sessionId === s.id).sort((a, b) => a.completedAt - b.completedAt);
    if (!mine.length) continue;
    const byEx = new Map<string, SetLog[]>();
    for (const x of mine) byEx.set(x.exerciseId, [...(byEx.get(x.exerciseId) ?? []), x]);
    out.push({
      id: s.id,
      startedAt: s.startedAt,
      label: labelOf(s, data.programs),
      minutes: s.endedAt && !s.manual ? Math.round((s.endedAt - s.startedAt) / 60_000) : null,
      sets: mine.length,
      tonnage: mine.reduce((a, x) => a + x.weight * x.reps, 0),
      exercises: [...byEx].map(([id, xs]) => {
        const top = xs.reduce((b, x) => (x.weight > b.weight || (x.weight === b.weight && x.reps > b.reps) ? x : b));
        return { id, name: getExercise(id)?.name ?? id, sets: xs.length, top: `${top.weight}kg×${top.reps}` };
      }),
    });
  }
  out.sort((a, b) => b.startedAt - a.startedAt);
  return {
    sessions: out,
    totals: {
      sessions: out.length,
      sets: out.reduce((a, s) => a + s.sets, 0),
      tonnage: out.reduce((a, s) => a + s.tonnage, 0),
      minutes: out.reduce((a, s) => a + (s.minutes ?? 0), 0),
    },
    muscles: weeklyVolume(data.sets, now),
  };
}
