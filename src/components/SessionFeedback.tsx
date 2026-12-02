import { useMemo } from 'react';
import { useAllSets, useCheckins, usePrograms, useSessions } from '../data/hooks';
import { longDate, routineKey } from '../engine/recordExport';
import { reviewSession, type ReviewLine, type SessionReview } from '../engine/sessionReview';
import { Card, CitationChip } from './ui';

const ICON = { good: '✅', warn: '⚠️', info: '•' } as const;
const TONE = { good: 'text-emerald-200', warn: 'text-amber-300', info: 'text-slate-300' } as const;

function useReview(sessionId: number | undefined): SessionReview | null {
  const sessions = useSessions();
  const sets = useAllSets();
  const programs = usePrograms();
  const checkins = useCheckins();
  return useMemo(
    () => (sessionId === undefined ? null : reviewSession({ sessionId, sessions, sets, programs, checkins })),
    [sessionId, sessions, sets, programs, checkins],
  );
}

function Line({ line }: { line: ReviewLine }) {
  return (
    <li className={`text-sm leading-snug ${TONE[line.tone]}`}>
      <span className="mr-1">{ICON[line.tone]}</span>
      {line.text}
      {line.citations.length > 0 && (
        <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
          {line.citations.map((c) => (
            <CitationChip key={c} id={c} />
          ))}
        </span>
      )}
    </li>
  );
}

function ReviewBody({ review }: { review: SessionReview }) {
  return (
    <div className="space-y-2">
      {review.exercises.map((e) => (
        <div key={e.exerciseId} className="rounded-xl bg-slate-950/50 p-2.5">
          <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
            <span className="font-semibold">{e.name}</span>
            <span className="text-xs text-slate-400 tabular-nums">{e.summary}</span>
          </p>
          {e.lines.length > 0 && <ul className="mt-1 space-y-1">{e.lines.map((l, i) => <Line key={i} line={l} />)}</ul>}
          {e.next && <p className="mt-1.5 text-xs text-sky-300">다음 목표: {e.next}</p>}
        </div>
      ))}
      {review.overall.length > 0 && (
        <ul className="space-y-1 rounded-xl border border-slate-800 p-2.5">
          {review.overall.map((l, i) => (
            <Line key={i} line={l} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** 운동 종료 후 오늘 운동 피드백 — AI 없이 앱 규칙으로 바로 계산 */
export function SessionFeedback({ sessionId }: { sessionId: number }) {
  const review = useReview(sessionId);
  if (!review) return null;
  return (
    <div className="mt-3 rounded-xl border border-sky-900 bg-sky-950/20 p-3">
      <p className="text-sm font-semibold text-sky-300">오늘 운동 피드백</p>
      <p className="mb-2 text-xs text-slate-400">{review.headline}</p>
      <ReviewBody review={review} />
    </div>
  );
}

/** 분석 탭: 최근 운동별 피드백 모음 */
export function RecentFeedbackCard() {
  const sessions = useSessions();
  const sets = useAllSets();
  const programs = usePrograms();
  const checkins = useCheckins();
  const items = useMemo(() => {
    const done = sessions.filter((s) => s.id !== undefined && s.endedAt).sort((a, b) => b.startedAt - a.startedAt);
    const out: { id: number; label: string; review: SessionReview }[] = [];
    for (const s of done) {
      if (out.length >= 10) break;
      const review = reviewSession({ sessionId: s.id!, sessions, sets, programs, checkins });
      if (!review) continue;
      const k = routineKey(s);
      const day = programs.find((p) => p.id === s.programId)?.days.find((d) => d.id === s.dayId);
      out.push({ id: s.id!, label: `${longDate(s.startedAt)} ${k === 'free' ? '자유 운동' : k === 'manual' ? '직접 입력' : (day?.name ?? '루틴')}`, review });
    }
    return out;
  }, [sessions, sets, programs, checkins]);

  return (
    <Card title="운동별 피드백">
      {items.length === 0 ? (
        <p className="text-sm text-slate-400">운동을 끝내면 여기에 운동별 피드백이 쌓여요.</p>
      ) : (
        <div className="space-y-1.5">
          {items.map((it, i) => (
            <details key={it.id} open={i === 0} className="rounded-xl bg-slate-950/30 px-3 py-2">
              <summary className="cursor-pointer text-sm">
                {it.label} <span className="text-xs text-slate-400">· {it.review.headline}</span>
              </summary>
              <div className="mt-2">
                <ReviewBody review={it.review} />
              </div>
            </details>
          ))}
        </div>
      )}
    </Card>
  );
}
