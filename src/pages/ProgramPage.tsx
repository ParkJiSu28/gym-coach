import { useState } from 'react';
import { Badge, Button, Card, CitationChip, WhyCard, fmtDuration } from '../components/ui';
import { db, saveActiveProgram } from '../data/db';
import { useActiveProgram, useAllSets, useCheckins, useNow, useSessions } from '../data/hooks';
import { WeekdayPicker } from '../components/WeekdayPicker';
import { RoutineCoach } from '../components/RoutineCoach';
import { recommendFromRecords } from '../engine/recommend';
import { scheduleWarnings, sortWeekdays, WEEKDAY_LABEL, weekdayPlan } from '../engine/schedule';
import { allExercises, getExercise } from '../domain/exercises';
import { VOLUME_LANDMARKS } from '../domain/research';
import { MUSCLES, MUSCLE_LABEL, type Program } from '../domain/types';
import { mesoPosition, recommendedRest } from '../engine/progression';
import { dayDurationMin, defaultRepRange, programWeeklyVolume } from '../engine/splits';
import { volumeStatus } from '../engine/volume';
import { clampRest, moveIndex } from '../engine/sessionEdit';
import { DragList } from '../components/DragList';

export function ProgramPage() {
  const program = useActiveProgram();
  if (program === undefined) return null;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">루틴</h1>
      <RoutineCoach />
      {program ? (
        <ProgramEditor program={program} />
      ) : (
        <Card title="루틴이 없습니다">
          <p className="text-sm text-slate-400">위에서 Claude에게 "내 기록을 보고 루틴을 짜 줘"라고 말하면 대화로 루틴을 만들고 바로 등록할 수 있어요.</p>
        </Card>
      )}
    </div>
  );
}

function DayList({ program, editable = false, onChange }: { program: Program; editable?: boolean; onChange?: (p: Program) => void }) {
  const update = (fn: (p: Program) => void) => {
    const next: Program = structuredClone(program);
    fn(next);
    onChange?.(next);
  };
  return (
    <div className="space-y-3">
      {program.days.map((d, di) => (
        <div key={d.id} className="rounded-xl bg-slate-950/50 p-3">
          <p className="mb-2 flex justify-between font-semibold">
            <span>{d.name}</span>
            <span className="text-sm font-normal text-slate-400">약 {dayDurationMin(d)}분</span>
          </p>
          <DragList
            className="space-y-1.5 text-sm"
            items={d.exercises.map((pe, ei) => ({ pe, key: `${pe.exerciseId}-${d.exercises.slice(0, ei).filter((x) => x.exerciseId === pe.exerciseId).length}` }))}
            keyOf={(x) => x.key}
            onMove={(from, to) => update((p) => void (p.days[di]!.exercises = moveIndex(p.days[di]!.exercises, from, to)))}
            render={({ pe }, ei, handle, dragging) => (
              <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg ${dragging ? 'bg-slate-800' : ''}`}>
                {editable && (
                  <span {...handle} aria-label={`${getExercise(pe.exerciseId)?.name ?? pe.exerciseId} 끌어서 이동`} className="-my-1 flex h-9 w-8 items-center justify-center text-xl text-slate-500">
                    ≡
                  </span>
                )}
                <span className="flex-1">
                  {getExercise(pe.exerciseId)?.name ?? pe.exerciseId}
                  {pe.targetWeight !== undefined && (
                    <span className="block text-xs text-emerald-300 tabular-nums">
                      목표 {pe.targetWeight}kg × {pe.targetReps}회
                    </span>
                  )}
                </span>
                {editable ? (
                  <span className="flex flex-wrap items-center gap-1 tabular-nums">
                    <button type="button" aria-label="세트 감소" className="h-7 w-7 rounded bg-slate-800" onClick={() => update((p) => void (p.days[di]!.exercises[ei]!.sets = Math.max(1, pe.sets - 1)))}>
                      −
                    </button>
                    <span className="w-10 text-center">{pe.sets}세트</span>
                    <button type="button" aria-label="세트 증가" className="h-7 w-7 rounded bg-slate-800" onClick={() => update((p) => void (p.days[di]!.exercises[ei]!.sets = Math.min(8, pe.sets + 1)))}>
                      +
                    </button>
                    <span className="w-14 text-right text-slate-400">
                      {pe.repMin}~{pe.repMax}회
                    </span>
                    <button type="button" aria-label="휴식 줄이기" className="h-7 w-7 rounded bg-slate-800" onClick={() => update((p) => void (p.days[di]!.exercises[ei]!.restSec = clampRest(pe.restSec - 15)))}>
                      −
                    </button>
                    <span className="w-12 text-center text-xs text-slate-400">휴식 {fmtDuration(pe.restSec)}</span>
                    <button type="button" aria-label="휴식 늘리기" className="h-7 w-7 rounded bg-slate-800" onClick={() => update((p) => void (p.days[di]!.exercises[ei]!.restSec = clampRest(pe.restSec + 15)))}>
                      +
                    </button>
                    <button type="button" aria-label="종목 삭제" className="h-7 w-7 text-slate-500 hover:text-rose-400" onClick={() => update((p) => void p.days[di]!.exercises.splice(ei, 1))}>
                      ✕
                    </button>
                  </span>
                ) : (
                  <span className="text-slate-400 tabular-nums">
                    {pe.sets}세트 × {pe.repMin}~{pe.repMax}회
                  </span>
                )}
              </div>
            )}
          />
          {editable && (
            <select
              value=""
              onChange={(e) => {
                const ex = getExercise(e.target.value);
                if (!ex) return;
                const [repMin, repMax] = defaultRepRange(ex);
                update((p) => void p.days[di]!.exercises.push({ exerciseId: ex.id, sets: 3, repMin, repMax, restSec: recommendedRest(ex) }));
              }}
              className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-400"
            >
              <option value="">+ 종목 추가</option>
              {allExercises().map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          )}
        </div>
      ))}
    </div>
  );
}

function VolumeTable({ program, daysPerWeek }: { program: Program; daysPerWeek: number }) {
  const vol = programWeeklyVolume(program.days, daysPerWeek);
  return (
    <details className="mt-3 rounded-xl border border-slate-800 p-3">
      <summary className="text-sm font-semibold">주간 계획 볼륨 (부위별 환산 세트) ▾</summary>
      <table className="mt-2 w-full text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="text-left font-normal">부위</th>
            <th className="text-right font-normal">계획</th>
            <th className="text-right font-normal">최적 범위</th>
          </tr>
        </thead>
        <tbody>
          {MUSCLES.map((m) => {
            const st = volumeStatus(m, vol[m]);
            return (
              <tr key={m} className="border-t border-slate-800/60">
                <td className="py-1">{MUSCLE_LABEL[m]}</td>
                <td className={`text-right tabular-nums ${st === 'optimal' ? 'text-emerald-300' : st === 'below_mev' || st === 'over_mrv' ? 'text-rose-300' : 'text-amber-300'}`}>{vol[m]}</td>
                <td className="text-right text-slate-500 tabular-nums">
                  {VOLUME_LANDMARKS[m].mavLow}~{VOLUME_LANDMARKS[m].mavHigh}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-slate-500">
        메소사이클 1주차는 MEV~최적 하한에서 시작하고, 회복이 좋으면 매주 세트를 늘립니다.
        <CitationChip id="schoenfeld2017volume" />
        <CitationChip id="israetel_landmarks" />
      </p>
    </details>
  );
}

// ─────────────────────────────── 주간 일정 (운동 가능 요일)

function ScheduleCard({ program }: { program: Program }) {
  const sets = useAllSets();
  const sessions = useSessions();
  const checkins = useCheckins();
  const [weekdays, setWeekdays] = useState<number[]>(program.weekdays ?? []);
  const plan = weekdayPlan(program);
  const changed = JSON.stringify(sortWeekdays(weekdays)) !== JSON.stringify(program.weekdays ?? []);
  const warnings = weekdays.length >= 2 ? scheduleWarnings(program.splitId, weekdays) : [];

  async function apply() {
    // 요일이 바뀌면 분할·종목·세트를 내 기록 기준으로 다시 짠다
    const rec = recommendFromRecords({ sets, sessions, checkins, now: Date.now(), overrides: { weekdays } });
    await saveActiveProgram({ ...rec.program, createdAt: Date.now(), mesoStart: Date.now() });
  }

  return (
    <Card title="주간 일정">
      {plan.length > 0 ? (
        <ul className="mb-3 space-y-1 text-sm">
          {plan.map(({ weekday, day }) => (
            <li key={weekday} className="rounded-lg bg-slate-950/50 px-3 py-2">
              {WEEKDAY_LABEL[weekday]} · {day.name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-sm text-slate-400">요일이 정해지지 않아 순서대로 진행합니다. 운동 가능한 요일을 고르면 그에 맞게 프로그램을 다시 짭니다.</p>
      )}
      <WeekdayPicker value={weekdays} onChange={setWeekdays} />
      <WhyCard reasons={warnings} open />
      <Button className="mt-3 w-full" onClick={apply} disabled={!changed || weekdays.length < 2}>
        요일 변경 적용
      </Button>
      <p className="mt-1 text-xs text-slate-500">적용하면 요일 수에 맞는 분할로 다시 만들고 메소사이클을 1주차부터 시작합니다.</p>
    </Card>
  );
}

// ─────────────────────────────── 활성 루틴 편집

function ProgramEditor({ program }: { program: Program }) {
  const now = useNow(60_000);
  const meso = mesoPosition(program, now);
  const [draft, setDraft] = useState<Program | null>(null);
  const shown = draft ?? program;

  async function saveDraft() {
    if (!draft || !program.id) return;
    await db.programs.update(program.id, { days: draft.days });
    setDraft(null);
  }

  async function restartMeso() {
    if (!program.id || !window.confirm('메소사이클을 1주차부터 다시 시작할까요?')) return;
    await db.programs.update(program.id, { mesoStart: Date.now() });
  }

  return (
    <>
      <Card title={program.name}>
        <div className="flex flex-wrap gap-2">
          <Badge tone={meso.isDeload ? 'sky' : 'emerald'}>{meso.isDeload ? '디로딩 주' : `${meso.week}/${meso.totalWeeks}주차`}</Badge>
          <Badge>사이클 {meso.cycle}</Badge>
          {program.priorities.length > 0 && <Badge tone="amber">우선: {program.priorities.map((m) => MUSCLE_LABEL[m]).join(', ')}</Badge>}
        </div>
        <Button variant="subtle" className="mt-3 w-full" onClick={restartMeso}>
          메소사이클 처음부터
        </Button>
      </Card>
      <ScheduleCard program={program} />
      <Card title="구성 편집">
        <DayList program={shown} editable onChange={setDraft} />
        <VolumeTable program={shown} daysPerWeek={shown.days.length} />
        {draft && (
          <div className="mt-3 flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setDraft(null)}>
              되돌리기
            </Button>
            <Button className="flex-1" onClick={saveDraft}>
              변경 저장
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
