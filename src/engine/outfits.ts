/**
 * 캐릭터 이미지·의상.
 * - 기본 의상은 단계 이미지 자체 — characterImages.ts 에 base64 data URI 로 임베드돼 있다
 *   (GitHub 커넥터가 바이너리 푸시를 지원하지 않아 public 경로 대신 임베드)
 * - 다른 의상은 단계별 이미지를 갖고, 없는 단계는 기본 단계 이미지로 폴백.
 *   의상 이미지 값은 data URI 거나 public 기준 상대 경로(화면에서 BASE_URL 을 앞에 붙인다)
 */
import { CHARACTER_IMAGES } from './characterImages';

export type Gender = 'male' | 'female';
export const GENDERS: { id: Gender; label: string }[] = [
  { id: 'male', label: '남자' },
  { id: 'female', label: '여자' },
];

export interface Outfit {
  id: string;
  name: string;
  /** 제휴 브랜드 이름 */
  brand?: string;
  /** STAGES 인덱스(0~4) → data URI 또는 이미지 경로. '{gender}' 는 male/female 로 바뀐다 */
  imageByStage?: Partial<Record<number, string>>;
}

export const DEFAULT_OUTFIT: Outfit = { id: 'default', name: '기본' };
/** 고를 수 있는 의상. 의상을 추가하면 캐릭터 탭에 선택 버튼이 나타난다 */
export const OUTFITS: Outfit[] = [DEFAULT_OUTFIT];

/** 저장된 id 가 목록에 없으면 기본 의상 */
export function findOutfit(id: string | null): Outfit {
  return OUTFITS.find((o) => o.id === id) ?? DEFAULT_OUTFIT;
}

export function stageImage(gender: Gender, stage: number): string {
  return CHARACTER_IMAGES[`${gender}-${stage + 1}`] ?? '';
}

export function characterImage(outfit: Outfit, gender: Gender, stage: number): string {
  return outfit.imageByStage?.[stage]?.replaceAll('{gender}', gender) ?? stageImage(gender, stage);
}
