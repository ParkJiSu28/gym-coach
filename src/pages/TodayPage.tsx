import { useMemo, useState } from 'react';
import type { Tab } from '../App';
import { CheckinForm } from '../components/CheckinForm';
import { Badge, Button, Card, Empty, WhyCard, fmtDate, recoveryTone } from '../components/ui';
import { db, startSession } from '../data/db';
import { SessionFeedback } from '../components/SessionFeedback';
import { useActiveProgram, useAllSets, useAnalysisNow, useCheckins, useOpenSession, useSessions } from '../data/hooks';
import { MUSCLE_LABEL, type Muscle } from '../domain/types';
import { buildContext, planDay } from '../engine/planner';
import { ACTION_LABEL } from '../engine/progression';
import { scheduledDayFor, upcomingSessions, WEEKDAY_LABEL } from '../engine/schedule';
import { dayDurationMin, nextProgramDay } from '../engine/splits';
import { RecommendPanel } from '../components/RecommendPanel';
import { WEEK_MS } from '../engine/volume';

export function TodayPage({ go }: { go: (t: Tab) => void }) {
  const sets = useAllSets();
  const now = useAnalysisNow(sets);
  const sessions = useSessions();
  const checkins = useCheckins();
  const program = useActiveProgram();
  const open = useOpenSession();
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);

  const ctx = useMemo(() => buildContext({ now, sets, checkins, program: program ?? undefined }), [now, sets, checkins, program]);
  const rotationDay = program ? nextProgramDay(program, sessions) : undefined;
  // 요일 일정이 있으면 오늘 요일의 세션(없으면 휴식일), 없으면 순환 순서
  const scheduled = program ? scheduledDayFor(program, now) : undefined;
  const restDay = scheduled === null;
  const nextUp = program && restDay ? upcomingSessions(program, now, 1)[0] : undefined;
  const autoDay = scheduled === undefined ? rotationDay : (scheduled ?? nextUp?.day);
  const picked = program?.days.find((d) => d.id === pickedId);
  const day = picked ?? autoDay;
  const plan = useMemo(() => (day ? planDay(ctx, day) : []), [ctx, day]);

  const startOfDay = new Date(now).setHours(0, 0, 0, 0);
  // 오늘 끝낸 운동 (직접 입력 기록 제외)
  const doneToday = sessions.filter((s) => !s.manual && s.endedAt && s.startedAt >= startOfDay).sort((a, b) => b.endedAt! - a.endedAt!)[0];
  const doneSets = doneToday ? sets.filter((s) => s.sessionId === doneToday.id && !s.warmup) : [];
  const checkedInToday = checkins.some((c) => c.date >= startOfDay);
  const fatigued = (Object.entries(ctx.recovery) as [Muscle, number][]).filter(([, v]) => v < 90).sort((a, b) => a[1] - b[1]);

  async function startDay() {
    if (!program?.id || !day) return;
    await startSession({ programId: program.id, dayId: day.id });
    go('log');
  }

  async function startFree() {
    await startSession();
    go('log');
  }

  async function startDeloadNow() {
    if (!program?.id) return;
    await db.programs.update(program.id, { mesoStart: now - program.mesoWeeks * WEEK_MS });
  }

  return (
    <div className="space-y-4">
      <header>
        <p className="text-[13px] font-medium text-slate-400">{fmtDate(now)}</p>
        <h1 className="text-xl font-black tracking-tight">오늘도 쇠질 가자</h1>
        {ctx.meso && (
          <div className="mt-2 flex flex-wrap gap-2">
            {ctx.meso.isDeload ? (
              <Badge tone="sky">디로딩 주 (사이클 {ctx.meso.cycle})</Badge>
            ) : (
              <Badge tone="emerald">
                메소사이클 {ctx.meso.week}/{ctx.meso.totalWeeks}주차 · 사이클 {ctx.meso.cycle}
              </Badge>
            )}
            {ctx.readiness !== null && <Badge tone={ctx.readiness >= 60 ? 'emerald' : ctx.readiness >= 40 ? 'amber' : 'rose'}>컨디션 {ctx.readiness}</Badge>}
          </div>
        )}
      </header>

      {open && (
        <Card className="border-emerald-700">
          <div className="flex items-center justify-between">
            <p className="text-sm">진행 중인 운동이 있습니다.</p>
            <Button onClick={() => go('log')}>이어하기</Button>
          </div>
        </Card>
      )}

      {ctx.advice.recommend && !ctx.advice.scheduled && (
        <Card title="⚠ 디로딩 권장" className="border-amber-700">
          <WhyCard reasons={ctx.advice.signals} open />
          {program && (
            <Button variant="ghost" className="mt-3 w-full" onClick={startDeloadNow}>
              이번 주를 디로딩 주로 전환
            </Button>
          )}
        </Card>
      )}


      {program === null && (
        <Card title="루틴이 없습니다">
          <Empty>주당 운동 가능 일수와 시간을 입력하면 근거 기반 루틴을 만들어 드립니다.</Empty>
          <Button className="mt-3 w-full" onClick={() => go('program')}>
            루틴 만들기
          </Button>
          {!open && (
            <Button variant="ghost" className="mt-2 w-full" onClick={startFree}>
              루틴 없이 자유 운동 시작
            </Button>
          )}
        </Card>
      )}

      {doneToday && !open && doneSets.length > 0 && (
        <Card title="오늘 운동 완료 ✓" className="border-emerald-700">
          <p className="text-sm text-slate-300 tabular-nums">
            {doneSets.length}세트 · 총 {Math.round(doneSets.reduce((a, s) => a + s.weight * s.reps, 0)).toLocaleString()}kg · {Math.max(1, Math.round((doneToday.endedAt! - doneToday.startedAt) / 60_000))}분
          </p>
          <p className="mt-1 text-xs text-slate-400">회복·분석 탭에 바로 반영됐습니다.</p>
          {doneToday.id !== undefined && <SessionFeedback sessionId={doneToday.id} />}
          <div className="mt-3 flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => go('recovery')}>
              회복 보기
            </Button>
            <Button variant="ghost" className="flex-1" onClick={() => go('stats')}>
              분석 보기
            </Button>
          </div>
        </Card>
      )}

      {program && program.days.length > 1 && (
        <div role="group" aria-label="오늘 할 루틴 고르기" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {program.days.map((d) => {
            const on = d.id === day?.id;
            return (
              <button
                key={d.id}
                type="button"
                aria-pressed={on}
                onClick={() => setPickedId(d.id)}
                className={`min-h-[44px] shrink-0 rounded-full border px-4 text-sm font-bold whitespace-nowrap ${on ? 'border-emerald-300 bg-emerald-950 text-emerald-300' : 'border-slate-700 bg-slate-900 text-slate-300'}`}
              >
                {d.name}
                {d.id === autoDay?.id && <span className="ml-1 text-[11px] font-medium text-slate-400">추천</span>}
              </button>
            );
          })}
        </div>
      )}

      {program && day && (
        <>
          <section className="relative overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 p-5">
            <div className="pointer-events-none absolute -top-10 -right-10 h-44 w-44 rounded-full border-[28px] border-emerald-300/10" aria-hidden />
            <p className="font-num text-[13px] font-medium tracking-[3px] text-emerald-300">
              {picked ? 'PICKED' : restDay ? `REST DAY · NEXT ${nextUp ? WEEKDAY_LABEL[new Date(nextUp.date).getDay()] : ''}` : scheduled ? 'TODAY' : 'NEXT'}
            </p>
            <h2 className="font-display mt-2 text-[44px] leading-none break-keep">{day.name}</h2>
            <dl className="mt-4 flex gap-5">
              {[
                ['종목', plan.length, false],
                ['세트', plan.reduce((a, p) => a + p.suggestion.sets, 0), false],
                ['예상', `${dayDurationMin(day)}분`, false],
                ['증량 예정', plan.filter((p) => p.suggestion.action === 'increase_load').length, true],
              ].map(([k, v, hi]) => (
                <div key={String(k)} className="flex flex-col-reverse">
                  <dt className="text-xs text-slate-400">{k}</dt>
                  <dd className={`font-num text-[26px] font-bold leading-tight ${hi ? 'text-emerald-300' : ''}`}>{v}</dd>
                </div>
              ))}
            </dl>
            {!open && (
              <button type="button" onClick={startDay} className="mt-4 flex h-[58px] w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-300 text-[19px] font-black text-slate-950 active:bg-emerald-600">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <path d="M7 4.5v15l13-7.5z" />
                </svg>
                {restDay ? '그래도 오늘 운동하기' : '운동 시작'}
              </button>
            )}
          </section>

          <section>
            <div className="mb-2 flex items-baseline justify-between">
              <h2 className="text-[17px] font-black">오늘 깰 목표</h2>
              <span className="text-xs text-slate-400">지난 기록 기준 자동 계산</span>
            </div>
            <ul className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
              {plan.map((p, i) => {
                const s = p.suggestion;
                const badge =
                  s.action === 'increase_load'
                    ? 'bg-emerald-300 text-slate-950'
                    : s.action === 'add_reps'
                      ? 'border-[1.5px] border-emerald-300 text-emerald-300'
                      : s.action === 'decrease_load' || s.action === 'deload'
                        ? 'border-[1.5px] border-amber-400 text-amber-300'
                        : 'bg-slate-800 text-slate-300';
                return (
                  <li key={p.exercise.id} className="border-t border-[#1e1e22] px-4 py-3 first:border-t-0">
                    <div className="flex items-center gap-3">
                      <span className="font-num w-3.5 text-[13px] text-slate-500">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-bold">{p.exercise.name}</p>
                        <p className="text-xs text-slate-400 tabular-nums">
                          {s.sets}세트 · RIR {s.rir} · 휴식 {Math.round((s.restSec / 60) * 10) / 10}분
                        </p>
                      </div>
                      <span className="font-num text-[22px] font-bold tracking-tight tabular-nums">
                        {s.weight === null ? `${s.repsTarget}회` : `${s.weight}×${s.repsTarget}`}
                      </span>
                      <span className={`min-w-[46px] rounded-lg px-2 py-1 text-center text-xs font-black ${badge}`}>{s.weight === null ? '측정' : ACTION_LABEL[s.action].replace('반복 수 ', '')}</span>
                    </div>
                    <WhyCard reasons={p.reasons} />
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}

      {!checkedInToday && (
        <Card title="컨디션 체크인" right={<Button variant="subtle" onClick={() => setCheckinOpen(!checkinOpen)}>{checkinOpen ? '닫기' : '체크인'}</Button>}>
          <p className="text-sm text-slate-400">수면·근육통·의욕·스트레스를 기록하면 오늘 세트 수를 컨디션에 맞게 조절합니다.</p>
          {checkinOpen && (
            <div className="mt-3">
              <CheckinForm onSaved={() => setCheckinOpen(false)} />
            </div>
          )}
        </Card>
      )}

      <Card title="회복 중인 부위" right={<Button variant="subtle" onClick={() => go('recovery')}>전체</Button>}>
        {fatigued.length === 0 ? (
          <p className="text-sm text-slate-400">모든 부위가 90% 이상 회복됐습니다.</p>
        ) : (
          <ul className="space-y-2">
            {fatigued.slice(0, 5).map(([m, v]) => (
              <li key={m} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0">{MUSCLE_LABEL[m]}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div className={`h-full ${recoveryTone(v)}`} style={{ width: `${v}%` }} />
                </div>
                <span className="w-10 text-right tabular-nums">{v}%</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <details className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-300">앱이 기록으로 루틴 자동 추천</summary>
        <div className="mt-3">
          <RecommendPanel initialWeekdays={program?.weekdays ?? []} />
        </div>
      </details>
    </div>
  );
}
