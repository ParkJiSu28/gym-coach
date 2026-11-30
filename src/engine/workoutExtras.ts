import type { SetLog } from '../domain/types';

/** 슈퍼세트·드랍세트 도우미 */

/** 목표 세트 수에 세는 세트: 워밍업·드랍세트 제외 */
export function workingCount(sets: SetLog[]): number {
  return sets.filter((s) => !s.warmup && !s.drop).length;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** a 와 b 를 새 슈퍼세트로 묶음. 둘 중 하나가 다른 종목과 묶여 있었다면 그 짝은 풀림('') */
export function pairSuperset(map: Record<string, string>, a: string, b: string): Record<string, string> {
  const out = { ...map };
  for (const id of [a, b]) {
    const g = out[id];
    if (g) for (const [k, v] of Object.entries(out)) if (v === g && k !== a && k !== b) out[k] = '';
  }
  const used = new Set(Object.entries(out).filter(([k, v]) => v && k !== a && k !== b).map(([, v]) => v));
  const letter = [...LETTERS].find((l) => !used.has(l)) ?? 'Z';
  out[a] = letter;
  out[b] = letter;
  return out;
}

/** 묶음 해제: 같은 그룹 전부 '' (루틴에 있던 묶음도 이번엔 무시) */
export function unpairSuperset(map: Record<string, string>, id: string): Record<string, string> {
  const g = map[id];
  const out = { ...map, [id]: '' };
  if (g) for (const [k, v] of Object.entries(out)) if (v === g) out[k] = '';
  return out;
}

/** 루틴 설정 위에 세션 설정을 덮어씀. 빈 글자는 묶음 없음 */
export function effectiveSuperset(routine: Record<string, string>, session: Record<string, string> | undefined): Record<string, string> {
  const merged = { ...routine, ...session };
  return Object.fromEntries(Object.entries(merged).filter(([, v]) => v));
}

/** 같은 그룹의 다른 종목 */
export function supersetPartner(map: Record<string, string>, id: string): string | undefined {
  const g = map[id];
  if (!g) return undefined;
  return Object.keys(map).find((k) => k !== id && map[k] === g);
}
