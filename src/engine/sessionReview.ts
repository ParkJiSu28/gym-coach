import { getExercise } from '../domain/exercises';
import { VOLUME_LANDMARKS } from '../domain/research';
import { MUSCLE_LABEL, MUSCLES, type Checkin, type Muscle, type Program, type SetLog, type WorkoutSession } from '../domain/types';
import { buildContext, planExercise } from './planner';
import { ACTION_LABEL, exerciseHistory, recommendedRest, sessionBestE1RM } from './progression';
import { isHardSet, muscleVolume, volumeStatus, weeklyVolume } from './volume';

/**
 * 운동이 끝난 뒤 규칙 기반 피드백 (AI 없이, 앱의 처방 엔진과 같은 규칙으로).
 * - 운동 전에 앱이 제시한 목표(무게×횟수)를 달성했는지
 * - 지난번 대비 추정 1RM 변화·개인 최고
 * - 세트 간 반복 급감(휴식 부족/초반 과부하), RIR 4 이상(자극 약한 세트), 계획 세트 미완료
 * - 오늘 한 부위의 이번 주 볼륨 상태, 한 세션 과다 볼륨
 * - 오늘 기록을 반영한 다음 목표
 */

export type Tone = 'good' | 'warn' | 'info';

export interface ReviewLine {
  tone: Tone;
  text: string;
  citations: string[];
}

export interface ExerciseReview {
  exerciseId: string;
  name: string;
  /** 예: "80kg × 8 · 8 · 7" */
  summary: string;
  lines: ReviewLine[];
  /** 다음 목표 (예: "82.5kg × 7회 · 증량") */
  next?: string;
  /** 목표 달성 여부 (첫 기록이면 null) */
  met: boolean | null;
  pr: boolean;
}

export interface SessionReview {
  headline: string;
  prs: number;
  exercises: ExerciseReview[];
  overall: ReviewLine[];
}

const kg = (w: number) => `${Math.round(w * 100) / 100}kg`;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** 같은 무게끼리 묶어서 "80kg × 8 · 8 / 70kg × 10D" */
export function setSummary(sets: SetLog[]): string {
  const groups: { w: number; reps: string[] }[] = [];
  for (const s of sets) {
    const r = `${s.reps}${s.drop ? 'D' : ''}`;
    const g = groups.at(-1);
    if (g && g.w === s.weight) g.reps.push(r);
    else groups.push({ w: s.weight, reps: [r] });
  }
  return groups.map((g) => `${g.w > 0 ? kg(g.w) : '맨몸'} × ${g.reps.join(' · ')}`).join(' / ');
}

export function reviewSession(input: { sessionId: number; sessions: WorkoutSession[]; sets: SetLog[]; programs: Program[]; checkins: Checkin[] }): SessionReview | null {
  const { sessionId, sets, checkins } = input;
  const s = input.sessions.find((x) => x.id === sessionId);
  if (!s) return null;
  const mine = sets.filter((x) => x.sessionId === sessionId && !x.warmup && x.reps > 0).sort((a, b) => a.completedAt - b.completedAt);
  if (mine.length === 0) return null;

  const end = Math.max(s.endedAt ?? 0, ...mine.map((x) => x.completedAt));
  const program = input.programs.find((p) => p.id === s.programId);
  const day = program?.days.find((d) => d.id === s.dayId);
  const before = sets.filter((x) => x.sessionId !== sessionId && x.completedAt < s.startedAt);
  const upto = sets.filter((x) => x.completedAt <= end);
  const ctxBefore = buildContext({ now: s.startedAt, sets: before, checkins, program });
  const ctxAfter = buildContext({ now: end + 1, sets: upto, checkins, program });

  const ids = [...new Set(mine.map((x) => x.exerciseId))];
  const exercises: ExerciseReview[] = ids.map((id) => {
    const ex = getExercise(id);
    const list = mine.filter((x) => x.exerciseId === id);
    const work = list.filter((x) => !x.drop);
    const main = work.length ? work : list;
    const planned = day?.exercises.find((p) => (s.swaps?.[p.exerciseId] ?? p.exerciseId) === id);
    // 교체한 종목은 원래 종목의 반복 범위가 아니라 새 종목 기본값
    const pe = planned?.exerciseId === id ? planned : undefined;
    const lines: ReviewLine[] = [];
    let met: boolean | null = null;
    let pr = false;

    const topW = Math.max(...main.map((x) => x.weight));
    const top = main.filter((x) => x.weight === topW);
    const minReps = Math.min(...top.map((x) => x.reps));
    const hist = exerciseHistory(before, id);
    const last = hist.at(-1);
    const target = ex ? planExercise(ctxBefore, id, pe) : null;

    if (!last) {
      lines.push({ tone: 'info', text: '첫 기록이에요. 오늘 기록이 다음 목표의 기준점이 돼요.', citations: ['helms2016'] });
    } else if (target && target.suggestion.weight !== null && target.suggestion.action !== 'deload') {
      const tw = target.suggestion.weight;
      const tr = target.suggestion.repsTarget;
      // 직접 잰 RIR 이 목표보다 여유 있으면 그만큼 더 할 수 있었던 것으로 본다
      const goal = target.suggestion.rir;
      const eff = (x: SetLog) => x.reps + (x.rirEstimated ? 0 : Math.max(0, x.rir - goal));
      const minEff = Math.min(...top.map(eff));
      const hit = top.filter((x) => eff(x) >= tr).length;
      met = topW > tw ? minEff >= target.repMin : topW === tw && minEff >= tr;
      if (met) {
        const spare = minReps < tr ? ' (여유를 남겨서 — 다음엔 목표 RIR까지 밀어붙여요)' : topW > tw || minReps > tr ? ' (목표 이상)' : '';
        lines.push({ tone: 'good', text: `목표 ${kg(tw)} × ${tr}회 달성${spare}.`, citations: [] });
      } else if (topW < tw) {
        lines.push({ tone: 'warn', text: `목표 무게 ${kg(tw)} 대신 ${kg(topW)}로 했어요 — 목표 미달. 컨디션 때문이라면 괜찮고, 다음에 다시 도전해요.`, citations: [] });
      } else {
        lines.push({ tone: 'warn', text: `목표 ${kg(tw)} × ${tr}회 미달 — ${top.length}세트 중 ${hit}세트만 목표 횟수.`, citations: [] });
      }
    }

    if (last && ex) {
      const today = sessionBestE1RM({ sessionId, date: s.startedAt, sets: main });
      const prev = sessionBestE1RM(last);
      const best = Math.max(...hist.map(sessionBestE1RM));
      const pct = prev > 0 ? ((today - prev) / prev) * 100 : 0;
      if (today > best * 1.005 && topW > 0) {
        pr = true;
        lines.push({ tone: 'good', text: `개인 최고 추정 1RM 경신! ${fmt(best)} → ${fmt(today)}kg (+${(((today - best) / best) * 100).toFixed(1)}%)`, citations: ['epley1985'] });
      } else if (pct <= -5) {
        lines.push({ tone: 'warn', text: `추정 1RM ${fmt(prev)} → ${fmt(today)}kg (${pct.toFixed(0)}%). 한 번이면 컨디션 탓일 수 있지만 계속되면 피로 누적 신호예요.`, citations: ['bell2023'] });
      } else if (Math.abs(pct) >= 1 && topW > 0) {
        lines.push({ tone: pct > 0 ? 'good' : 'info', text: `추정 1RM ${fmt(prev)} → ${fmt(today)}kg (${pct > 0 ? '+' : ''}${pct.toFixed(1)}%)`, citations: ['epley1985'] });
      }
    }

    // 같은 무게 세트에서 반복이 크게 줄었는지 (첫 세트 대비 30% 이상)
    const sameW = work.filter((x) => x.weight === topW);
    const rests = sameW.slice(1).map((x) => x.restSec).filter((r): r is number => r !== undefined);
    const avgRest = rests.length ? Math.round(rests.reduce((a, b) => a + b, 0) / rests.length) : null;
    const rec = ex ? recommendedRest(ex) : 120;
    if (sameW.length >= 3 && sameW.at(-1)!.reps <= sameW[0]!.reps * 0.7) {
      const drop = `세트 간 반복이 ${sameW[0]!.reps}→${sameW.at(-1)!.reps}회로 크게 줄었어요.`;
      if (avgRest !== null && avgRest < rec * 0.75) {
        lines.push({ tone: 'warn', text: `${drop} 평균 휴식 ${avgRest}초 — ${rec}초 정도 쉬면 세트마다 반복을 더 지켜 총 자극이 늘어요.`, citations: ['schoenfeld2016rest', 'singer2024'] });
      } else {
        lines.push({ tone: 'warn', text: `${drop} 첫 세트를 실패에 너무 가깝게 했을 수 있어요. 앞 세트에서 1~2회 남기면 전체 반복이 늘어요.`, citations: ['refalo2023'] });
      }
    } else if (avgRest !== null && avgRest < 60) {
      lines.push({ tone: 'info', text: `평균 휴식 ${avgRest}초로 짧은 편이에요. 근비대엔 ${rec}초 안팎이 유리해요.`, citations: ['schoenfeld2016rest', 'singer2024'] });
    }

    const easy = work.filter((x) => !x.rirEstimated && x.rir >= 4).length;
    if (easy > 0) {
      lines.push({ tone: 'warn', text: `RIR 4 이상 세트 ${easy}개 — 실패까지 4회 넘게 남기면 근비대 자극이 약해요. 1~3회 남을 때까지 하거나 무게를 올려요.`, citations: ['refalo2023', 'robinson2024'] });
    }

    const plannedSets = s.sets?.[id] ?? planned?.sets;
    if (plannedSets && work.length < plannedSets) {
      lines.push({ tone: 'info', text: `계획 ${plannedSets}세트 중 ${work.length}세트 했어요.`, citations: [] });
    }

    const nextPlan = ex ? planExercise(ctxAfter, id, pe) : null;
    const n = nextPlan?.suggestion;
    const next = n ? (n.weight !== null ? `${kg(n.weight)} × ${n.repsTarget}회 · ${ACTION_LABEL[n.action]}` : `${n.repsTarget}회 기준으로 무게 찾기`) : undefined;

    return { exerciseId: id, name: ex?.name ?? id, summary: setSummary(list), lines, next, met, pr };
  });

  // ── 전체: 오늘 한 부위의 이번 주 볼륨, 한 세션 과다
  const overall: ReviewLine[] = [];
  const todayVol = muscleVolume(mine, s.startedAt, end + 1);
  const weekly = weeklyVolume(upto, end);
  const trained = MUSCLES.filter((m) => todayVol[m] >= 1);
  const label = (m: Muscle) => `${MUSCLE_LABEL[m]} ${fmt(weekly[m])}세트`;
  const by = (st: string[]) => trained.filter((m) => st.includes(volumeStatus(m, weekly[m])));
  const under = by(['below_mev', 'low']).filter((m) => VOLUME_LANDMARKS[m].mev > 0);
  const ok = by(['optimal']);
  const over = by(['over_mrv']);
  const high = by(['high']);
  if (ok.length) overall.push({ tone: 'good', text: `이번 주 최적 범위: ${ok.map(label).join(', ')}`, citations: ['schoenfeld2017volume', 'pelland2024'] });
  if (under.length) {
    overall.push({
      tone: 'info',
      text: `이번 주 아직 부족: ${under.map((m) => `${label(m)} (최적 ${VOLUME_LANDMARKS[m].mavLow}~${VOLUME_LANDMARKS[m].mavHigh})`).join(', ')} — 남은 운동에서 채우면 좋아요.`,
      citations: ['schoenfeld2017volume', 'bazvalle2022'],
    });
  }
  if (high.length) overall.push({ tone: 'info', text: `이번 주 최적 상한 넘음: ${high.map(label).join(', ')} — 수행이 떨어지면 줄여요.`, citations: ['pelland2024'] });
  if (over.length) overall.push({ tone: 'warn', text: `회복 한계 추정치 초과: ${over.map(label).join(', ')} — 이번 주 남은 운동에서 이 부위는 줄이세요.`, citations: ['israetel_landmarks', 'bazvalle2022'] });
  const heavy = trained.filter((m) => todayVol[m] > 10);
  if (heavy.length) {
    overall.push({
      tone: 'warn',
      text: `한 번에 ${heavy.map((m) => `${MUSCLE_LABEL[m]} ${fmt(todayVol[m])}세트`).join(', ')} — 한 세션에 부위당 10세트를 넘기면 추가 효과가 작아질 수 있어요. 주 2회로 나눠 보세요.`,
      citations: ['schoenfeld2016freq', 'pelland2024'],
    });
  }
  const hard = mine.filter(isHardSet).length;
  const minutes = Math.round((end - s.startedAt) / 60_000);
  if (minutes > 100) overall.push({ tone: 'info', text: `운동 시간 ${minutes}분 — 길어지면 뒤쪽 종목 수행이 떨어져요. 휴식 시간을 지키며 종목 수를 줄여 보세요.`, citations: [] });

  const judged = exercises.filter((e) => e.met !== null);
  const prs = exercises.filter((e) => e.pr).length;
  const headline = judged.length
    ? `목표 달성 ${judged.filter((e) => e.met).length}/${judged.length}종목 · 유효 세트 ${hard}개${prs ? ` · 개인 최고 ${prs}개 🎉` : ''}`
    : `${exercises.length}종목 · 유효 세트 ${hard}개 — 오늘 기록으로 다음 목표를 잡았어요${prs ? ` · 개인 최고 ${prs}개 🎉` : ''}`;

  return { headline, prs, exercises, overall };
}
