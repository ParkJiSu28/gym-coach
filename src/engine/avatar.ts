import type { Muscle, SetLog } from '../domain/types';
import { muscleVolume } from './volume';

/**
 * 캐릭터 탭: 내 기록으로 자라는 캐릭터.
 * - 부위별 누적 유효 세트(워밍업·RIR 5 이상 제외, 직접 1 / 보조 0.5)로 성장도 0~1
 *   처음엔 빨리 자라고 갈수록 천천히: 1 − e^(−세트/기준)
 * - 평균 성장도로 전직 단계, 단계마다 장비 해금 + 그래픽 향상(큰 픽셀 → 작은 픽셀 → 일러스트)
 * - 최근 3일 안에 운동한 부위는 펌핑 표시
 */

export type BodyPart = 'chest' | 'back' | 'shoulders' | 'arms' | 'legs' | 'core';
export const BODY_PARTS: BodyPart[] = ['chest', 'back', 'shoulders', 'arms', 'legs', 'core'];
export const PART_LABEL: Record<BodyPart, string> = { chest: '가슴', back: '등', shoulders: '어깨', arms: '팔', legs: '하체', core: '코어' };
export const PART_STAT: Record<BodyPart, string> = { chest: 'STR', back: 'WID', shoulders: 'DEF', arms: 'ATK', legs: 'VIT', core: 'BAL' };

/** 근육 → 부위 (가중치) */
const PART_OF: Partial<Record<Muscle, [BodyPart, number][]>> = {
  chest: [['chest', 1]],
  lats: [['back', 1]],
  upper_back: [['back', 1]],
  lower_back: [['back', 0.5], ['core', 0.5]],
  front_delts: [['shoulders', 1]],
  side_delts: [['shoulders', 1]],
  rear_delts: [['shoulders', 1]],
  biceps: [['arms', 1]],
  triceps: [['arms', 1]],
  forearms: [['arms', 0.5]],
  quads: [['legs', 1]],
  hamstrings: [['legs', 1]],
  glutes: [['legs', 1]],
  calves: [['legs', 1]],
  abs: [['core', 1]],
};

/** 이만큼 누적되면 약 63% 성장 (부위 크기·보통 주간 볼륨에 맞춤) */
const SCALE: Record<BodyPart, number> = { chest: 250, back: 400, shoulders: 330, arms: 400, legs: 550, core: 180 };

export interface Stage {
  min: number;
  name: string;
  job: string;
  gfx: string;
  /** 픽셀 크기 (null = 일러스트) */
  cell: number | null;
}

export const STAGES: Stage[] = [
  { min: 0, name: '멸치', job: '무직', gfx: '8BIT', cell: 8 },
  { min: 0.2, name: '헬린이', job: '1차 전직', gfx: '16BIT', cell: 6 },
  { min: 0.45, name: '헬스 중독자', job: '2차 전직', gfx: '32BIT', cell: 4 },
  { min: 0.7, name: '헬창', job: '각성', gfx: 'HD', cell: 2.5 },
  { min: 0.9, name: '걸어다니는 냉장고', job: '진 각성', gfx: 'REAL', cell: null },
];

export interface Gear {
  id: 'shoes' | 'gloves' | 'band' | 'straps' | 'belt' | 'sleeves';
  name: string;
  /** 해금 단계 (STAGES 인덱스) */
  at: number;
  /** 24×24 선 아이콘 path */
  icon: string;
}

export const GEAR: Gear[] = [
  { id: 'shoes', name: '운동화', at: 1, icon: 'M3 17h15l3 2v1H3z M5 17l1.5-6h4.5l2 3h3' },
  { id: 'gloves', name: '장갑', at: 1, icon: 'M7 21v-8L5 9.5l1.5-1L9 11V4h2v6V3h2v7V4h2v7l2-1.5 1 1L15 16v5z' },
  { id: 'band', name: '헤드밴드', at: 2, icon: 'M3 11c5-3 13-3 18 0v3c-5-3-13-3-18 0z' },
  { id: 'straps', name: '스트랩', at: 2, icon: 'M8 3h8v18H8z M8 9h8 M8 15h8' },
  { id: 'belt', name: '벨트', at: 3, icon: 'M2 8h20v8H2z M9.5 7h5v10h-5z' },
  { id: 'sleeves', name: '니 슬리브', at: 4, icon: 'M8 3h8l1 18H7z M7.6 9h8.8 M7.3 15h9.4' },
];

export type Levels = Record<BodyPart, number>;

export interface Growth {
  level: Levels;
  /** 부위별 누적 환산 세트 */
  sets: Levels;
  avg: number;
  stage: number;
  /** 다음 단계까지 진행률 0~100 */
  stagePct: number;
  pumped: BodyPart[];
  weakest: BodyPart;
}

function toParts(vol: Record<Muscle, number>): Levels {
  const out: Levels = { chest: 0, back: 0, shoulders: 0, arms: 0, legs: 0, core: 0 };
  for (const [m, v] of Object.entries(vol) as [Muscle, number][]) {
    for (const [p, w] of PART_OF[m] ?? []) out[p] += v * w;
  }
  return out;
}

export function stageOf(avg: number): number {
  let si = 0;
  STAGES.forEach((s, i) => {
    if (avg >= s.min) si = i;
  });
  return si;
}

export function avatarGrowth(sets: SetLog[], now: number): Growth {
  const total = toParts(muscleVolume(sets, 0, now + 1));
  const recent = toParts(muscleVolume(sets, now - 3 * 86_400_000, now + 1));
  const level = Object.fromEntries(BODY_PARTS.map((p) => [p, Math.round((1 - Math.exp(-total[p] / SCALE[p])) * 1000) / 1000])) as Levels;
  const avg = BODY_PARTS.reduce((a, p) => a + level[p], 0) / BODY_PARTS.length;
  const stage = stageOf(avg);
  const next = STAGES[stage + 1];
  const stagePct = next ? Math.max(0, Math.min(100, Math.round(((avg - STAGES[stage]!.min) / (next.min - STAGES[stage]!.min)) * 100))) : 100;
  const pumped = BODY_PARTS.filter((p) => recent[p] >= 1);
  const weakest = BODY_PARTS.reduce((a, p) => (level[p] < level[a] ? p : a), 'chest' as BodyPart);
  return { level, sets: total, avg, stage, stagePct, pumped, weakest };
}

// ─────────────────────────────── 그림

type Pt = [number, number];
interface Layer {
  poly: Pt[];
  color: string;
  /** 몸 윤곽(일러스트에서 외곽선) */
  body: boolean;
}
export interface PixelRun {
  x: number;
  y: number;
  w: number;
  h: number;
  f: string;
}
export interface VectorShape {
  d: string;
  f: string;
  outline: boolean;
}
export interface AvatarDrawing {
  runs: PixelRun[];
  shapes: VectorShape[];
}

/** 전신 좌표계: viewBox "54 -6 132 396", 중심선 x=120 */
export const AVATAR_VIEWBOX = '54 -6 132 396';
export const PORTRAIT_VIEWBOX = '93 2 54 62';

function layersFor(L: Levels, pumped: Set<BodyPart>, stage: number, accent: string): Layer[] {
  const { chest: ch, back: bk, shoulders: s, arms: ar, legs: lg, core: co } = L;
  const A = bk * 7 + s * 3;
  const R = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [120 + x, y]);
  const M = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [120 - x, y]);
  const sym = (right: Pt[]): Pt[] => [...R(right), ...M([...right].reverse())];
  const both = (pts: Pt[]): Pt[][] => [R(pts), M(pts)];
  const box = (x1: number, y1: number, x2: number, y2: number): Pt[] => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  const has = (id: Gear['id']) => GEAR.find((g) => g.id === id)!.at <= stage;
  const layers: Layer[] = [];
  const add = (polys: Pt[][], color: string, body = false) => polys.forEach((poly) => layers.push({ poly, color, body }));

  const SKIN = '#EDB98A', SKIN2 = '#D99A6A', SKIN3 = '#C07E55', HAIR = '#2B1F1A', HAIR2 = '#4E3A2E';
  const mus = (p: BodyPart) => (pumped.has(p) ? accent : SKIN2);

  add(both([[3, 200], [21 + lg * 5, 190], [25 + lg * 9, 222], [23 + lg * 7, 254], [16 + lg * 3, 286], [18 + lg * 7, 308], [15 + lg * 3, 336], [12, 358], [5, 358], [5 + lg, 332], [6 + lg * 3, 306], [7, 286], [6 + lg * 3, 254], [3, 224]]), SKIN, true);
  add(both([[8, 258], [20 + lg * 6, 250], [17 + lg * 3, 280], [10, 278]]), SKIN2);
  add(both([[8 + lg * 2, 296], [18 + lg * 6, 306], [15 + lg * 3, 334], [9, 330]]), mus('legs'));
  if (has('sleeves')) add(both([[5, 276], [17 + lg * 3, 274], [17 + lg * 4, 298], [6, 298]]), '#1E1E24');
  add(both([[13, 352], [17, 372], [2, 377], [4, 352]]), has('shoes') ? '#EEEEF2' : '#4A3428', true);
  if (has('shoes')) add(both([[2, 373], [17, 370], [17, 377], [2, 379]]), accent);
  add([sym([[7 + bk * 2, 54], [9 + bk * 4, 64], [20 + bk * 8, 70], [29 + s * 4 + bk * 5, 78], [28 + bk * 8 + ch * 3, 100], [25 + bk * 7, 126], [20 + co * 2 + bk * 2, 156], [23 + lg * 2, 180], [22 + lg * 4, 198], [3, 206]])], SKIN, true);
  add(both([[23 + bk * 6, 100], [28 + bk * 9 + ch * 2, 104], [25 + bk * 8, 130], [20 + bk * 3, 142]]), mus('back'));
  add(both([[8 + bk * 3, 62], [20 + bk * 9, 70], [12 + bk * 4, 74]]), mus('back'));
  if (co > 0.2) {
    add([box(109, 120, 118, 133), box(122, 120, 131, 133), box(109, 137, 118, 149), box(122, 137, 131, 149)], mus('core'));
    if (co > 0.5) add([box(110, 153, 118, 163), box(122, 153, 130, 163)], mus('core'));
  }
  add(both([[2, 80], [13 + ch * 6 + bk * 2, 76], [24 + ch * 6 + bk * 4, 84], [25 + ch * 7 + bk * 4, 98], [16 + ch * 5, 104 + ch * 6], [3, 104]]), mus('chest'));
  add([sym([[21 + co * 2 + bk * 2, 166], [24 + lg * 2, 182], [25 + lg * 9, 222], [24 + lg * 8, 240], [5, 240], [2, 216]])], stage >= 4 ? '#B8901E' : '#2D3A8C', true);
  add([sym([[21 + co * 2 + bk * 2, 166], [22 + co * 2 + bk * 2, 172], [0.5, 172]])], accent);
  if (has('belt')) {
    const w = 22 + co * 2 + bk * 2;
    add([sym([[w, 154], [w + 1.5, 176]])], '#5A3A22', true);
    add([box(113, 157, 127, 173)], '#C9CDD6');
    add([box(116.5, 160, 123.5, 170)], '#5A3A22');
  }
  add(both([[24 + bk * 6, 72], [32 + s * 8 + A, 74], [39 + s * 12 + A, 88], [40 + s * 8 + ar * 7 + A, 110], [38 + ar * 5 + A, 132], [39 + ar * 6 + A, 150], [37 + ar * 3 + A, 176], [38 + A, 190], [33 + A, 197], [30 + A, 187], [31 + ar * 2 + A, 170], [30 + ar * 3 + A, 148], [30 + A, 132], [29 + ar * 3 + A, 112], [27 + bk * 6, 96]]), SKIN, true);
  add(both([[32 + A, 104], [39 + s * 4 + ar * 7 + A, 110], [37 + ar * 5 + A, 129], [32 + A, 128]]), mus('arms'));
  add(both([[33 + A, 138], [38 + ar * 6 + A, 146], [36 + ar * 3 + A, 166], [32 + ar * 2 + A, 160]]), mus('arms'));
  add(both([[28 + s * 3 + A * 0.5, 73], [37 + s * 11 + A, 84], [38 + s * 10 + A, 104], [32 + A, 100], [27 + A * 0.6, 84]]), mus('shoulders'));
  if (has('straps')) add(both([[31 + ar * 2 + A, 168], [37.5 + ar * 3 + A, 170], [37.5 + ar * 3 + A, 178], [31 + ar * 2 + A, 176]]), '#E0443E');
  add(both([[33 + A, 180], [40 + A, 184], [39 + A, 194], [33 + A, 195]]), has('gloves') ? '#1E1E24' : SKIN, true);
  add([sym([[6 + bk * 2, 44], [7 + bk * 3, 60], [9 + bk * 5, 68]])], SKIN, true);
  add([box(112, 50, 128, 57)], SKIN2);
  add(both([[13, 25], [17, 27], [16.5, 36], [13, 36]]), SKIN, true);
  add(both([[14, 28], [15.5, 29], [15, 34], [14, 33]]), SKIN3);
  add([[[120, 8], ...R([[10, 11], [14, 24], [13.5, 36], [10, 46], [5, 52]]), [120, 53.5], ...M([[5, 52], [10, 46], [13.5, 36], [14, 24], [10, 11]])]], SKIN, true);
  add([R([[10, 33], [13.5, 30], [13, 38], [9.5, 47], [6, 50], [8, 44]])], SKIN2);
  add([[[120, -1], ...R([[6, 1], [9, -3], [11, 4], [16, 8], [15.5, 22], [13.5, 17], [8, 13]]), [120, 12], ...M([[8, 13], [13.5, 17], [15.5, 22], [16, 8], [11, 4], [9, -3], [6, 1]])]], HAIR, true);
  add([R([[1, 1], [7, 0], [8, 3], [2, 4]])], HAIR2);
  if (has('band')) add([sym([[14, 11], [15.5, 16.5]])], accent, true);
  add(both(stage >= 2 ? [[3, 22.5], [11, 20.5], [11, 23], [3, 25]] : [[3, 22], [11, 22], [11, 24], [3, 24]]), HAIR);
  add(both([[3.5, 28], [10.5, 27.5], [10.5, 32], [3.5, 32]]), '#F8F4EF');
  add(both([[5.5, 27.8], [9, 27.8], [9, 32], [5.5, 32]]), '#4A3022');
  add(both([[6.6, 28.8], [7.8, 28.8], [7.8, 30], [6.6, 30]]), '#FFFFFF');
  add([R([[0, 30], [2.5, 38], [3.5, 40.5], [0, 41.5]])], SKIN3);
  add([box(115, 44.5, 125, 46.3)], '#9E5537');
  add([box(116, 46.3, 124, 48)], '#C97B56');
  return layers;
}

function inside(x: number, y: number, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function tone(hex: string, k: number): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(k > 1 ? v + (255 - v) * (k - 1) : v * k))));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

function pixelate(layers: Layer[], cell: number): PixelRun[] {
  const X0 = 54, Y0 = -6;
  const COLS = Math.ceil(132 / cell), ROWS = Math.ceil(396 / cell);
  const grid: (string | null)[][] = [];
  for (let r = 0; r < ROWS; r++) {
    const row: (string | null)[] = [];
    for (let c = 0; c < COLS; c++) {
      const x = X0 + c * cell + cell / 2, y = Y0 + r * cell + cell / 2;
      let f: string | null = null;
      for (const l of layers) if (inside(x, y, l.poly)) f = l.color;
      row.push(f);
    }
    grid.push(row);
  }
  const at = (r: number, c: number) => (r >= 0 && r < ROWS && c >= 0 && c < COLS ? grid[r]![c]! : null);
  const runs: PixelRun[] = [];
  for (let r = 0; r < ROWS; r++) {
    const row: (string | null)[] = [];
    for (let c = 0; c < COLS; c++) {
      const f = grid[r]![c]!;
      if (!f) {
        row.push(at(r - 1, c) || at(r + 1, c) || at(r, c - 1) || at(r, c + 1) ? '#0A0608' : null);
        continue;
      }
      // 도트 음영: 오른쪽 가장자리 어둡게, 왼쪽 밝게, 아래 살짝 어둡게
      let col = f;
      if (!at(r, c + 1) || (cell >= 4 && !at(r, c + 2))) col = tone(f, 0.8);
      else if (!at(r, c - 1)) col = tone(f, 1.16);
      else if (!at(r + 1, c)) col = tone(f, 0.86);
      row.push(col);
    }
    let c = 0;
    while (c < COLS) {
      const f = row[c];
      if (!f) {
        c++;
        continue;
      }
      let e = c + 1;
      while (e < COLS && row[e] === f) e++;
      runs.push({ x: X0 + c * cell, y: Y0 + r * cell, w: (e - c) * cell + 0.05, h: cell + 0.05, f });
      c = e;
    }
  }
  return runs;
}

const rd = (n: number) => Math.round(n * 10) / 10;
const pt = (p: Pt) => `${rd(p[0])},${rd(p[1])}`;
/** 닫힌 Catmull-Rom 곡선 */
function curve(pts: Pt[]): string {
  const n = pts.length;
  let d = 'M' + pt(pts[0]!);
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]!, p1 = pts[i]!, p2 = pts[(i + 1) % n]!, p3 = pts[(i + 2) % n]!;
    d += ` C${pt([p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6])} ${pt([p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6])} ${pt(p2)}`;
  }
  return d + 'Z';
}

export function buildAvatar(level: Levels, pumped: BodyPart[], stage: number, accent: string): AvatarDrawing {
  const layers = layersFor(level, new Set(pumped), stage, accent);
  const cell = STAGES[stage]?.cell ?? null;
  if (cell) return { runs: pixelate(layers, cell), shapes: [] };
  return { runs: [], shapes: layers.map((l) => ({ d: curve(l.poly), f: l.color, outline: l.body })) };
}
