import { useMemo, useState } from 'react';
import { askText, coachErrorMessage, makeCreate } from '../ai/coach';
import { COACH_PERSONA, weeklyAnalysisInput, type CoachData } from '../ai/prompts';
import { db, saveAiNote } from '../data/db';
import { useAiNotes, useAllSets, useNotes, usePrograms, useSessions } from '../data/hooks';
import { longDate, routineKey } from '../engine/recordExport';
import { AiText, ClaudeConnect, useApiKey } from './ClaudeConnect';
import { Button, Card } from './ui';

/** Claude 에게 보낼 내 데이터 */
export function useCoachData(): Omit<CoachData, 'now'> {
  const sessions = useSessions();
  const sets = useAllSets();
  const programs = usePrograms();
  const notes = useNotes();
  return useMemo(() => ({ sessions, sets, programs, notes }), [sessions, sets, programs, notes]);
}

/** Claude 에 보낼 때는 화면 상태가 아니라 DB 에서 바로 읽는다 (로딩 중 빈 값으로 보내는 일 방지) */
export async function loadCoachData(): Promise<CoachData> {
  const [sessions, sets, programs, notes] = await Promise.all([db.sessions.toArray(), db.sets.toArray(), db.programs.toArray(), db.notes.toArray()]);
  return { sessions, sets, programs, notes, now: Date.now() };
}

/** 분석 탭: 주간 분석 + 운동별 코멘트 모음 */
export function AiCoachCard() {
  const key = useApiKey();
  const data = useCoachData();
  const notes = useAiNotes();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const weekly = notes.find((n) => n.kind === 'weekly');
  const sessionNotes = notes.filter((n) => n.kind === 'session').slice(0, 10);

  async function runWeekly() {
    if (!key) return;
    setBusy(true);
    setErr(null);
    try {
      const fresh = await loadCoachData();
      const text = await askText(makeCreate(key), COACH_PERSONA, weeklyAnalysisInput(fresh.now, fresh, await db.aiNotes.toArray()));
      await saveAiNote({ kind: 'weekly', text });
    } catch (e) {
      setErr(coachErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const labelOf = (sessionId?: number) => {
    const s = data.sessions.find((x) => x.id === sessionId);
    if (!s) return '삭제된 운동';
    const k = routineKey(s);
    const day = data.programs.find((p) => p.id === s.programId)?.days.find((d) => d.id === s.dayId);
    return `${longDate(s.startedAt)} ${k === 'free' ? '자유 운동' : k === 'manual' ? '직접 입력' : (day?.name ?? '루틴')}`;
  };

  return (
    <Card title="Claude 코치 분석" className="border-sky-800">
      {!key ? (
        <>
          <p className="mb-2 text-sm text-slate-400">Claude를 연결하면 주간 분석과 운동마다 받은 코멘트를 여기서 모아 볼 수 있어요.</p>
          <ClaudeConnect />
        </>
      ) : (
        <>
          <div className="rounded-xl bg-slate-950/50 p-3">
            <p className="mb-1 flex items-center justify-between text-sm font-semibold">
              <span>이번 주 분석</span>
              {weekly && <span className="text-xs font-normal text-slate-500">{longDate(weekly.createdAt)}</span>}
            </p>
            {weekly ? <AiText text={weekly.text} /> : !busy && <p className="text-sm text-slate-400">최근 7일 기록·부위별 볼륨·운동별 코멘트를 보고 이번 주를 정리해 드려요.</p>}
            {busy && <p className="text-sm text-slate-400">이번 주를 분석하고 있어요… (10~40초)</p>}
            {err && (
              <p role="alert" className="text-sm text-rose-300">
                {err}
              </p>
            )}
            <Button className="mt-2 w-full" onClick={runWeekly} disabled={busy}>
              {weekly ? '이번 주 다시 분석받기' : '이번 주 분석받기'}
            </Button>
          </div>

          {sessionNotes.length > 0 && (
            <div className="mt-4 space-y-1.5">
              <p className="mb-1 text-sm font-semibold">이전 Claude 운동 코멘트</p>
              {sessionNotes.map((n) => (
                <details key={n.id} className="rounded-xl bg-slate-950/50 px-3 py-2">
                  <summary className="cursor-pointer text-sm">{labelOf(n.sessionId)}</summary>
                  <AiText text={n.text} className="mt-2" />
                </details>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
