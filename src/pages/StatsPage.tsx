import { useMemo, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { RecordExport } from '../components/RecordExport';
import { AiCoachCard } from '../components/AiCoach';
import { RecentFeedbackCard } from '../components/SessionFeedback';
import { Badge, Button, Card, CitationChip, Empty, Stepper, WhyCard, fmtDate } from '../components/ui';
import { BackupError, addSetToSession, deleteSession, exportAll, importAll } from '../data/db';
import { useAllSets, useAnalysisNow, useSessions } from '../data/hooks';
import { getExercise } from '../domain/exercises';
import { VOLUME_LANDMARKS } from '../domain/research';
import { MUSCLES, MUSCLE_LABEL, type SetLog, type WorkoutSession } from '../domain/types';
import { PLATEAU_TIPS, detectPlateau } from '../engine/analysis';
import { ManualRecordError } from '../engine/records';
import { buildReport, type Report } from '../engine/report';
import { exerciseProgress, weeklySummary } from '../engine/stats';
import { exerciseHistory, sessionBestE1RM } from '../engine/progression';
import { VOLUME_STATUS_LABEL, WEEK_MS, muscleFrequency, volumeStatus, weeklyVolume } from '../engine/volume';
import { RirChoice, SetEditor, UndoBar, summarizeSets, usePendingDelete } from './LogPage';

const STATUS_TONE = {
  below_mev: 'rose',
  low: 'amber',
  optimal: 'emerald',
  high: 'amber',
  over_mrv: 'rose',
} as const;

export function StatsPage() {
  const deletion = usePendingDelete(useAllSets());
  const sets = deletion.sets;
  const now = useAnalysisNow(sets);
  const sessions = useSessions();

  const weekly = useMemo(() => weeklyVolume(sets, now), [sets, now]);
  const report = useMemo(() => buildReport({ sets, now }), [sets, now]);
  const freq = useMemo(() => muscleFrequency(sets, now - WEEK_MS, now + 1), [sets, now]);

  const exerciseIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sets) if (!s.warmup) counts.set(s.exerciseId, (counts.get(s.exerciseId) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }, [sets]);
  const [selected, setSelected] = useState<string>('');
  const exId = selected || exerciseIds[0] || '';

  const series = useMemo(
    () =>
      exerciseHistory(sets, exId).map((h) => ({
        date: new Date(h.date).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }),
        e1rm: Math.round(sessionBestE1RM(h) * 10) / 10,
        top: Math.max(...h.sets.map((s) => s.weight)),
      })),
    [sets, exId],
  );

  const plateaus = useMemo(
    () =>
      exerciseIds
        .map((id) => ({ id, r: detectPlateau(exerciseHistory(sets, id)) }))
        .filter((x) => x.r.plateau),
    [sets, exerciseIds],
  );

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">분석</h1>

      <RecentFeedbackCard />
      <AiCoachCard />

      <ReportCard report={report} />
      <WeeklyCard sets={sets} now={now} />
      <ProgressCard sets={sets} now={now} />

      <Card title="최근 7일 부위별 볼륨">
        <p className="mb-3 flex flex-wrap items-center gap-1 text-xs text-slate-400">
          하드 세트 기준 · 간접 자극 0.5세트 · 초록 띠 = 최적 범위
          <CitationChip id="schoenfeld2017volume" />
          <CitationChip id="pelland2024" />
        </p>
        <ul className="space-y-2.5">
          {MUSCLES.map((m) => {
            const l = VOLUME_LANDMARKS[m];
            const max = l.mrv + 4;
            const v = weekly[m];
            const st = volumeStatus(m, v);
            const pct = (x: number) => `${Math.min(100, (x / max) * 100)}%`;
            return (
              <li key={m}>
                <div className="mb-1 flex items-center justify-between text-sm">
                  <span>
                    {MUSCLE_LABEL[m]} <span className="text-xs text-slate-500">주 {freq[m]}회</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="tabular-nums">{v}세트</span>
                    <Badge tone={STATUS_TONE[st]}>{VOLUME_STATUS_LABEL[st]}</Badge>
                  </span>
                </div>
                <div className="relative h-2.5 overflow-hidden rounded-full bg-slate-800" aria-label={`${MUSCLE_LABEL[m]} ${v}세트, 최적 ${l.mavLow}~${l.mavHigh}`}>
                  <div className="absolute inset-y-0 bg-emerald-900/70" style={{ left: pct(l.mavLow), width: `calc(${pct(l.mavHigh)} - ${pct(l.mavLow)})` }} />
                  <div className="absolute inset-y-0 w-px bg-rose-500/70" style={{ left: pct(l.mrv) }} />
                  <div className="absolute inset-y-0 left-0 rounded-full bg-sky-400" style={{ width: pct(v) }} />
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs text-slate-500">빨간 선 = 회복 한계 추정치(MRV). 부위별 주 2회 이상 빈도가 권장됩니다.</p>
      </Card>

      <Card
        title="추정 1RM 추이"
        right={
          exerciseIds.length > 0 && (
            <select value={exId} onChange={(e) => setSelected(e.target.value)} className="max-w-44 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-sm">
              {exerciseIds.map((id) => (
                <option key={id} value={id}>
                  {getExercise(id)?.name ?? id}
                </option>
              ))}
            </select>
          )
        }
      >
        {series.length < 2 ? (
          <Empty>같은 종목을 2회 이상 기록하면 추세가 표시됩니다.</Empty>
        ) : (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="#232327" />
                <XAxis dataKey="date" stroke="#8a8a93" fontSize={11} />
                <YAxis stroke="#8a8a93" fontSize={11} domain={['dataMin - 5', 'dataMax + 5']} />
                <Tooltip contentStyle={{ background: "#131316", border: "1px solid #2e2e33", borderRadius: 8 }} />
                <Line type="monotone" dataKey="e1rm" name="추정 1RM" stroke="#c6ff3d" strokeWidth={2} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="top" name="최고 무게" stroke="#7dd3fc" strokeWidth={1.5} strokeDasharray="4 3" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-slate-500">
          추정 1RM = 무게 × (1 + (반복 + RIR) / 30) <CitationChip id="epley1985" />
        </p>
      </Card>

      {plateaus.length > 0 && (
        <Card title="정체 구간 감지" className="border-amber-800">
          <ul className="space-y-1 text-sm">
            {plateaus.map(({ id, r }) => (
              <li key={id}>
                <b>{getExercise(id)?.name ?? id}</b> — 최근 {r.sessionsSincePR}세션 동안 기록 갱신 없음 (최고 추정 1RM {r.bestE1RM.toFixed(1)}kg)
              </li>
            ))}
          </ul>
          <WhyCard reasons={PLATEAU_TIPS} open />
        </Card>
      )}

      <HistoryCard sessions={sessions} deletion={deletion} />

      <RecordExport />
      <BackupCard settle={deletion.flush} />
      <UndoBar set={deletion.pending} onUndo={deletion.undo} />
    </div>
  );
}

// ─────────────────────────────── 운동 이력 (세트 단위 확인·정정)

const HISTORY_PAGE = 30;

type Deletion = ReturnType<typeof usePendingDelete>;

/** 올해가 아니면 연도까지 */
function historyDate(ts: number): string {
  const y = new Date(ts).getFullYear();
  return y === new Date().getFullYear() ? fmtDate(ts) : `${y}년 ${fmtDate(ts)}`;
}

function HistoryCard({ sessions, deletion }: { sessions: WorkoutSession[]; deletion: Deletion }) {
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const [openId, setOpenId] = useState<number | null>(null);
  const done = useMemo(() => sessions.filter((s) => s.endedAt), [sessions]);
  const bySession = useMemo(() => {
    const m = new Map<number, SetLog[]>();
    for (const x of deletion.sets) {
      const list = m.get(x.sessionId);
      if (list) list.push(x);
      else m.set(x.sessionId, [x]);
    }
    return m;
  }, [deletion.sets]);

  return (
    <Card title="운동 이력">
      {done.length === 0 ? (
        <Empty>완료된 운동이 없습니다.</Empty>
      ) : (
        <ul className="divide-y divide-slate-800">
          {done.slice(0, limit).map((s) => {
            const mine = bySession.get(s.id!) ?? [];
            const sum = summarizeSets(mine);
            const mins = Math.round(((s.endedAt ?? s.startedAt) - s.startedAt) / 60_000);
            const on = openId === s.id;
            return (
              <li key={s.id} className="py-1">
                <button type="button" aria-expanded={on} onClick={() => setOpenId(on ? null : s.id!)} className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm">
                  <span>
                    {historyDate(s.startedAt)} <span className="text-slate-500">· {s.manual ? '직접 입력' : `${mins}분`} · {sum.sets}세트</span>
                  </span>
                  <span className="shrink-0 text-xs text-slate-400 tabular-nums">
                    {sum.tonnage.toLocaleString()}kg {on ? '▴' : '▾'}
                  </span>
                </button>
                {on && <SessionDetail session={s} sets={mine} canAdd deletion={deletion} />}
              </li>
            );
          })}
        </ul>
      )}
      {done.length > limit && (
        <Button variant="subtle" className="mt-2 w-full" onClick={() => setLimit((n) => n + HISTORY_PAGE)}>
          이전 기록 더 보기 ({done.length - limit}건 남음)
        </Button>
      )}
    </Card>
  );
}

function SessionDetail({ session, sets, canAdd, deletion }: { session: WorkoutSession; sets: SetLog[]; canAdd: boolean; deletion: Deletion }) {
  const [editing, setEditing] = useState<number | null>(null);
  const [adding, setAdding] = useState<string | null>(null);

  async function removeSession(message: string) {
    if (!session.id || !window.confirm(message)) return;
    await deletion.flush();
    await deleteSession(session.id);
  }

  return (
    <div className="space-y-3 pb-2">
      {[...new Set(sets.map((x) => x.exerciseId))].map((exId) => {
        const list = sets.filter((x) => x.exerciseId === exId);
        const ex = getExercise(exId);
        const name = ex?.name ?? exId;
        const inc = ex?.increment || 1;
        let workNo = 0;
        return (
          <div key={exId} role="group" aria-label={name}>
            <p className="mb-1 text-sm font-semibold">{name}</p>
            <ol className="space-y-1">
              {list.map((d) => {
                const label = d.warmup ? 'W' : d.drop ? 'D' : String(++workNo);
                return editing === d.id ? (
                  <SetEditor key={d.id} set={d} inc={inc} onDone={() => setEditing(null)} />
                ) : (
                  <li key={d.id} className="flex items-center gap-1 rounded-lg bg-slate-950/60 px-3 text-sm tabular-nums">
                    <span className="w-6 text-slate-500">{label}</span>
                    <span className="flex-1">
                      {d.weight}kg × {d.reps} <span className="text-slate-400">{d.rirEstimated ? 'RIR 추정' : `RIR ${d.rir}`}</span>
                    </span>
                    <button type="button" aria-label={`${label}세트 수정`} className="min-h-11 px-2 text-xs text-slate-300" onClick={() => setEditing(d.id ?? null)}>
                      수정
                    </button>
                    <button
                      type="button"
                      aria-label={`${label}세트 삭제`}
                      className="min-h-11 px-2 text-slate-400 hover:text-rose-400"
                      onClick={() => (sets.length === 1 ? void removeSession('마지막 세트입니다. 이 운동 기록을 통째로 삭제할까요? (되돌릴 수 없음)') : deletion.remove(d))}
                    >
                      ✕
                    </button>
                  </li>
                );
              })}
            </ol>
            {canAdd &&
              (adding === exId ? (
                <AddManualSet sessionId={session.id!} exerciseId={exId} from={list.at(-1)!} inc={inc} settle={deletion.flush} onDone={() => setAdding(null)} />
              ) : (
                <Button variant="subtle" className="mt-1 w-full" onClick={() => setAdding(exId)}>
                  세트 추가
                </Button>
              ))}
          </div>
        );
      })}
      <Button variant="danger" className="px-3 py-1 text-xs" onClick={() => removeSession('이 운동 기록을 삭제할까요?')}>
        기록 삭제
      </Button>
    </div>
  );
}

/** 과거 세션에 세트 추가 (기록 정정) */
function AddManualSet({ sessionId, exerciseId, from, inc, settle, onDone }: { sessionId: number; exerciseId: string; from: SetLog; inc: number; settle: () => Promise<void>; onDone: () => void }) {
  const [weight, setWeight] = useState(from.weight);
  const [reps, setReps] = useState(from.reps);
  const [rir, setRir] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    try {
      await settle();
      await addSetToSession({ sessionId, exerciseId, weight, reps, rir: rir ?? 2, rirEstimated: rir === null });
      onDone();
    } catch (e) {
      setErr(e instanceof ManualRecordError ? e.message : '저장에 실패했습니다.');
      setBusy(false);
    }
  }

  return (
    <div className="mt-1 space-y-2 rounded-lg border border-emerald-800 bg-slate-950/80 p-2">
      <div className="grid grid-cols-2 gap-2">
        <Stepper label="추가 무게" suffix="kg" value={weight} onChange={setWeight} step={inc} />
        <Stepper label="추가 반복" suffix="회" value={reps} onChange={setReps} step={1} />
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
        <Button className="flex-1" onClick={save} disabled={busy}>
          추가 저장
        </Button>
      </div>
    </div>
  );
}

function ReportCard({ report }: { report: Report }) {
  return (
    <Card title="분석 리포트">
      {!report.hasData ? (
        <Empty>최근 4주 기록이 없습니다. 운동을 기록하거나 지난 기록을 입력하면 부위별로 논문 기준 분석을 보여드립니다.</Empty>
      ) : (
        <>
          <p className="mb-3 text-xs text-slate-400">최근 7일 기준 · 근비대 목적 · 문제 있는 부위부터</p>
          <ul className="space-y-2">
            {report.muscles.map((m) => (
              <li key={m.muscle} className="rounded-xl bg-slate-950/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{MUSCLE_LABEL[m.muscle]}</span>
                  <Badge tone={STATUS_TONE[m.status]}>{VOLUME_STATUS_LABEL[m.status]}</Badge>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  주 {m.weeklySets}세트 · 주 {m.frequency}회 · 권장 {m.mavLow}~{m.mavHigh}세트
                </p>
                <p className="mt-1 text-sm text-slate-300">{m.action.text}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {m.action.citations.map((c) => (
                    <CitationChip key={c} id={c} />
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {report.tips.length > 0 && (
            <div className="mt-3">
              <p className="text-sm font-semibold">훈련 방식 점검</p>
              <WhyCard reasons={report.tips} open />
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** settle: 미뤄 둔 세트 삭제를 먼저 확정 (복원한 기록이 뒤늦게 지워지지 않게) */
function BackupCard({ settle }: { settle: () => Promise<void> }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function download() {
    await settle();
    const data = await exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gym-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMsg({ ok: true, text: `세트 ${data.sets.length}개를 내보냈습니다.` });
  }

  async function upload(file: File) {
    if (!window.confirm('현재 기기의 모든 기록이 백업 파일 내용으로 교체됩니다. 계속할까요?')) return;
    try {
      const raw: unknown = JSON.parse(await file.text());
      await settle();
      await importAll(raw);
      setMsg({ ok: true, text: '백업을 불러왔습니다.' });
    } catch (err) {
      const text = err instanceof BackupError ? err.message : err instanceof SyntaxError ? 'JSON 파일이 아닙니다.' : '가져오기에 실패했습니다.';
      if (!(err instanceof BackupError)) console.error('백업 가져오기 실패', err);
      setMsg({ ok: false, text });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <Card title="백업 · 복원">
      <p className="mb-3 text-sm text-slate-400">기록은 이 기기 브라우저에만 저장됩니다. 주기적으로 백업 파일을 내려받아 두세요.</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" onClick={download}>
          백업 내보내기
        </Button>
        <Button variant="ghost" onClick={() => fileRef.current?.click()}>
          백업 불러오기
        </Button>
      </div>
      <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
    </Card>
  );
}

// ─────────────────────────────── 주간 요약 · 부위별 추이

const shortDate = (ts: number) => new Date(ts).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });

function WeeklyCard({ sets, now }: { sets: Parameters<typeof weeklySummary>[0]; now: number }) {
  const weeks = useMemo(() => weeklySummary(sets, now, 8), [sets, now]);
  if (weeks.every((w) => w.sets === 0)) return null;
  const maxT = Math.max(1, ...weeks.map((w) => w.tonnage));
  const shown = MUSCLES.filter((m) => weeks.some((w) => w.muscles[m] > 0));
  const tone = (m: (typeof MUSCLES)[number], v: number) => {
    const l = VOLUME_LANDMARKS[m];
    if (v === 0) return 'text-slate-600';
    if (v > l.mrv) return 'text-rose-300 font-semibold';
    if (v < l.mev) return 'text-amber-300';
    return 'text-emerald-300';
  };
  return (
    <Card title="최근 8주 주간 요약">
      <ul className="space-y-1 text-sm tabular-nums">
        {weeks.map((w) => (
          <li key={w.start} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2">
            <span className="text-xs text-slate-500">{shortDate(w.start + 86_400_000)}~</span>
            <span className="h-2 rounded bg-emerald-500/70" style={{ width: `${(w.tonnage / maxT) * 100}%`, minWidth: w.tonnage ? 4 : 0 }} />
            <span className="text-xs text-slate-400">
              {w.sessions}회 · {w.sets}세트 · {w.tonnage.toLocaleString()}kg
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 mb-1 text-sm font-semibold">부위별 주간 세트 추이</p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead className="text-slate-500">
            <tr>
              <th className="text-left font-normal">부위</th>
              {weeks.map((w, i) => (
                <th key={w.start} className="font-normal">
                  {i === weeks.length - 1 ? '이번' : `-${weeks.length - 1 - i}`}
                </th>
              ))}
              <th className="font-normal">권장</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m} className="border-t border-slate-800">
                <td className="py-1 pr-1 whitespace-nowrap">{MUSCLE_LABEL[m]}</td>
                {weeks.map((w) => (
                  <td key={w.start} className={`text-center ${tone(m, w.muscles[m])}`}>
                    {w.muscles[m] ? Math.round(w.muscles[m] * 2) / 2 : '·'}
                  </td>
                ))}
                <td className="text-center text-slate-500">
                  {VOLUME_LANDMARKS[m].mev}~{VOLUME_LANDMARKS[m].mrv}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-slate-500">노랑 = 최소 유효량 미만, 초록 = 권장 범위, 빨강 = 회복 한계 초과 (주 단위, 보조 근육 0.5세트)</p>
      <div className="mt-1 flex flex-wrap gap-1">
        <CitationChip id="schoenfeld2017volume" />
        <CitationChip id="israetel_landmarks" />
      </div>
    </Card>
  );
}

function ProgressCard({ sets, now }: { sets: Parameters<typeof exerciseProgress>[0]; now: number }) {
  const rows = useMemo(() => exerciseProgress(sets, now), [sets, now]);
  if (rows.length === 0) return null;
  return (
    <Card title="종목별 성장">
      <ul className="space-y-1.5 text-sm tabular-nums">
        {rows.map((r) => (
          <li key={r.exerciseId} className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/60 px-3 py-1.5">
            <span className="min-w-0">
              <span className="font-medium">{r.name}</span>
              <span className="block text-xs text-slate-400">
                {r.first.weight}×{r.first.reps} → {r.last.weight}×{r.last.reps} · {r.sessions}회 · 마지막 {shortDate(r.last.at)}
              </span>
            </span>
            <Badge tone={r.sessions < 2 ? 'slate' : r.changePct > 0 ? 'emerald' : r.changePct < 0 ? 'rose' : 'amber'}>
              {r.sessions < 2 ? '첫 기록' : `${r.changePct > 0 ? '+' : ''}${r.changePct}%`}
            </Badge>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-slate-500">세션별 최고 세트의 추정 1RM(Epley)으로 첫 기록과 최근 기록을 비교합니다.</p>
    </Card>
  );
}
