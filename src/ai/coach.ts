import type { BetaMessage, BetaMessageParam, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { decryptKey, encryptKey, isValidApiKey, isVaultBlob, normalizeApiKey, validPin, VaultError, type VaultBlob } from './keyVault';
import { SAVE_ROUTINE_TOOL } from './prompts';

/**
 * Claude 코치 연결. 사용자가 입력한 Anthropic API 키로 휴대폰에서 바로 호출한다.
 * 키는 PIN 으로 암호화한 상태로만 이 기기에 저장되고(keyVault), 원문은 잠금 해제한 동안 메모리에만 있다.
 * 앱을 닫거나 15분 넘게 다른 앱에 가 있으면 자동으로 잠긴다.
 */

export const COACH_MODEL = 'claude-opus-5-5';
const VAULT_STORAGE = 'gym.claudeKeyVault';
/** 이전 버전이 평문으로 저장하던 자리 — 발견하면 PIN 으로 잠그도록 안내하고 지운다 */
const LEGACY_STORAGE = 'gym.claudeApiKey';
const AUTO_LOCK_MS = 15 * 60_000;
const MAX_TRIES = 5;
const COOLDOWN_MS = 60_000;

export type CreateFn = (params: MessageCreateParamsNonStreaming) => Promise<BetaMessage>;
export type KeyState = 'none' | 'legacy' | 'locked' | 'unlocked';

let sessionKey: string | null = null;
let hiddenAt: number | null = null;
let failed = 0;
let blockedUntil = 0;

const emit = () => window.dispatchEvent(new Event('claude-key-changed'));

function read(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

function readVault(): VaultBlob | null {
  try {
    const v: unknown = JSON.parse(read(VAULT_STORAGE) ?? 'null');
    return isVaultBlob(v) ? v : null;
  } catch {
    return null;
  }
}

export function keyState(): KeyState {
  if (sessionKey) return 'unlocked';
  if (readVault()) return 'locked';
  if (read(LEGACY_STORAGE)) return 'legacy';
  return 'none';
}

/** 잠금 해제된 키 (잠겨 있으면 null) */
export function getKey(): string | null {
  return sessionKey;
}

/** 새 키를 PIN 으로 암호화해 저장 (legacy 평문은 삭제) */
export async function storeKey(apiKey: string, pin: string): Promise<void> {
  if (!isValidApiKey(apiKey)) throw new CoachError('API 키 형식이 아니에요. sk-ant- 로 시작하는 키를 넣어 주세요.');
  if (!validPin(pin)) throw new CoachError('PIN은 숫자 6자리 이상, 같은 숫자나 연속 숫자는 안 돼요.');
  const blob = await encryptKey(apiKey, pin);
  try {
    localStorage.setItem(VAULT_STORAGE, JSON.stringify(blob));
    localStorage.removeItem(LEGACY_STORAGE);
  } catch {
    throw new CoachError('이 브라우저에 저장할 수 없어요 (사생활 보호 모드인지 확인해 주세요).');
  }
  sessionKey = normalizeApiKey(apiKey);
  emit();
}

/** 이전 버전 평문 키를 PIN 으로 잠금 */
export async function migrateLegacyKey(pin: string): Promise<void> {
  const legacy = read(LEGACY_STORAGE);
  if (!legacy) throw new CoachError('옮길 키가 없어요.');
  await storeKey(legacy, pin);
}

export async function unlockKey(pin: string): Promise<void> {
  const now = Date.now();
  if (now < blockedUntil) throw new CoachError(`PIN을 여러 번 틀렸어요. ${Math.ceil((blockedUntil - now) / 1000)}초 뒤 다시 시도해 주세요.`);
  const blob = readVault();
  if (!blob) throw new CoachError('저장된 키가 없어요.');
  try {
    sessionKey = await decryptKey(blob, pin);
    failed = 0;
    emit();
  } catch (e) {
    failed += 1;
    if (failed >= MAX_TRIES) {
      blockedUntil = Date.now() + COOLDOWN_MS * 2 ** Math.min(4, failed - MAX_TRIES);
    }
    throw e instanceof VaultError ? new CoachError(e.message) : e;
  }
}

export function lockKey(): void {
  sessionKey = null;
  emit();
}

/** 이 기기에서 키 완전 삭제 */
export function forgetKey(): void {
  sessionKey = null;
  try {
    localStorage.removeItem(VAULT_STORAGE);
    localStorage.removeItem(LEGACY_STORAGE);
  } catch {
    /* 무시 */
  }
  emit();
}

// 다른 앱에 오래 가 있으면 자동 잠금
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt !== null && Date.now() - hiddenAt > AUTO_LOCK_MS && sessionKey) lockKey();
  });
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
