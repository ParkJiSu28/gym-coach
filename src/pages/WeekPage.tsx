import { useMemo } from 'react';
import { AiText } from '../components/ClaudeConnect';
import { Card, Empty } from '../components/ui';
import { useAiNotes, useAllSets, useAnalysisNow, usePrograms, useSessions } from '../data/hooks';
import { VOLUME_LANDMARKS } from '../domain/research';
import { MUSCLES, MUSCLE_LABEL } from '../domain/types';
import { longDate } from '../engine/recordExport';
import { volumeStatus } from '../engine/volume';
import { weekSummary } from '../engine/weekSummary';

const TONE = { below_mev: 'bg-rose-400', low: 'bg-amber-400', optimal: 'bg-emerald-400', high: 'bg-amber-400', over_mrv: 'bg-rose-400' } as const;

/** 최근 7일 수행 루틴·운동 요약 */
export function WeekPage() {
  const sets = useAllSets();
  const sessions = useSessions();
  const programs = usePrograms();
  const ai = useAiNotes();
  const now = useAnalysisNow(sets);
  const w = useMemo(() => weekSummary(now, { programs, sessions, sets }), [now, programs, sessions, sets]);
  const shown = MUSCLES.filter((m) => w.muscles[m] > 0);

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold">이번 주</h1>
        <p className="text-sm text-slate-400">최근 7일 ({longDate(now - 6 * 86_400_000)} ~ 오늘)</p>
      </header>

      <div className="grid grid-cols-4 gap-2 text-center">
        {[
          ['운동', `${w.totals.sessions}회`],
          ['세트', `${w.totals.sets}`],
          ['시간', `${w.totals.minutes}분`],
          ['볼륨', `${(w.totals.tonnage / 1000).toFixed(1)}t`],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-slate-800 bg-slate-900/70 py-2">
            <p className="text-lg font-bold tabular-nums">{v}</p>
            <p className="text-xs text-slate-400">{k}</p>
          </div>
        ))}
      </div>

      <Card title="수행한 루틴">
        {w.sessions.length === 0 ? (
          <Empty>최근 7일 운동 기록이 없어요.</Empty>
        ) : (
          <ul className="space-y-2">
            {w.sessions.map((s) => {
              const note = ai.find((n) => n.kind === 'session' && n.sessionId === s.id);
              return (
                <li key={s.id} className="rounded-xl bg-slate-950/50 p-3">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-semibold">
                      {longDate(s.startedAt)} · {s.label}
                    </span>
                    <span className="text-xs text-slate-400 tabular-nums">
                      {s.minutes !== null ? `${s.minutes}분 · ` : ''}
                      {s.sets}세트 · {Math.round(s.tonnage).toLocaleString()}kg
                    </span>
                  </p>
                  <ul className="mt-1 space-y-0.5 text-sm text-slate-300">
                    {s.exercises.map((e) => (
                      <li key={e.id} className="flex justify-between gap-2 tabular-nums">
                        <span className="truncate">{e.name}</span>
                        <span className="shrink-0 text-slate-400">
                          {e.sets}세트 · 최고 {e.top}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {note && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-sky-300">Claude 코멘트 보기</summary>
                      <AiText text={note.text} className="mt-1" />
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="부위별 세트 (7일)">
        {shown.length === 0 ? (
          <Empty>아직 집계할 세트가 없어요.</Empty>
        ) : (
          <ul className="space-y-1.5">
            {shown.map((m) => {
              const v = Math.round(w.muscles[m] * 10) / 10;
              const l = VOLUME_LANDMARKS[m];
              return (
                <li key={m} className="text-sm">
                  <div className="flex justify-between tabular-nums">
                    <span>{MUSCLE_LABEL[m]}</span>
                    <span className="text-slate-400">
                      {v}세트 <span className="text-xs text-slate-500">(권장 {l.mev}~{l.mrv})</span>
                    </span>
                  </div>
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                    <div className={`h-full ${TONE[volumeStatus(m, v)]}`} style={{ width: `${Math.min(100, (v / l.mrv) * 100)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500">직접 쓰는 근육 1세트, 보조 근육 0.5세트로 셉니다. 초록 = 적정, 노랑 = 조금 적거나 많음, 빨강 = 부족/과다.</p>
      </Card>
    </div>
  );
}
