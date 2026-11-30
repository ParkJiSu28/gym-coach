import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { allExercises, getExercise } from '../domain/exercises';
import { VOLUME_LANDMARKS } from '../domain/research';
import { MUSCLES, MUSCLE_LABEL, type AiNote, type ExerciseNote, type Program, type SetLog, type WorkoutSession } from '../domain/types';
import { recordSections, type PlanItem, type RoutinePlan } from '../engine/claudeBridge';
import { matchExercise } from '../engine/importText';
import { exportText, longDate } from '../engine/recordExport';
import { WEEK_MS, weeklyVolume } from '../engine/volume';

/** Claude 코치에게 보낼 글 만들기 (모두 순수 함수 → 테스트 가능) */

export interface CoachData {
  programs: Program[];
  sessions: WorkoutSession[];
  sets: SetLog[];
  notes: ExerciseNote[];
  now: number;
}

export const COACH_PERSONA = [
  '너는 근비대(근육 크기 키우기) 전문 퍼스널 트레이너야. 사용자는 한국어를 쓰고, 이 앱(근비대 코치)에 기록한 실제 운동 데이터를 보여줄게.',
  '- 근비대 연구(부위별 주당 약 10~20세트, 6~30회 범위, 실패 0~3회 전(RIR), 부위별 주 2회 빈도, 충분한 휴식)를 바탕으로 판단하되 사용자의 실제 기록과 메모를 가장 우선해.',
  '- 휴대폰으로 읽으니 짧고 구체적으로. 제목(#)이나 표는 쓰지 말고 짧은 문단과 "- " 목록으로.',
  '- 무게·횟수·세트는 기록에 있는 숫자 그대로 말하고, 기록에 없는 사실은 지어내지 마.',
  '- RIR 옆에 "(추정)"이 있으면 실제로 재지 않은 값이야. 그 점을 감안해.',
  '- 통증·부상이 의심되면 무리하지 말고 전문가 상담을 권해.',
].join('\n');

const exName = (id: string) => getExercise(id)?.name ?? id;

function muscleLines(sets: SetLog[], now: number): string[] {
  const v = weeklyVolume(sets, now);
  const shown = MUSCLES.filter((m) => v[m] > 0);
  if (!shown.length) return ['기록 없음'];
  return [shown.map((m) => `${MUSCLE_LABEL[m]} ${Math.round(v[m] * 10) / 10}세트(권장 ${VOLUME_LANDMARKS[m].mev}~${VOLUME_LANDMARKS[m].mrv})`).join(', ')];
}

function noteLines(notes: ExerciseNote[], ids?: Set<string>): string[] {
  const list = notes.filter((n) => !ids || ids.has(n.exerciseId));
  return list.length ? list.map((n) => `- ${exName(n.exerciseId)}: ${n.text}`) : [];
}

/** 운동 종료 후 분석 요청 글 */
export function sessionAnalysisInput(sessionId: number, data: CoachData): string {
  const s = data.sessions.find((x) => x.id === sessionId);
  const mine = data.sets.filter((x) => x.sessionId === sessionId);
  const ids = new Set(mine.map((x) => x.exerciseId));
  const L: string[] = [];
  L.push('[오늘 운동]');
  L.push(exportText([sessionId], data));

  const prev: string[] = [];
  for (const id of ids) {
    const before = data.sets.filter((x) => x.exerciseId === id && !x.warmup && x.sessionId !== sessionId && x.completedAt < (s?.startedAt ?? data.now));
    const lastSid = before.sort((a, b) => b.completedAt - a.completedAt)[0]?.sessionId;
    if (lastSid === undefined) {
      prev.push(`- ${exName(id)}: 처음`);
      continue;
    }
    const xs = before.filter((x) => x.sessionId === lastSid).sort((a, b) => a.completedAt - b.completedAt);
    prev.push(`- ${exName(id)} (${longDate(xs[0]!.completedAt)}): ${xs.map((x) => `${x.weight}kg×${x.reps}`).join(', ')}`);
  }
  L.push('[지난번 같은 종목]', ...prev, '');
  const nl = noteLines(data.notes, ids);
  if (nl.length) L.push('[내 종목 메모]', ...nl, '');
  L.push('[최근 7일 부위별 세트] (직접 1, 보조 0.5)', ...muscleLines(data.sets, data.now), '');
  L.push('[요청] 오늘 운동을 분석해 줘.');
  L.push('1) 잘한 점  2) 아쉬운 점 (세트 수·휴식·RIR·종목 순서·슈퍼세트/드랍세트 활용)  3) 다음에 이 루틴을 할 때 종목별 목표 무게×횟수.');
  L.push('전체 400~700자, 목록 위주로.');
  return L.join('\n');
}

/** 주간 분석 요청 글 */
export function weeklyAnalysisInput(now: number, data: CoachData, comments: AiNote[]): string {
  const from = now - WEEK_MS;
  const ids = data.sessions.filter((s) => s.id !== undefined && s.startedAt >= from && s.startedAt <= now && data.sets.some((x) => x.sessionId === s.id)).map((s) => s.id!);
  const L: string[] = [];
  L.push(`[최근 7일 운동 ${ids.length}회]`);
  L.push(ids.length ? exportText(ids, data) : '기록 없음');
  L.push('[최근 7일 부위별 세트] (직접 1, 보조 0.5)', ...muscleLines(data.sets, now), '');
  const nl = noteLines(data.notes);
  if (nl.length) L.push('[내 종목 메모]', ...nl, '');
  const recent = comments.filter((c) => c.kind === 'session' && c.createdAt >= from);
  if (recent.length) L.push('[이번 주 운동별로 네가 했던 코멘트 (요약용)]', ...recent.map((c) => `- ${c.text.replace(/\s+/g, ' ').slice(0, 300)}`), '');
  L.push('[요청] 이번 주를 분석해 줘.');
  L.push('1) 부위별 볼륨 부족/과다  2) 종목별 진행 추세(무게·횟수)  3) 빈도·회복  4) 다음 주에 바꿀 것 3가지 (구체적으로).');
  L.push('전체 500~900자, 목록 위주로.');
  return L.join('\n');
}

/** 루틴 상담 시스템 글 */
export function routineSystemPrompt(data: CoachData): string {
  const active = data.programs.find((p) => p.active);
  const L: string[] = [COACH_PERSONA, ''];
  L.push('[역할] 사용자와 대화하며 루틴을 상담해.');
  L.push('- 주당 운동 일수, 1회 운동 시간, 집중하고 싶은 부위, 아프거나 피해야 할 동작 중 모르는 게 있으면 먼저 짧게 물어봐 (한 번에 최대 2개).');
  L.push('- 사용자가 루틴을 원하거나 네 제안에 동의하면 save_routine 도구로 루틴 전체를 제안해. 앱이 미리보기를 보여주고 사용자가 "등록"을 눌러야 저장돼.');
  L.push('- 도구를 쓸 때는 루틴을 글로 다시 나열하지 말고, 왜 이렇게 짰는지 핵심만 2~4줄로.');
  L.push('- 종목 이름은 반드시 아래 [앱 종목 목록]의 이름을 그대로 써. 목록에 없는 종목이 꼭 필요할 때만 흔한 한국어 이름으로 (사용자가 새 종목으로 추가할 수 있어).');
  L.push('- 세트는 종목당 2~5세트, 무게(weightKg)는 기록이 있으면 첫 주 시작 무게, 없으면 null.');
  L.push('');
  L.push('[앱 종목 목록]');
  L.push(allExercises().map((e) => e.name).join(', '));
  L.push('');
  const nl = noteLines(data.notes);
  if (nl.length) L.push('[내 종목 메모]', ...nl, '');
  L.push(`[오늘] ${longDate(data.now)}`);
  L.push(...recordSections({ sessions: data.sessions, sets: data.sets, now: data.now, program: active ?? undefined }));
  return L.join('\n');
}

export interface SaveRoutineInput {
  summary: string;
  days: { name: string; exercises: { name: string; sets: number; repMin: number; repMax: number; restSec: number; weightKg: number | null }[] }[];
}

export const SAVE_ROUTINE_TOOL: BetaTool = {
  name: 'save_routine',
  description:
    '사용자에게 등록할 운동 루틴 전체를 제안한다. 앱이 미리보기를 보여주고 사용자가 확인하면 지금 루틴을 대신하는 새 루틴으로 등록된다. 사용자가 루틴을 원하거나 제안에 동의했을 때만 사용.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'days'],
    properties: {
      summary: { type: 'string', description: '루틴 한 줄 요약 (예: 주 4일 상하체 분할)' },
      days: {
        type: 'array',
        description: '운동하는 날(루틴)마다 하나',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'exercises'],
          properties: {
            name: { type: 'string', description: '루틴 이름 (예: 상체A)' },
            exercises: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'sets', 'repMin', 'repMax', 'restSec', 'weightKg'],
                properties: {
                  name: { type: 'string', description: '앱 종목 목록의 이름 그대로' },
                  sets: { type: 'integer' },
                  repMin: { type: 'integer' },
                  repMax: { type: 'integer' },
                  restSec: { type: 'integer', description: '세트 사이 휴식(초)' },
                  weightKg: { type: ['number', 'null'], description: '첫 주 시작 무게. 모르면 null' },
                },
              },
            },
          },
        },
      },
    },
  },
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

/** save_routine 입력 → 앱 루틴 미리보기 (이름으로 종목 매칭) */
export function toolInputToPlan(input: SaveRoutineInput): RoutinePlan {
  return {
    skipped: [],
    days: input.days.map((d) => ({
      name: d.name.trim() || '루틴',
      items: d.exercises.map((e): PlanItem => {
        const repMin = clamp(e.repMin, 1, 50);
        return {
          rawName: e.name.trim(),
          exerciseId: matchExercise(e.name),
          sets: clamp(e.sets, 1, 10),
          repMin,
          repMax: Math.max(repMin, clamp(e.repMax, 1, 50)),
          ...(e.weightKg !== null && e.weightKg > 0 ? { weight: e.weightKg } : {}),
          restSec: clamp(e.restSec, 30, 600),
        };
      }),
    })),
  };
}
