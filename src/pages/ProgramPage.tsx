import { useState } from 'react';
import { Badge, Button, Card, CitationChip, WhyCard, fmtDuration } from '../components/ui';
import { db, manualProgram, programError, saveActiveProgram, updateActiveProgram } from '../data/db';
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
      <ManualCreator key={program?.id ?? 'empty'} hasProgram={!!program} />
      {program && <ProgramEditor key={program.id} program={program} />}
      <RoutineCoach />
    </div>
  );
}

function ManualCreator({ hasProgram }: { hasProgram: boolean }) {
  const [draft, setDraft] = useState<Program | null>(() => hasProgram ? null : manualProgram());
  if (!draft) return <Button className="w-full" onClick={() => setDraft(manualProgram())}>새 루틴 직접 만들기</Button>;
  const error = programError(draft);
  async function create() {
    if (!draft || error) return;
    const now = Date.now();
    await saveActiveProgram({ ...draft, name: draft.name.trim(), createdAt: now, mesoStart: now });
  }
  return (
    <Card title="루틴 직접 만들기">
      <p className="mb-2 text-sm text-slate-400">API 키 없이 만들 수 있어요. 요일을 비우면 순서대로 진행합니다.</p>
      <WeekdayPicker value={draft.weekdays ?? []} onChange={value => setDraft(prev => prev && ({
        ...prev, weekdays: typeof value === 'function' ? value(prev.weekdays ?? []) : value,
      }))} />
      <DayList program={draft} editable onChange={setDraft} />
      {error && <p className="mt-2 text-sm text-amber-300">{error}</p>}
      <div className="mt-3 flex gap-2">
        {hasProgram && <Button variant="ghost" onClick={() => setDraft(null)}>취소</Button>}
        <Button className="flex-1" disabled={!!error} onClick={create}>새 루틴 저장 및 시작</Button>
      </div>
    </Card>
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
      <label className="block pt-3 text-sm">루틴 이름
        <input className="mt-1 block w-full rounded-lg bg-slate-800 p-2" value={program.name}
          onChange={e => update(p => { p.name = e.target.value; })} />
      </label>
      <p className="text-xs text-slate-400">선택한 요일에 첫 운동일부터 순서대로 배정하고, 운동일이 부족하면 처음부터 반복합니다.</p>
      {program.days.map((d, di) => (
        <div key={d.id} className="rounded-xl bg-slate-950/50 p-3">
          <p className="mb-2 flex justify-between font-semibold">
            <span>{d.name}</span>
            {!program.id && program.days.length > 1 && (
              <button type="button" onClick={() => update(p => { p.days.splice(di, 1); })}>운동일 삭제</button>
            )}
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
                    {(['repMin', 'repMax'] as const).map(field => (
                      <label key={field}>{field === 'repMin' ? '최소' : '최대'}
                        <input type="number" min={1} max={1000} aria-label={field === 'repMin' ? '최소 반복' : '최대 반복'}
                          className="mx-1 w-14 rounded bg-slate-800 p-1" value={pe[field] || ''}
                          onChange={e => update(p => { p.days[di]!.exercises[ei]![field] = Number(e.target.value); })} />회
                      </label>
                    ))}
                    {[-1, 1].map(delta => (
                      <button key={delta} type="button" className="h-8 w-8 rounded bg-slate-800 disabled:opacity-30"
                        aria-label={delta < 0 ? '위로' : '아래로'} disabled={!d.exercises[ei + delta]}
                        onClick={() => update(p => { p.days[di]!.exercises = moveIndex(d.exercises, ei, ei + delta); })}>
                        {delta < 0 ? '↑' : '↓'}
                      </button>
                    ))}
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
            <select aria-label="종목 추가"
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
      <Button variant="subtle" onClick={() => update(p => {
        let n = p.days.length + 1;
        while (p.days.some(day => day.name === `운동 ${n}`)) n++;
        p.days.push({ id: crypto.randomUUID(), name: `운동 ${n}`, exercises: [] });
      })}>+ 운동일 추가</Button>
    </div>
  );
}

function VolumeTable({ program }: { program: Program }) {
  const scheduled = weekdayPlan(program).map(entry => entry.day);
  const vol = programWeeklyVolume(scheduled.length ? scheduled : program.days);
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
    if (program.id) await updateActiveProgram(program.id, { weekdays });
  }

  async function regenerate() {
    if (!window.confirm('선택한 요일과 기록으로 루틴을 다시 만들까요? 종목과 세트가 바뀌고 미저장 편집은 사라지며 1주차부터 시작합니다.')) return;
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
        <p className="mb-3 text-sm text-slate-400">요일이 정해지지 않아 순서대로 진행합니다.</p>
      )}
      <WeekdayPicker value={weekdays} onChange={setWeekdays} />
      <WhyCard reasons={warnings} open />
      <Button className="mt-3 w-full" onClick={apply} disabled={!changed}>
        요일 변경 적용
      </Button>
      <p className="mt-1 text-xs text-slate-500">요일만 변경하고 종목과 주차는 유지합니다.</p>
      <Button variant="ghost" disabled={weekdays.length < 2} onClick={regenerate}>기록으로 루틴 다시 만들기 (주 2일 이상)</Button>
    </Card>
  );
}

// ─────────────────────────────── 활성 루틴 편집

function ProgramEditor({ program }: { program: Program }) {
  const now = useNow(60_000);
  const meso = mesoPosition(program, now);
  const [draft, setDraft] = useState<Program | null>(null);
  const shown = draft ?? program;

  const error = programError(shown);

  async function saveDraft() {
    if (!draft || !program.id) return;
    if (!error && await updateActiveProgram(program.id, draft)) setDraft(null);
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
        <VolumeTable program={{ ...shown, weekdays: program.weekdays }} />
        {draft && error && <p role="alert">{error}</p>}
        {draft && (
          <div className="mt-3 flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setDraft(null)}>
              되돌리기
            </Button>
            <Button className="flex-1" disabled={!!error} onClick={saveDraft}>
              변경 저장
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
