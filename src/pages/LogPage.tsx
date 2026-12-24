import { useEffect, useMemo, useRef, useState } from 'react';
import type { Tab } from '../App';
import { ManualEntryForm, ManualEntryList, PastRecordsShortcut } from '../components/ManualEntry';
import { PasteImport } from '../components/PasteImport';
import { TransferCard } from '../components/TransferCard';
import { RestTimer } from '../components/RestTimer';
import { Badge, Button, Card, Empty, Stepper, WhyCard, fmtDuration } from '../components/ui';
import { addSessionExercise, cancelSession, changeSessionDay, createCustomExercise, db, deleteSession, removeSessionExercise, finishSession, logSet, saveExerciseNote, setSessionOrder, setSessionRest, setSessionSets, setSessionSuperset, startSession, swapAddedExercise, swapExercise, forgetSwap, updateSet } from '../data/db';
import { useActiveProgram, useAllSets, useCheckins, useNotes, useNow, useOpenSession, useSessions } from '../data/hooks';
import { effectiveSuperset, pairSuperset, supersetPartner, unpairSuperset, workingCount } from '../engine/workoutExtras';
import { allExercises, getExercise } from '../domain/exercises';
import { MUSCLES, MUSCLE_LABEL, type Muscle, type ProgramExercise, type SetLog, type WorkoutSession } from '../domain/types';
import { buildContext, planExercise, type ExercisePlan } from '../engine/planner';
import { ACTION_LABEL, exerciseHistory, recommendedRest } from '../engine/progression';
import { DEFAULT_UNKNOWN_RIR, ManualRecordError } from '../engine/records';
import { scheduledDayFor } from '../engine/schedule';
import { setSummary } from '../engine/sessionReview';
import { defaultRepRange, nextProgramDay } from '../engine/splits';
import { alternativesFor, replaceInProgram } from '../engine/swap';
import { applyOrder, clampRest, moveIndex, } from '../engine/sessionEdit';
import { DragList } from '../components/DragList';
import { keepScreenOn, unlockAudio } from '../lib/alert';

/** 이름 + 와/과 (받침 있으면 '과') */
function withWa(name: string): string {
  const c = name.charCodeAt(name.length - 1);
  const hasFinal = c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
  return `${name}${hasFinal ? '과' : '와'}`;
}

/** 화면에 표시할 종목 칸: 실제 수행 종목 id + (있다면) 원래 계획 종목 id */
interface Slot {
  id: string;
  plannedId?: string;
  pe?: ProgramExercise;
}

// ─────────────────────────────── 입력·정정 도우미 (분석 탭의 운동 이력과 함께 씀)

const isWork = (s: SetLog) => !s.warmup && !s.drop;

/** 다음 작업 세트의 입력 기본값. 워밍업·드랍 무게는 이어받지 않는다 */
export function nextWorkInput(input: {
  done: SetLog[];
  suggestion: { weight: number | null; repsTarget: number };
  lastTime?: SetLog[];
  bodyweight: boolean;
}): { weight: number; reps: number } {
  const prev = input.done.filter(isWork).at(-1);
  return {
    weight: prev?.weight ?? input.suggestion.weight ?? input.lastTime?.filter(isWork).at(-1)?.weight ?? (input.bodyweight ? 0 : 20),
    reps: prev?.reps ?? input.suggestion.repsTarget,
  };
}

/** 운동 요약 숫자: 세트 수·총량은 오늘 탭과 같이 워밍업 제외 */
export function summarizeSets(sets: SetLog[]): { sets: number; warmups: number; tonnage: number; exercises: { id: string; summary: string }[] } {
  const counted = sets.filter((s) => !s.warmup);
  return {
    sets: counted.length,
    warmups: sets.length - counted.length,
    tonnage: Math.round(counted.reduce((a, s) => a + s.weight * s.reps, 0)),
    exercises: [...new Set(counted.map((s) => s.exerciseId))].map((id) => ({ id, summary: setSummary(counted.filter((s) => s.exerciseId === id)) })),
  };
}

/** addManualEntry 가 이 날짜의 세트를 붙일 세션 (그날의 첫 직접 입력 세션) */
export function manualEntryTarget(sessions: WorkoutSession[], date: number): number | undefined {
  const day = (ts: number) => new Date(ts).setHours(0, 0, 0, 0);
  return sessions.filter((s) => s.manual && day(s.startedAt) === day(date)).sort((a, b) => a.startedAt - b.startedAt || (a.id ?? 0) - (b.id ?? 0))[0]?.id;
}

export const UNDO_MS = 6000;

/** 되돌릴 수 있는 삭제: 잠시 미뤘다가 실제로 지운다. 한 번에 하나만 대기하고, 다음 삭제가 오면 앞의 것은 확정 */
export function createPendingDelete(commit: (s: SetLog) => Promise<void>, onChange: (s: SetLog | null) => void, ms = UNDO_MS) {
  let cur: { set: SetLog; timer: ReturnType<typeof setTimeout> } | null = null;
  let last: Promise<void> = Promise.resolve();
  const take = (): SetLog | null => {
    if (!cur) return null;
    const { set, timer } = cur;
    clearTimeout(timer);
    cur = null;
    onChange(null);
    return set;
  };
  /** 대기 중인 삭제를 지금 확정하고, 끝날 때까지 기다린다 */
  const flush = (): Promise<void> => {
    const s = take();
    if (s) last = commit(s);
    return last;
  };
  return {
    flush,
    undo: take,
    remove(set: SetLog) {
      void flush();
      cur = { set, timer: setTimeout(() => void flush(), ms) };
      onChange(set);
    },
  };
}

/** 세트 삭제 + 되돌리기. sets 는 삭제한 세트를 뺀 목록. 화면을 벗어나면 삭제가 확정된다 */
export function usePendingDelete(all: SetLog[]) {
  const [pending, setPending] = useState<SetLog | null>(null);
  const [hidden, setHidden] = useState<number[]>([]);
  const show = (id: number | undefined) => setHidden((h) => h.filter((x) => x !== id));
  const [queue] = useState(() =>
    createPendingDelete(async (s) => {
      try {
        await db.sets.delete(s.id!);
      } catch (e) {
        console.error('세트 삭제 실패', e);
        show(s.id);
      }
    }, setPending),
  );
  useEffect(() => () => void queue.flush(), [queue]);
  // 실제로 지워진 id 는 숨김 목록에서 뺀다 (백업 복원으로 같은 id 가 돌아오면 다시 보이도록)
  useEffect(() => {
    setHidden((h) => {
      const next = h.filter((id) => id === pending?.id || all.some((s) => s.id === id));
      return next.length === h.length ? h : next;
    });
  }, [all, pending]);
  const sets = useMemo(() => (hidden.length ? all.filter((s) => !hidden.includes(s.id!)) : all), [all, hidden]);
  return {
    sets,
    pending,
    flush: queue.flush,
    undo: () => {
      const s = queue.undo();
      if (s) show(s.id);
    },
    remove: (s: SetLog) => {
      if (s.id === undefined) return;
      const id = s.id;
      setHidden((h) => [...h, id]);
      queue.remove(s);
    },
  };
}

export function UndoBar({ set, onUndo }: { set: SetLog | null; onUndo: () => void }) {
  if (!set) return null;
  return (
    <div role="status" className="fixed inset-x-0 bottom-20 z-30 mx-auto flex w-[calc(100%-2rem)] max-w-lg items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm shadow-lg">
      <span className="tabular-nums">
        {getExercise(set.exerciseId)?.name ?? set.exerciseId} {set.weight}kg × {set.reps} 삭제됨
      </span>
      <button type="button" onClick={onUndo} className="min-h-11 shrink-0 px-2 font-bold text-emerald-300">
        되돌리기
      </button>
    </div>
  );
}

export function LogPage({ go }: { go: (t: Tab) => void }) {
  const open = useOpenSession();
  const program = useActiveProgram();
  const sessions = useSessions();
  const deletion = usePendingDelete(useAllSets());
  const allSets = deletion.sets;
  const checkins = useCheckins();
  const now = useNow(1000);
  const [picker, setPicker] = useState(false);
  const [swapping, setSwapping] = useState<Slot | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [pairing, setPairing] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const notesList = useNotes();
  const notes = useMemo(() => new Map(notesList.map((n) => [n.exerciseId, n.text])), [notesList]);

  // 1분 단위(또는 데이터 변경 시)로만 컨텍스트 재계산 — 타이머 매초 갱신과 분리
  const minute = Math.floor(now / 60_000);
  const ctx = useMemo(
    () => buildContext({ now: Date.now(), sets: allSets, checkins, program: program ?? undefined, excludeSessionId: open?.id }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- minute 는 주기적 재계산 트리거
    [minute, allSets, checkins, program, open?.id],
  );

  const sessionSets = useMemo(() => (open?.id ? allSets.filter((s) => s.sessionId === open.id) : []), [allSets, open?.id]);
  const day = program && open && open.programId === program.id ? program.days.find((d) => d.id === open.dayId) : undefined;

  const slots = useMemo<Slot[]>(() => {
    const swaps = open?.swaps ?? {};
    const removed = new Set(open?.removed ?? []);
    const out: Slot[] = [];
    for (const pe of day?.exercises ?? []) {
      const to = swaps[pe.exerciseId];
      const ex = to ? getExercise(to) : undefined;
      if (to && ex) {
        const [repMin, repMax] = defaultRepRange(ex);
        out.push({ id: to, plannedId: pe.exerciseId, pe: { ...pe, exerciseId: to, repMin, repMax, restSec: recommendedRest(ex) } });
      } else out.push({ id: pe.exerciseId, plannedId: pe.exerciseId, pe });
    }
    for (const id of [...sessionSets.map((s) => s.exerciseId), ...(open?.added ?? []).map((x) => swaps[x] ?? x)]) {
      if (!out.some((s) => s.id === id)) out.push({ id });
    }
    const visible = out.filter((s) => !removed.has(s.id) || sessionSets.some((x) => x.exerciseId === s.id));
    const ids = applyOrder(visible.map((s) => s.id), open?.order);
    return ids.map((id) => visible.find((s) => s.id === id)!);
  }, [day, sessionSets, open?.added, open?.removed, open?.swaps, open?.order]);

  const plans = useMemo(
    () =>
      slots
        .map((slot) => {
          const plan = planExercise(ctx, slot.id, slot.pe);
          // 운동 중에 직접 정한 세트 수가 있으면 그대로
          const fixed = open?.sets?.[slot.id];
          return { slot, plan: plan && fixed ? { ...plan, suggestion: { ...plan.suggestion, sets: fixed } } : plan };
        })
        .filter((x): x is { slot: Slot; plan: ExercisePlan } => x.plan !== null),
    [slots, ctx, open?.sets],
  );

  // 슈퍼세트: 루틴 설정(계획 종목 → 실제 종목 id 로) 위에 이번 세션 설정
  const superset = useMemo(() => {
    const routine: Record<string, string> = {};
    for (const s of slots) if (s.pe?.superset) routine[s.id] = s.pe.superset;
    return effectiveSuperset(routine, open?.superset);
  }, [slots, open?.superset]);

  // 운동 중 화면 꺼짐 방지
  useEffect(() => {
    if (!open) return;
    let release: () => void = () => undefined;
    const acquire = () => void keepScreenOn().then((r) => (release = r));
    acquire();
    const onVis = () => document.visibilityState === 'visible' && acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      release();
    };
  }, [open]);

  if (open === undefined) return null;

  if (open === null) {
    const today = program ? scheduledDayFor(program, Date.now()) : undefined;
    const nextDay = today ?? (program ? nextProgramDay(program, sessions) : undefined);
    const begin = (init?: { programId?: number; dayId?: string }) => {
      unlockAudio();
      return startSession(init);
    };
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">운동 기록</h1>
        <PastRecordsShortcut />
        <Card title="운동 시작">
          <div className="space-y-2">
            {program?.id && nextDay && (
              <Button className="w-full py-3 text-base" onClick={() => begin({ programId: program.id, dayId: nextDay.id })}>
                루틴 시작: {nextDay.name}
              </Button>
            )}
            {program?.days
              .filter((d) => d.id !== nextDay?.id)
              .map((d) => (
                <Button key={d.id} variant="ghost" className="w-full" onClick={() => begin({ programId: program.id, dayId: d.id })}>
                  {d.name}
                </Button>
              ))}
            <Button variant="subtle" className="w-full" onClick={() => begin()}>
              자유 운동 시작
            </Button>
          </div>
        </Card>
        <PasteImport />
        <ManualEntryForm />
        <ManualEntryList />
        <TransferCard />
      </div>
    );
  }

  const lastSet = sessionSets.at(-1);
  const restOf = (plan: ExercisePlan) => open.rest?.[plan.exercise.id] ?? plan.restSec;
  const lastPlan = plans.find((p) => p.plan.exercise.id === lastSet?.exerciseId)?.plan;
  const doneOf = (id: string) => workingCount(sessionSets.filter((x) => x.exerciseId === id));
  // 슈퍼세트 짝이 아직 이번 라운드를 안 했으면 쉬지 말고 바로 짝 종목으로
  const lastPartner = lastSet ? supersetPartner(superset, lastSet.exerciseId) : undefined;
  const goPartner = !!lastSet && !!lastPartner && !lastSet.warmup && doneOf(lastPartner) < doneOf(lastSet.exerciseId);
  const restTarget = goPartner ? 15 : lastPlan ? restOf(lastPlan) : 120;
  const isDone = (plan: ExercisePlan) => doneOf(plan.exercise.id) >= plan.suggestion.sets;
  const doneCount = plans.filter((p) => isDone(p.plan)).length;

  async function changeRest(slot: Slot, plan: ExercisePlan, delta: number) {
    if (!open?.id) return;
    const next = clampRest(restOf(plan) + delta);
    await setSessionRest(open.id, slot.id, next);
  }

  async function changeSets(slot: Slot, plan: ExercisePlan, delta: number) {
    if (!open?.id) return;
    const next = Math.min(10, Math.max(1, plan.suggestion.sets + delta));
    await setSessionSets(open.id, slot.id, next);
  }

  /** 슈퍼세트 저장: 세션 + (루틴 종목끼리면) 루틴에도 */
  async function saveSuperset(map: Record<string, string>) {
    if (!open?.id) return;
    await setSessionSuperset(open.id, map);
  }

  async function pairWith(a: string, b: string) {
    if (!open?.id) return;
    setPairing(null);
    const base = { ...Object.fromEntries(slots.filter((s) => s.pe?.superset).map((s) => [s.id, s.pe!.superset!])), ...open.superset };
    await saveSuperset(pairSuperset(base, a, b));
    // 짝을 바로 아래로 옮겨 번갈아 하기 쉽게
    const ids = plans.map((p) => p.slot.id).filter((x) => x !== b);
    ids.splice(ids.indexOf(a) + 1, 0, b);
    await setSessionOrder(open.id, ids);
  }

  async function unpair(a: string) {
    if (!open?.id) return;
    setPairing(null);
    const base = { ...Object.fromEntries(slots.filter((s) => s.pe?.superset).map((s) => [s.id, s.pe!.superset!])), ...open.superset };
    await saveSuperset(unpairSuperset(base, a));
  }

  async function saveOrder(ids: string[]) {
    if (!open?.id) return;
    setOrdering(false);
    await setSessionOrder(open.id, ids);
  }

  async function finish() {
    if (!open?.id) return;
    await deletion.flush();
    await finishSession(open.id);
    setFinishing(false);
    go('today');
  }

  async function discard() {
    if (!open?.id) return;
    if (!window.confirm('이 세션과 기록된 세트를 모두 삭제할까요?')) return;
    await deletion.flush();
    await deleteSession(open.id);
    setFinishing(false);
  }

  async function cancelStart() {
    if (!open?.id) return;
    await deletion.flush();
    await cancelSession(open.id);
    setFinishing(false);
    setSwitching(false);
  }

  async function switchDay(dayId?: string) {
    if (!open?.id) return;
    await changeSessionDay(open.id, dayId && program?.id ? { programId: program.id, dayId } : {});
    setSwitching(false);
    setOrdering(false);
    setSwapping(null);
    setNotice(null);
  }

  async function addExercise(id: string) {
    if (!open?.id) return;
    setPicker(false);
    const shown = open.swaps?.[id] ?? id;
    if (plans.some((p) => p.slot.id === shown)) {
      setNotice(`${getExercise(shown)?.name ?? '이 종목'}은(는) 이미 목록에 있어요.`);
      document.getElementById(`ex-${shown}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!getExercise(id)) {
      setNotice('종목 정보를 찾지 못했어요. 다시 시도해 주세요.');
      return;
    }
    await addSessionExercise(open.id, id);
    setNotice(null);
    requestAnimationFrame(() => document.getElementById(`ex-${shown}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  async function removeExercise(slot: Slot, name: string) {
    if (!open?.id) return;
    const n = sessionSets.filter((s) => s.exerciseId === slot.id).length;
    if (!window.confirm(`"${name}"을(를) 이번 운동에서 삭제할까요?${n ? `
기록한 ${n}세트도 함께 지워집니다.` : ''}`)) return;
    const fromRoutine = !!(program?.id && day && slot.plannedId) && window.confirm(`루틴 "${day!.name}"에서도 빼서 다음부터 안 보이게 할까요?
(취소 = 이번 운동에서만 삭제)`);
    await deletion.flush();
    await removeSessionExercise(open.id, slot.id);
    if (fromRoutine && program?.id && day && slot.plannedId) {
      const days = program.days.map((d) => (d.id === day.id ? { ...d, exercises: d.exercises.filter((pe) => pe.exerciseId !== slot.plannedId) } : d));
      await db.programs.update(program.id, { days });
    }
    if (swapping?.id === slot.id) setSwapping(null);
  }

  async function doSwap(slot: Slot, to: string, alsoRoutine: boolean) {
    if (!open?.id) return;
    if (slot.plannedId) {
      await swapExercise(open.id, slot.plannedId, to);
      if (alsoRoutine && program?.id && day) {
        await db.programs.update(program.id, { days: replaceInProgram(program, day.id, slot.plannedId, to).days });
        await forgetSwap(open.id, slot.plannedId); // 루틴 자체가 바뀌었으므로 세션 교체 내역은 불필요
      }
    } else {
      await swapAddedExercise(open.id, slot.id, to);
    }
    setSwapping(null);
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{day?.name ?? '자유 운동'}</h1>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => setSwitching((v) => !v)}>
            루틴 변경
          </Button>
          {plans.length > 1 && (
            <Button variant="ghost" onClick={() => setOrdering((o) => !o)}>
              순서 변경
            </Button>
          )}
          <Button variant="danger" onClick={discard}>
            삭제
          </Button>
        </div>
      </header>

      {/* 맨 아래로 내려가도 운동 시간·진행률·휴식 타이머가 보이도록 상단 고정 */}
      <div role="region" aria-label="운동 진행" className="sticky top-0 z-20 -mx-4 space-y-2 border-b border-slate-800 bg-slate-950/95 px-4 py-2 backdrop-blur">
        <div className="flex items-center gap-3">
          <span className="text-2xl font-bold tabular-nums">{fmtDuration(Math.floor((now - open.startedAt) / 1000))}</span>
          <div className="flex-1">
            <div className="h-2.5 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full bg-emerald-400 transition-all" style={{ width: `${plans.length ? (doneCount / plans.length) * 100 : 0}%` }} />
            </div>
            <p className="mt-0.5 flex justify-between text-xs tabular-nums">
              <span className="font-semibold text-emerald-300">
                {doneCount}/{plans.length} 종목 완료 · {plans.length ? Math.round((doneCount / plans.length) * 100) : 0}%
              </span>
              <span className="text-slate-400">{sessionSets.filter((s) => !s.warmup).length}세트</span>
            </p>
          </div>
        </div>
        {lastSet && <RestTimer startedAt={lastSet.completedAt} defaultTarget={restTarget} now={now} setKey={lastSet.id} />}
        {goPartner && (
          <p className="rounded-lg bg-violet-950/60 px-3 py-1.5 text-sm font-semibold text-violet-200">
            슈퍼세트 — 쉬지 말고 바로 {getExercise(lastPartner!)?.name}
          </p>
        )}
      </div>

      {switching && (
        <Card title="잘못 고르셨나요?" right={<Button variant="subtle" onClick={() => setSwitching(false)}>닫기</Button>} className="border-sky-700">
          <p className="mb-2 text-xs text-slate-400">
            {sessionSets.length ? `이미 기록한 ${sessionSets.length}세트는 그대로 두고 루틴만 바꿉니다.` : '아직 기록한 세트가 없어 바로 바꾸거나 취소할 수 있어요.'}
          </p>
          <div className="space-y-1.5">
            {program?.days
              .filter((d) => d.id !== open.dayId || open.programId !== program.id)
              .map((d) => (
                <Button key={d.id} variant="ghost" className="w-full" onClick={() => switchDay(d.id)}>
                  {d.name}(으)로 바꾸기
                </Button>
              ))}
            {open.dayId && (
              <Button variant="ghost" className="w-full" onClick={() => switchDay()}>
                자유 운동으로 바꾸기
              </Button>
            )}
            {sessionSets.length === 0 && (
              <Button variant="subtle" className="w-full" onClick={cancelStart}>
                운동 시작 취소 (처음 화면으로)
              </Button>
            )}
          </div>
        </Card>
      )}

      {ordering && <OrderEditor items={plans.map((p) => ({ id: p.slot.id, name: p.plan.exercise.name, done: isDone(p.plan) }))} onSave={saveOrder} onClose={() => setOrdering(false)} />}

      {plans.length === 0 && <Empty>아래에서 운동을 추가하세요.</Empty>}

      {plans.map(({ slot, plan }) => (
        <div key={slot.id} id={`ex-${slot.id}`} className="scroll-mt-28 space-y-2">
          <ExerciseLogCard
            plan={plan}
            sessionId={open.id!}
            done={sessionSets.filter((s) => s.exerciseId === plan.exercise.id)}
            lastTime={exerciseHistory(ctx.sets, plan.exercise.id).at(-1)?.sets}
            swappedFrom={slot.plannedId && slot.plannedId !== slot.id ? getExercise(slot.plannedId)?.name : undefined}
            onSwap={() => setSwapping(swapping?.id === slot.id ? null : slot)}
            onRemove={() => removeExercise(slot, plan.exercise.name)}
            onDeleteSet={deletion.remove}
            beforeLog={deletion.flush}
            restSec={restOf(plan)}
            onRest={(d) => changeRest(slot, plan, d)}
            onSets={(d) => changeSets(slot, plan, d)}
            note={notes.get(plan.exercise.id)}
            superset={superset[slot.id] ? { letter: superset[slot.id]!, partner: getExercise(supersetPartner(superset, slot.id) ?? '')?.name } : undefined}
            onSuperset={() => setPairing(pairing === slot.id ? null : slot.id)}
          />
          {pairing === slot.id && (
            <Card title="슈퍼세트" right={<Button variant="subtle" onClick={() => setPairing(null)}>닫기</Button>} className="border-violet-700">
              <p className="mb-2 text-xs text-slate-400">두 종목을 쉬지 않고 번갈아 합니다. 짝 종목은 바로 아래로 옮기고, 루틴 종목이면 다음에도 묶여 있어요.</p>
              <div className="space-y-1.5">
                {plans
                  .filter((p) => p.slot.id !== slot.id)
                  .map((p) => (
                    <Button key={p.slot.id} variant="ghost" className="w-full" onClick={() => pairWith(slot.id, p.slot.id)}>
                      {withWa(p.plan.exercise.name)} 묶기{superset[p.slot.id] ? ` (지금 ${superset[p.slot.id]} 그룹)` : ''}
                    </Button>
                  ))}
                {plans.length < 2 && <p className="text-sm text-slate-400">함께 묶을 종목을 먼저 추가하세요.</p>}
                {superset[slot.id] && (
                  <Button variant="subtle" className="w-full" onClick={() => unpair(slot.id)}>
                    슈퍼세트 해제
                  </Button>
                )}
              </div>
            </Card>
          )}
          {swapping?.id === slot.id && <SwapPicker slot={slot} notes={notes} canApplyToRoutine={!!slot.plannedId && !!day} onPick={(to, routine) => doSwap(slot, to, routine)} onClose={() => setSwapping(null)} />}
        </div>
      ))}

      {notice && (
        <p role="status" className="rounded-xl border border-amber-700 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
          {notice}
        </p>
      )}

      {picker ? (
        <ExercisePicker notes={notes} onPick={addExercise} onClose={() => setPicker(false)} />
      ) : (
        <Button variant="ghost" className="w-full" onClick={() => (setNotice(null), setPicker(true))}>
          + 운동 추가
        </Button>
      )}

      {finishing ? (
        <FinishCard
          sets={sessionSets}
          elapsedSec={Math.floor((now - open.startedAt) / 1000)}
          unfinished={plans.filter((p) => !isDone(p.plan)).map((p) => `${p.plan.exercise.name} ${doneOf(p.slot.id)}/${p.plan.suggestion.sets}`)}
          onFinish={finish}
          onClose={() => setFinishing(false)}
        />
      ) : (
        <Button className="w-full py-3 text-base" onClick={() => setFinishing(true)}>
          운동 종료
        </Button>
      )}
      <UndoBar set={deletion.pending} onUndo={deletion.undo} />
    </div>
  );
}

// ─────────────────────────────── 종료 전 요약

function FinishCard({ sets, elapsedSec, unfinished, onFinish, onClose }: { sets: SetLog[]; elapsedSec: number; unfinished: string[]; onFinish: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const sum = summarizeSets(sets);
  return (
    <Card title="이번 운동 요약" className="border-emerald-700">
      {sets.length === 0 ? (
        <p className="text-sm text-amber-200">기록한 세트가 없습니다. 지금 끝내면 이 운동은 저장되지 않습니다.</p>
      ) : (
        <>
          <p className="text-sm font-semibold tabular-nums">
            {fmtDuration(elapsedSec)} · {sum.sets}세트 · 총 {sum.tonnage.toLocaleString()}kg{sum.warmups ? ` · 워밍업 ${sum.warmups}` : ''}
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {sum.exercises.map((e) => (
              <li key={e.id}>
                {getExercise(e.id)?.name ?? e.id} <span className="text-xs text-slate-400 tabular-nums">{e.summary}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {unfinished.length > 0 && <p className="mt-2 text-sm text-amber-300">목표 세트가 남은 종목: {unfinished.join(', ')}</p>}
      <div className="mt-3 flex gap-2">
        <Button variant="ghost" className="flex-1" onClick={onClose}>
          계속 운동
        </Button>
        <Button className="flex-1" disabled={busy} onClick={() => (setBusy(true), void onFinish().finally(() => setBusy(false)))}>
          {sets.length ? '종료하고 저장' : '저장 없이 끝내기'}
        </Button>
      </div>
    </Card>
  );
}

// ─────────────────────────────── RIR 선택

/** null = 모름 (기본값으로 채우고 "추정"으로 표시) */
export function RirChoice({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const opts: { v: number | null; label: string }[] = [
    { v: 0, label: '0' },
    { v: 1, label: '1' },
    { v: 2, label: '2' },
    { v: 3, label: '3' },
    { v: 4, label: '4+' },
    { v: null, label: '모름' },
  ];
  return (
    <div>
      <span className="text-xs text-slate-400">몇 개 더 할 수 있었나요? (RIR · 0 = 더는 못 함)</span>
      <div className="mt-1 grid grid-cols-6 gap-1">
        {opts.map((o) => (
          <button
            key={o.label}
            type="button"
            onClick={() => onChange(o.v)}
            aria-pressed={value === o.v}
            className={`h-10 rounded-lg text-sm font-semibold ${value === o.v ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────── 종목 카드

function ExerciseLogCard({
  plan,
  sessionId,
  done,
  lastTime,
  swappedFrom,
  onSwap,
  onRemove,
  onDeleteSet,
  beforeLog,
  restSec,
  onRest,
  onSets,
  note,
  superset,
  onSuperset,
}: {
  plan: ExercisePlan;
  sessionId: number;
  done: SetLog[];
  lastTime?: SetLog[];
  swappedFrom?: string;
  onSwap: () => void;
  onRemove: () => void;
  onDeleteSet: (s: SetLog) => void;
  /** 세트 저장 직전: 미뤄 둔 삭제를 확정해 순서·휴식 계산에서 빠지게 */
  beforeLog: () => Promise<void>;
  restSec: number;
  onRest: (delta: number) => void;
  onSets: (delta: number) => void;
  note?: string;
  superset?: { letter: string; partner?: string };
  onSuperset: () => void;
}) {
  const s = plan.suggestion;
  const inc = plan.exercise.increment || 1;
  const { weight: initWeight, reps: initReps } = nextWorkInput({ done, suggestion: s, lastTime, bodyweight: plan.exercise.equipment === 'bodyweight' });
  const [weight, setWeightRaw] = useState(initWeight);
  const [reps, setRepsRaw] = useState(initReps);
  const [rir, setRir] = useState<number | null>(null);
  const [warmup, setWarmup] = useState(false);
  const [drop, setDrop] = useState(false);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const working = done.filter((d) => !d.warmup && !d.drop);
  const complete = working.length >= s.sets;
  const [more, setMore] = useState(false);
  const showInputs = !complete || more;

  // DB 로드가 끝나 처방이 바뀌면, 사용자가 직접 수정하기 전까지는 입력값을 처방에 맞춘다
  const touched = useRef(false);
  useEffect(() => {
    if (touched.current) return;
    setWeightRaw(initWeight);
    setRepsRaw(initReps);
  }, [initWeight, initReps]);
  const setWeight = (v: number) => ((touched.current = true), setWeightRaw(v));
  const setReps = (v: number) => ((touched.current = true), setRepsRaw(v));

  // 코드로 값을 채울 때는 입력 칸을 새로 그린다: 포커스가 남은 칸의 입력 중 글자가 새 값을 가리지 않게 (iOS)
  const [fillKey, setFillKey] = useState(0);
  const fill = (v: { weight: number; reps: number }, byUser: boolean) => {
    touched.current = byUser;
    setWeightRaw(v.weight);
    setRepsRaw(v.reps);
    setFillKey((k) => k + 1);
  };

  const prevWork = working.at(-1);
  const saving = useRef(false);

  async function add(v: { weight: number; reps: number; warmup: boolean; drop: boolean }) {
    if (saving.current) return; // 빠른 두 번 탭으로 중복 기록되는 것 방지
    saving.current = true;
    unlockAudio();
    setBusy(true);
    try {
      await beforeLog();
      await logSet({ sessionId, exerciseId: plan.exercise.id, weight: v.weight, reps: v.reps, rir: rir ?? DEFAULT_UNKNOWN_RIR, rirEstimated: rir === null, warmup: v.warmup, ...(v.drop && !v.warmup ? { drop: true } : {}) });
      // 워밍업·드랍 뒤에는 그 무게를 남기지 않고 작업 세트 값으로 되돌린다
      fill(v.warmup || v.drop ? { weight: initWeight, reps: initReps } : v, false);
      setWarmup(false);
      setDrop(false);
      setMore(false);
      setAddError(null);
    } catch (e) {
      setAddError(e instanceof Error ? e.message : '세트를 저장하지 못했습니다.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  let workNo = 0;
  return (
    <Card
      title={plan.exercise.name}
      className={complete ? 'border-2 border-emerald-500! bg-emerald-950/50!' : ''}
      right={
        <span className="flex items-center gap-1">
          {complete ? (
            <span className="rounded-full bg-emerald-500 px-3 py-1 text-sm font-bold whitespace-nowrap text-slate-950">✓ 완료</span>
          ) : (
            <Badge tone="slate">
              {working.length}/{s.sets}세트
            </Badge>
          )}
          <button type="button" onClick={onSwap} className="h-8 rounded-lg border border-slate-700 px-2 text-xs text-slate-200">
            교체
          </button>
          <button type="button" onClick={onRemove} aria-label={`${plan.exercise.name} 삭제`} className="h-8 rounded-lg border border-slate-700 px-2 text-xs text-rose-300">
            삭제
          </button>
        </span>
      }
    >
      <div className="mb-2 flex gap-1" aria-label="세트 진행">
        {Array.from({ length: Math.max(s.sets, working.length) }, (_, i) => (
          <span key={i} className={`h-2 flex-1 rounded-full ${i < working.length ? 'bg-emerald-400' : 'bg-slate-700'}`} />
        ))}
      </div>
      {swappedFrom && <p className="mb-1 text-xs text-sky-300">↺ {swappedFrom} 대신</p>}
      {superset && (
        <p className="mb-1 text-xs font-semibold text-violet-300">
          슈퍼세트 {superset.letter}
          {superset.partner ? ` · ${withWa(superset.partner)} 번갈아` : ''}
        </p>
      )}
      {noteDraft !== null ? (
        <div className="mb-2 space-y-1.5">
          <textarea
            aria-label={`${plan.exercise.name} 메모`}
            autoFocus
            rows={2}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="예: 시트 높이 4, 어깨 내리고 천천히"
            className="w-full rounded-xl border border-amber-700 bg-slate-950 px-3 py-2 text-base outline-none"
          />
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setNoteDraft(null)}>
              취소
            </Button>
            <Button className="flex-1" onClick={() => void saveExerciseNote(plan.exercise.id, noteDraft).then(() => setNoteDraft(null))}>
              메모 저장
            </Button>
          </div>
        </div>
      ) : (
        note && (
          <button type="button" onClick={() => setNoteDraft(note)} className="mb-2 block w-full rounded-lg bg-amber-950/40 px-3 py-1.5 text-left text-sm whitespace-pre-wrap text-amber-200">
            📝 {note}
          </button>
        )
      )}
      <p className="text-sm text-slate-300 tabular-nums">
        <Badge tone="sky">{ACTION_LABEL[s.action]}</Badge> 목표 {s.weight === null ? '무게 찾기' : `${s.weight}kg`} × {s.repsTarget}회 · RIR {s.rir} · 범위 {plan.repMin}~{plan.repMax}회
      </p>
      {lastTime && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums">
          <span>지난번{showInputs ? ' (눌러서 값 복사)' : ''}:</span>
          {lastTime.map((x, i) => (
            <button
              key={x.id ?? i}
              type="button"
              disabled={!showInputs}
              aria-label={`지난번 ${i + 1}번째 ${x.weight}kg ${x.reps}회 복사`}
              onClick={() => (fill(x, true), setWarmup(false), setDrop(!!x.drop))}
              className="min-h-8 rounded-lg border border-slate-700 px-2 text-slate-300 disabled:border-transparent disabled:px-0 disabled:text-slate-500"
            >
              {x.weight}×{x.reps}
              {x.drop ? 'D' : ''}
            </button>
          ))}
        </div>
      )}
      <WhyCard reasons={plan.reasons} />

      {done.length > 0 && (
        <ol className="mt-3 space-y-1">
          {done.map((d) => {
            const label = d.warmup ? 'W' : d.drop ? 'D' : String(++workNo);
            return editing === d.id ? (
              <SetEditor key={d.id} set={d} inc={inc} onDone={() => setEditing(null)} />
            ) : (
              <li key={d.id} className="flex items-center gap-1 rounded-lg bg-slate-950/60 px-3 py-1.5 text-sm tabular-nums">
                <span className="w-6 text-slate-500">{label}</span>
                <span className="flex-1">
                  {d.weight}kg × {d.reps} <span className="text-slate-400">{d.rirEstimated ? 'RIR 추정' : `RIR ${d.rir}`}</span>
                </span>
                {d.restSec !== undefined && <span className="mr-1 text-xs text-slate-500">휴식 {fmtDuration(d.restSec)}</span>}
                <button type="button" aria-label={`${label}세트 수정`} className="px-1.5 text-xs text-slate-400 hover:text-emerald-300" onClick={() => setEditing(d.id ?? null)}>
                  수정
                </button>
                <button type="button" aria-label={`${label}세트 삭제`} className="px-1.5 text-slate-500 hover:text-rose-400" onClick={() => onDeleteSet(d)}>
                  ✕
                </button>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        <button type="button" onClick={() => setNoteDraft(note ?? '')} className="h-8 rounded-lg border border-slate-700 px-2.5 text-slate-200">
          {note ? '메모 수정' : '📝 메모'}
        </button>
        <button type="button" onClick={onSuperset} className={`h-8 rounded-lg border px-2.5 ${superset ? 'border-violet-600 text-violet-200' : 'border-slate-700 text-slate-200'}`}>
          {superset ? `슈퍼세트 ${superset.letter}` : '슈퍼세트'}
        </button>
      </div>

      <div className="mt-2 flex items-center gap-2 text-sm">
        <span className="w-14 text-slate-400">목표</span>
        <button type="button" aria-label="세트 줄이기" onClick={() => onSets(-1)} disabled={s.sets <= 1} className="h-8 w-10 rounded-lg bg-slate-800 disabled:opacity-30">
          −1
        </button>
        <span className="min-w-20 text-center font-semibold tabular-nums">{s.sets}세트</span>
        <button type="button" aria-label="세트 늘리기" onClick={() => onSets(1)} disabled={s.sets >= 10} className="h-8 w-10 rounded-lg bg-slate-800 disabled:opacity-30">
          +1
        </button>
      </div>

      <div className="mt-2 flex items-center gap-2 text-sm">
        <span className="w-14 text-slate-400">세트 사이</span>
        <button type="button" aria-label="휴식 줄이기" onClick={() => onRest(-15)} className="h-8 w-10 rounded-lg bg-slate-800">
          −15
        </button>
        <span className="min-w-20 text-center font-semibold tabular-nums">휴식 {fmtDuration(restSec)}</span>
        <button type="button" aria-label="휴식 늘리기" onClick={() => onRest(15)} className="h-8 w-10 rounded-lg bg-slate-800">
          +15
        </button>
      </div>

      {!showInputs && (
        <Button variant="ghost" className="mt-3 w-full" onClick={() => setMore(true)}>
          한 세트 더
        </Button>
      )}
      {showInputs && (
        <>
      {addError && <p className="mt-2 rounded-lg bg-rose-950/60 px-3 py-2 text-sm text-rose-200">{addError}</p>}
      {prevWork && (
        <Button variant="ghost" className="mt-3 w-full tabular-nums" disabled={busy} onClick={() => add({ weight: prevWork.weight, reps: prevWork.reps, warmup: false, drop: false })}>
          이전 세트 그대로 기록 · {prevWork.weight}kg × {prevWork.reps}
        </Button>
      )}
      <div key={fillKey} className="mt-3 grid grid-cols-2 gap-2">
        <Stepper label="무게" suffix="kg" value={weight} onChange={setWeight} step={inc} />
        <Stepper label="반복" suffix="회" value={reps} onChange={setReps} step={1} />
      </div>
      <div className="mt-2">
        <RirChoice value={rir} onChange={setRir} />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <label className="flex items-center gap-1.5 text-sm text-slate-400">
          <input type="checkbox" checked={warmup} onChange={(e) => (setWarmup(e.target.checked), e.target.checked && setDrop(false))} className="h-4 w-4 accent-emerald-500" />
          워밍업
        </label>
        <label className="flex items-center gap-1.5 text-sm text-slate-400">
          <input type="checkbox" checked={drop} onChange={(e) => (setDrop(e.target.checked), e.target.checked && setWarmup(false))} className="h-4 w-4 accent-violet-500" />
          드랍
        </label>
        <Button className="flex-1 py-3" onClick={() => add({ weight, reps, warmup, drop })} disabled={busy || reps <= 0}>
          세트 완료 ✓
        </Button>
      </div>
        </>
      )}
    </Card>
  );
}

export function SetEditor({ set, inc, onDone }: { set: SetLog; inc: number; onDone: () => void }) {
  const [weight, setWeight] = useState(set.weight);
  const [reps, setReps] = useState(set.reps);
  const [rir, setRir] = useState<number | null>(set.rirEstimated ? null : set.rir);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    try {
      await updateSet(set.id!, { weight, reps, rir });
      onDone();
    } catch (e) {
      setErr(e instanceof ManualRecordError ? e.message : '수정에 실패했습니다.');
    }
  }

  return (
    <li className="space-y-2 rounded-lg border border-emerald-800 bg-slate-950/80 p-2">
      <div className="grid grid-cols-2 gap-2">
        <Stepper label="수정 무게" suffix="kg" value={weight} onChange={setWeight} step={inc} />
        <Stepper label="수정 반복" suffix="회" value={reps} onChange={setReps} step={1} />
      </div>
      <RirChoice value={rir} onChange={setRir} />
      {err && (
        <p role="alert" className="text-sm text-rose-300">
          {err}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="ghost" className="flex-1" onClick={onDone}>
          취소
        </Button>
        <Button className="flex-1" onClick={save}>
          수정 저장
        </Button>
      </div>
    </li>
  );
}

// ─────────────────────────────── 종목 교체

function SwapPicker({
  slot,
  notes,
  canApplyToRoutine,
  onPick,
  onClose,
}: {
  slot: Slot;
  notes: Map<string, string>;
  canApplyToRoutine: boolean;
  onPick: (to: string, alsoRoutine: boolean) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [muscle, setMuscle] = useState<Muscle>(() => (Object.entries(getExercise(slot.id)?.muscles ?? {}).find(([, c]) => c >= 1)?.[0] as Muscle | undefined) ?? 'chest');
  const base = slot.plannedId ?? slot.id;
  const alts = alternativesFor(slot.id, 8);
  const query = q.trim();
  const squash = (t: string) => t.replace(/\s/g, '');
  const list = query ? allExercises().filter((e) => e.id !== slot.id && squash(e.name).includes(squash(query))) : alts;
  const exact = allExercises().some((e) => e.name === query);

  return (
    <Card title="종목 교체" right={<Button variant="subtle" onClick={onClose}>닫기</Button>} className="border-sky-800">
      {chosen ? (
        <div className="space-y-2">
          <p className="text-sm">
            <b>{getExercise(chosen)?.name}</b>(으)로 바꿉니다.
          </p>
          {notes.get(chosen) && <p className="rounded-lg bg-amber-950/40 px-3 py-1.5 text-sm text-amber-200">📝 {notes.get(chosen)}</p>}
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => onPick(chosen, false)}>
              이번만
            </Button>
            {canApplyToRoutine && (
              <Button className="flex-1" onClick={() => onPick(chosen, true)}>
                루틴에도 반영
              </Button>
            )}
          </div>
          {!canApplyToRoutine && (
            <Button variant="ghost" className="w-full" onClick={() => onPick(chosen, false)}>
              바꾸기
            </Button>
          )}
        </div>
      ) : (
        <>
          <p className="mb-2 text-xs text-slate-400">같은 부위를 자극하는 종목입니다. 처음 하는 종목은 "무게 찾기"부터 시작합니다. 목록에 없으면 이름을 입력해 새로 만드세요.</p>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="다른 종목 검색 또는 새 이름"
            className="mb-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base outline-none focus:border-emerald-500"
          />
          {query && !exact && (
            <div className="mb-2 space-y-2 rounded-xl border border-emerald-700 p-2">
              <select aria-label="새 종목 주로 쓰는 부위" value={muscle} onChange={(e) => setMuscle(e.target.value as Muscle)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base">
                {MUSCLES.map((m) => (
                  <option key={m} value={m}>
                    주로 쓰는 부위: {MUSCLE_LABEL[m]}
                  </option>
                ))}
              </select>
              <Button className="w-full" onClick={async () => setChosen(await createCustomExercise({ name: query, muscle, compound: false }))}>
                "{query}" 새 종목으로 만들어 교체
              </Button>
            </div>
          )}
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {base !== slot.id && (
              <li>
                <button type="button" onClick={() => setChosen(base)} className="w-full rounded-lg px-3 py-2 text-left text-sky-300 hover:bg-slate-800">
                  ↺ 원래 종목으로: {getExercise(base)?.name}
                </button>
              </li>
            )}
            {list.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => setChosen(e.id)} className="w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800">
                  <span className="flex justify-between">
                    <span>{e.name}</span>
                    <span className="text-xs text-slate-500">{e.compound ? '복합' : '고립'}</span>
                  </span>
                  {notes.get(e.id) && <span className="block truncate text-xs text-amber-300">📝 {notes.get(e.id)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

// ─────────────────────────────── 운동 추가

function ExercisePicker({ notes, onPick, onClose }: { notes: Map<string, string>; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [muscle, setMuscle] = useState<Muscle>('chest');
  const [compound, setCompound] = useState(false);
  const query = q.trim();
  const list = allExercises().filter((e) => e.name.replace(/\s/g, '').includes(query.replace(/\s/g, '')));
  const exact = list.some((e) => e.name === query);

  async function create(n = name, m = muscle, c = compound) {
    if (!n.trim()) return;
    onPick(await createCustomExercise({ name: n, muscle: m, compound: c }));
  }

  return (
    <Card title="운동 추가" right={<Button variant="subtle" onClick={onClose}>닫기</Button>}>
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="운동 이름 검색"
        className="mb-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base outline-none focus:border-emerald-500"
      />
      {query && !exact && (
        <div className="mb-2 space-y-2 rounded-xl border border-emerald-700 p-2">
          <select aria-label="주로 쓰는 부위" value={muscle} onChange={(e) => setMuscle(e.target.value as Muscle)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base">
            {MUSCLES.map((m) => (
              <option key={m} value={m}>
                주로 쓰는 부위: {MUSCLE_LABEL[m]}
              </option>
            ))}
          </select>
          <Button className="w-full" onClick={() => create(query, muscle, compound)}>
            "{query}" 새 종목으로 추가
          </Button>
        </div>
      )}
      <ul className="max-h-72 space-y-1 overflow-y-auto">
        {list.map((e) => (
          <li key={e.id}>
            <button type="button" onClick={() => onPick(e.id)} className="w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800">
              <span className="flex justify-between">
                <span>{e.name}</span>
                <span className="text-xs text-slate-500">
                  {(Object.entries(e.muscles) as [Muscle, number][])
                    .filter(([, c]) => c >= 1)
                    .map(([m]) => MUSCLE_LABEL[m])
                    .join('·')}
                </span>
              </span>
              {notes.get(e.id) && <span className="block truncate text-xs text-amber-300">📝 {notes.get(e.id)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {creating ? (
        <div className="mt-3 space-y-2 border-t border-slate-800 pt-3">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="새 운동 이름" className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base outline-none" />
          <select value={muscle} onChange={(e) => setMuscle(e.target.value as Muscle)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base">
            {MUSCLES.map((m) => (
              <option key={m} value={m}>
                주동근: {MUSCLE_LABEL[m]}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={compound} onChange={(e) => setCompound(e.target.checked)} className="accent-emerald-500" />
            다관절(복합) 운동
          </label>
          <Button className="w-full" onClick={() => create()} disabled={!name.trim()}>
            만들고 추가
          </Button>
        </div>
      ) : (
        <Button variant="subtle" className="mt-3 w-full" onClick={() => setCreating(true)}>
          목록에 없는 운동 만들기
        </Button>
      )}
    </Card>
  );
}

// ─────────────────────────────── 순서 변경 (전체 목록에서 한 번에)

function OrderEditor({ items, onSave, onClose }: { items: { id: string; name: string; done: boolean }[]; onSave: (ids: string[]) => void; onClose: () => void }) {
  const [ids, setIds] = useState(items.map((i) => i.id));
  const byId = (id: string) => items.find((i) => i.id === id)!;
  return (
    <Card title="운동 순서" right={<Button variant="subtle" onClick={onClose}>닫기</Button>} className="border-emerald-700">
      <p className="mb-2 text-xs text-slate-400">종목을 꾹 잡고 원하는 위치로 끌어다 놓으세요. "순서 저장"하면 루틴의 순서도 같이 바뀝니다.</p>
      <DragList
        label="운동 순서"
        items={ids}
        keyOf={(id) => id}
        onMove={(from, to) => setIds((x) => moveIndex(x, from, to))}
        render={(id, i, handle, dragging) => {
          const it = byId(id);
          return (
            <div {...handle} aria-label={`${it.name} 끌어서 이동`} className={`flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 ${dragging ? 'bg-slate-700' : 'bg-slate-950/60'}`}>
              <span className="w-6 text-center font-bold text-slate-400 tabular-nums">{i + 1}</span>
              <span className={`flex-1 ${it.done ? 'text-emerald-300' : ''}`}>
                {it.name}
                {it.done ? ' ✓' : ''}
              </span>
              <span aria-hidden className="text-xl text-slate-500">≡</span>
            </div>
          );
        }}
      />
      <Button className="mt-3 w-full py-3" onClick={() => onSave(ids)}>
        순서 저장
      </Button>
    </Card>
  );
}
