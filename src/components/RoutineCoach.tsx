import type { BetaContentBlockParam, BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { useEffect, useMemo, useRef, useState } from 'react';
import { coachErrorMessage, makeCreate, routineTurn } from '../ai/coach';
import { routineSystemPrompt, toolInputToPlan, type SaveRoutineInput } from '../ai/prompts';
import { createCustomExercise, saveActiveProgram } from '../data/db';
import { allExercises, getExercise } from '../domain/exercises';
import { MUSCLES, MUSCLE_LABEL, type Muscle } from '../domain/types';
import { planToProgram, type RoutinePlan } from '../engine/claudeBridge';
import { loadCoachData } from './AiCoach';
import { AiText, ClaudeConnect, useApiKey } from './ClaudeConnect';
import { Badge, Button, Card } from './ui';

const STORE = 'gym.routineChat';

interface ChatState {
  history: BetaMessageParam[];
  /** Claude 가 제안해 아직 답하지 않은 save_routine 호출 */
  pending: {
    toolUseId: string;
    summary: string;
    plan: RoutinePlan;
    result: string;
  } | null;
}

const EMPTY: ChatState = { history: [], pending: null };

function load(): ChatState {
  try {
    const raw = localStorage.getItem(STORE);
    return raw ? (JSON.parse(raw) as ChatState) : EMPTY;
  } catch {
    return EMPTY;
  }
}

function persist(s: ChatState) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    /* 저장 못 해도 대화는 계속 */
  }
}

const QUICK = ['내 기록을 보고 나에게 맞는 루틴을 짜 줘', '지금 루틴을 점검해 줘', '주 4일, 한 번 1시간으로 루틴을 바꿔 줘'];

/** 텍스트만 뽑기 (도구 결과·thinking 제외) */
function textsOf(m: BetaMessageParam): string {
  if (typeof m.content === 'string') return m.content;
  return (m.content ?? [])
    .flatMap((b) => (b.type === 'text' ? [b.text] : []))
    .join('\n')
    .trim();
}

/** 루틴 탭: Claude 와 대화하며 루틴 상담 → 제안을 바로 등록 */
export function RoutineCoach() {
  const key = useApiKey();
  const [state, setStateRaw] = useState<ChatState>(load);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const setState = (s: ChatState) => {
    setStateRaw(s);
    persist(s);
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [state.history.length, busy]);

  async function send(text: string) {
    const t = text.trim();
    if (!key || !t || busy) return;
    setBusy(true);
    setErr(null);
    setSaved(null);
    // 이전 제안(save_routine)에 대한 결과를 먼저 붙여야 대화가 이어짐
    const content: BetaContentBlockParam[] = [];
    if (state.pending)
      content.push({
        type: 'tool_result',
        tool_use_id: state.pending.toolUseId,
        content: state.pending.result,
      });
    content.push({ type: 'text', text: t });
    const history: BetaMessageParam[] = [...state.history, { role: 'user', content }];
    setState({ history, pending: null });
    setInput('');
    try {
      const system = routineSystemPrompt(await loadCoachData());
      const res = await routineTurn(makeCreate(key), system, history);
      const next: BetaMessageParam[] = [...history, { role: 'assistant', content: res.content as BetaContentBlockParam[] }];
      const call = res.content.find((b) => b.type === 'tool_use' && b.name === 'save_routine');
      let pending: ChatState['pending'] = null;
      if (call && call.type === 'tool_use') {
        const inp = call.input as SaveRoutineInput;
        pending = {
          toolUseId: call.id,
          summary: inp.summary,
          plan: toolInputToPlan(inp),
          result: '사용자가 아직 루틴을 등록하지 않았어요.',
        };
      }
      setState({ history: next, pending });
    } catch (e) {
      // 실패한 질문은 대화에서 빼고 입력칸에 되돌림
      setState(state);
      setInput(t);
      setErr(coachErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    if (state.history.length && !window.confirm('대화를 지우고 새로 시작할까요? (등록한 루틴은 그대로)')) return;
    setState(EMPTY);
    setErr(null);
    setSaved(null);
  }

  async function register(plan: RoutinePlan) {
    if (!state.pending) return;
    await saveActiveProgram(planToProgram(plan, Date.now()));
    setState({
      ...state,
      pending: {
        ...state.pending,
        result: '사용자가 이 루틴을 앱에 등록했어요.',
      },
    });
    setSaved(`"${state.pending.summary}" 루틴을 등록했어요. 오늘 탭에서 바로 시작할 수 있어요.`);
  }

  if (!key) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-slate-400">Claude와 대화하며 루틴을 상담하고, 마음에 들면 바로 등록할 수 있어요.</p>
        <ClaudeConnect />
      </div>
    );
  }

  const visible = state.history.map((m) => ({ role: m.role, text: textsOf(m) })).filter((m) => m.text);

  return (
    <>
      <ClaudeConnect />
      <Card
        title="Claude 루틴 코치"
        className="border-sky-800"
        right={
          state.history.length > 0 && (
            <Button variant="subtle" onClick={reset}>
              새 대화
            </Button>
          )
        }
      >
        <div className="max-h-[60vh] space-y-2 overflow-y-auto">
          {visible.length === 0 && <p className="text-sm text-slate-400">내 기록·메모·지금 루틴을 Claude가 함께 봐요. 원하는 걸 편하게 말해 보세요.</p>}
          {visible.map((m, i) =>
            m.role === 'user' ? (
              <p key={i} className="ml-8 rounded-2xl rounded-br-sm bg-emerald-900/60 px-3 py-2 text-sm whitespace-pre-wrap">
                {m.text}
              </p>
            ) : (
              <div key={i} className="mr-4 rounded-2xl rounded-bl-sm bg-slate-800/70 px-3 py-2">
                <AiText text={m.text} />
              </div>
            ),
          )}
          {busy && <p className="text-sm text-slate-400">Claude가 생각하고 있어요… (10~40초)</p>}
          {state.pending && <RoutineProposal key={state.pending.toolUseId} summary={state.pending.summary} plan={state.pending.plan} registered={state.pending.result.includes('등록했어요')} onRegister={register} />}
          {saved && (
            <p role="status" className="text-sm text-emerald-300">
              ✓ {saved}
            </p>
          )}
          <div ref={endRef} />
        </div>

        {err && (
          <p role="alert" className="mt-2 text-sm text-rose-300">
            {err}
          </p>
        )}

        {state.history.length === 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {QUICK.map((q) => (
              <button key={q} type="button" onClick={() => send(q)} disabled={busy} className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1.5 text-left text-sm text-slate-200">
                {q}
              </button>
            ))}
          </div>
        )}

        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <textarea
            aria-label="Claude에게 보낼 말"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={2}
            placeholder="예: 어깨가 약해서 어깨 위주로 넣어줘"
            className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base outline-none focus:border-emerald-500"
          />
          <Button type="submit" disabled={busy || !input.trim()}>
            보내기
          </Button>
        </form>
      </Card>
    </>
  );
}

/** Claude 가 제안한 루틴 미리보기 → 인식 못한 종목은 고르거나 새로 만들고 등록 */
function RoutineProposal({ summary, plan: initial, registered, onRegister }: { summary: string; plan: RoutinePlan; registered: boolean; onRegister: (p: RoutinePlan) => Promise<void> }) {
  const [plan, setPlan] = useState(initial);
  const [busy, setBusy] = useState(false);
  const exercises = useMemo(() => [...allExercises()].sort((a, b) => a.name.localeCompare(b.name, 'ko')), []);
  const unmatched = plan.days.flatMap((d) => d.items.filter((i) => !i.exerciseId)).length;

  const setItem = (di: number, ii: number, id: string | null) =>
    setPlan((p) => ({
      ...p,
      days: p.days.map((d, i) =>
        i !== di
          ? d
          : {
              ...d,
              items: d.items.map((it, j) => (j === ii ? { ...it, exerciseId: id } : it)),
            },
      ),
    }));

  async function register() {
    setBusy(true);
    try {
      await onRegister({
        ...plan,
        days: plan.days.map((d) => ({ ...d, items: d.items.filter((i) => i.exerciseId) })).filter((d) => d.items.length),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-emerald-700 bg-emerald-950/30 p-3">
      <p className="text-sm font-semibold text-emerald-300">제안 루틴: {summary}</p>
      {unmatched > 0 && !registered && (
        <div className="mt-1">
          <Badge tone="amber">앱에 없는 종목 {unmatched}개 — 비슷한 종목을 고르거나 새로 만드세요 (그대로 두면 빠짐)</Badge>
        </div>
      )}
      <div className="mt-2 space-y-2">
        {plan.days.map((d, di) => (
          <div key={d.name + di} className="rounded-lg bg-slate-950/50 p-2">
            <p className="mb-1 text-sm font-semibold">{d.name}</p>
            <ul className="space-y-1 text-sm">
              {d.items.map((it, ii) => (
                <li key={ii} className="flex flex-wrap items-center justify-between gap-1">
                  {it.exerciseId ? <span>{getExercise(it.exerciseId)?.name}</span> : <UnmatchedPicker rawName={it.rawName} exercises={exercises} onPick={(id) => setItem(di, ii, id)} />}
                  <span className="text-xs text-slate-400 tabular-nums">
                    {it.sets}세트 · {it.repMin === it.repMax ? it.repMin : `${it.repMin}-${it.repMax}`}회{it.weight !== undefined ? ` · ${it.weight}kg` : ''} · 휴식 {it.restSec}초
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {registered ? (
        <p className="mt-2 text-sm text-emerald-300">✓ 등록됨</p>
      ) : (
        <Button className="mt-2 w-full" onClick={register} disabled={busy}>
          이 루틴 등록
        </Button>
      )}
    </div>
  );
}

function UnmatchedPicker({ rawName, exercises, onPick }: { rawName: string; exercises: ReturnType<typeof allExercises>; onPick: (id: string) => void }) {
  const [muscle, setMuscle] = useState<Muscle>('chest');
  const [creating, setCreating] = useState(false);
  if (creating) {
    return (
      <span className="flex flex-wrap items-center gap-1">
        <select aria-label={`${rawName} 주로 쓰는 부위`} value={muscle} onChange={(e) => setMuscle(e.target.value as Muscle)} className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-2 text-base">
          {MUSCLES.map((m) => (
            <option key={m} value={m}>
              {MUSCLE_LABEL[m]}
            </option>
          ))}
        </select>
        <Button
          className="h-9 py-0"
          onClick={async () =>
            onPick(
              await createCustomExercise({
                name: rawName,
                muscle,
                compound: false,
              }),
            )
          }
        >
          "{rawName}" 만들기
        </Button>
      </span>
    );
  }
  return (
    <select
      aria-label={`${rawName} 종목 선택`}
      value=""
      onChange={(e) => (e.target.value === '__new__' ? setCreating(true) : e.target.value && onPick(e.target.value))}
      className="h-9 max-w-full rounded-lg border border-amber-600 bg-slate-950 px-2 text-base"
    >
      <option value="">"{rawName}" → 종목 선택</option>
      <option value="__new__">＋ "{rawName}" 새 종목으로 만들기</option>
      {exercises.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );
}
