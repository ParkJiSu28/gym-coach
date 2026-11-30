import { describe, expect, it } from 'vitest';
import { askText, COACH_MODEL, routineTurn, textOf, type CreateFn } from './coach';

type Params = Parameters<CreateFn>[0];
const reply = (content: unknown[], stop_reason = 'end_turn') => ({ id: 'm', type: 'message', role: 'assistant', model: COACH_MODEL, content, stop_reason, usage: {} }) as never;

function fake(res: unknown) {
  const calls: Params[] = [];
  const create: CreateFn = async (p) => {
    calls.push(p);
    return res as never;
  };
  return { calls, create };
}

describe('Claude 코치 호출', () => {
  it('Opus 5.5 + 거절 시 자동 대체 모델 + 시스템 글 캐시', async () => {
    const { calls, create } = fake(reply([{ type: 'text', text: '잘했어요' }]));
    expect(await askText(create, 'SYS', '오늘 운동')).toBe('잘했어요');
    const p = calls[0]!;
    expect(p.model).toBe('claude-opus-5-5');
    expect(p.fallbacks).toBe('default');
    expect(p.betas).toContain('server-side-fallback-2026-07-01');
    expect(p.system).toEqual([{ type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } }]);
    expect(p.messages).toEqual([{ role: 'user', content: '오늘 운동' }]);
  });
  it('거절되면 알기 쉬운 오류', async () => {
    const { create } = fake(reply([], 'refusal'));
    await expect(askText(create, 'S', 'u')).rejects.toThrow(/답하지 못/);
  });
  it('텍스트 블록만 이어 붙임 (thinking 등 제외)', () => {
    expect(textOf(reply([{ type: 'thinking', thinking: '' }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }]))).toBe('a\nb');
  });
  it('루틴 상담은 save_routine 도구를 auto 로 제공하고 대화 전체를 보냄', async () => {
    const { calls, create } = fake(reply([{ type: 'text', text: '질문 있어요' }]));
    const history = [{ role: 'user' as const, content: '루틴 짜줘' }];
    await routineTurn(create, 'SYS', history);
    expect(calls[0]!.tools?.[0]).toMatchObject({ name: 'save_routine' });
    expect(calls[0]!.tool_choice).toBeUndefined();
    expect(calls[0]!.messages).toEqual(history);
  });
});
