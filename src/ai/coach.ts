import type { BetaMessage, BetaMessageParam, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { SAVE_ROUTINE_TOOL } from './prompts';

/**
 * Claude 코치 연결. 사용자가 입력한 Anthropic API 키로 휴대폰에서 바로 호출한다.
 * 키는 이 기기 브라우저(localStorage)에만 저장된다.
 */

export const COACH_MODEL = 'claude-opus-5-5';
const KEY_STORAGE = 'gym.claudeApiKey';

export type CreateFn = (params: MessageCreateParamsNonStreaming) => Promise<BetaMessage>;

export function loadApiKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORAGE) || null;
  } catch {
    return null;
  }
}

export function saveApiKey(key: string | null): void {
  try {
    if (key?.trim()) localStorage.setItem(KEY_STORAGE, key.trim());
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* 저장 불가(사생활 보호 모드 등) */
  }
  window.dispatchEvent(new Event('claude-key-changed'));
}

/** SDK 는 Claude 를 실제로 부를 때만 불러온다 (첫 화면 로딩을 가볍게) */
async function client(key: string) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // 브라우저에서 직접 호출: 키는 사용자 본인 것이고 이 기기에만 있다
  return new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

export function makeCreate(key: string): CreateFn {
  return async (params) => (await client(key)).beta.messages.create(params);
}

/** 키 확인: 모델 정보 조회(과금 없음)로 연결만 확인 */
export async function checkApiKey(key: string): Promise<void> {
  await (await client(key)).models.retrieve(COACH_MODEL);
}

export class CoachError extends Error {}

/** 사용자에게 보여줄 오류 문장 */
export function coachErrorMessage(e: unknown): string {
  if (e instanceof CoachError) return e.message;
  // SDK 오류 클래스는 지연 로드라 instanceof 대신 HTTP 상태·이름으로 구분
  const err = e as { status?: number; name?: string } | null;
  const status = err?.status;
  if (status === 401) return 'API 키가 올바르지 않아요. 키를 다시 확인해 주세요.';
  if (status === 403) return '이 키로는 Claude를 쓸 권한이 없어요. 콘솔에서 키 권한·결제를 확인해 주세요.';
  if (status === 400) return '요청을 처리하지 못했어요. 콘솔에서 결제(크레딧) 상태를 확인해 주세요.';
  if (status === 429) return '요청이 많아 잠시 막혔어요. 1분 뒤 다시 시도해 주세요.';
  if (status !== undefined && status >= 500) return 'Claude 서버가 바빠요. 잠시 후 다시 시도해 주세요.';
  if (err?.name?.includes('Connection')) return '인터넷에 연결되지 않았어요. 연결 후 다시 시도해 주세요.';
  return '알 수 없는 오류가 났어요. 잠시 후 다시 시도해 주세요.';
}

function params(system: string, messages: BetaMessageParam[], extra: Partial<MessageCreateParamsNonStreaming> = {}): MessageCreateParamsNonStreaming {
  return {
    model: COACH_MODEL,
    max_tokens: 16000,
    // 안전 분류기가 거절하면 서버가 다른 모델로 자동 재시도
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages,
    ...extra,
  };
}

/** 응답의 텍스트 블록만 (thinking·도구 호출 제외) */
export function textOf(msg: BetaMessage): string {
  return msg.content
    .flatMap((b) => (b.type === 'text' ? [b.text.trim()] : []))
    .filter(Boolean)
    .join('\n');
}

function guard(msg: BetaMessage): BetaMessage {
  if (msg.stop_reason === 'refusal') throw new CoachError('Claude가 이 요청에는 답하지 못했어요. 표현을 바꿔 다시 물어봐 주세요.');
  return msg;
}

/** 한 번 묻고 글로 답 받기 (운동 후 분석·주간 분석) */
export async function askText(create: CreateFn, system: string, user: string): Promise<string> {
  const msg = guard(await create(params(system, [{ role: 'user', content: user }])));
  const t = textOf(msg);
  if (!t) throw new CoachError('빈 답변이 왔어요. 다시 시도해 주세요.');
  return t;
}

/** 루틴 상담 한 턴: 대화 전체를 보내고, Claude 는 필요하면 save_routine 도구로 루틴을 제안 */
export async function routineTurn(create: CreateFn, system: string, history: BetaMessageParam[]): Promise<BetaMessage> {
  return guard(await create(params(system, history, { tools: [SAVE_ROUTINE_TOOL] })));
}
