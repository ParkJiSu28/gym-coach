import { describe, expect, it } from 'vitest';
import { CHARACTER_IMAGES } from './characterImages';
import { characterImage, DEFAULT_OUTFIT, findOutfit, stageImage, type Outfit } from './outfits';

describe('캐릭터 의상', () => {
  it('기본 의상은 임베드된 단계 이미지(data URI)를 쓴다', () => {
    expect(characterImage(DEFAULT_OUTFIT, 'male', 0)).toBe(CHARACTER_IMAGES['male-1']);
    expect(characterImage(DEFAULT_OUTFIT, 'female', 4)).toBe(CHARACTER_IMAGES['female-5']);
    expect(stageImage('male', 2)).toMatch(/^data:image\/webp;base64,/);
  });

  it('남/녀 5단계 이미지가 모두 임베드돼 있다', () => {
    for (const gender of ['male', 'female'] as const) {
      for (let stage = 0; stage < 5; stage++) {
        expect(stageImage(gender, stage)).toMatch(/^data:image\/webp;base64,.+/);
      }
    }
  });

  it('의상 이미지를 우선 쓰고, 없는 단계는 기본 이미지로 폴백한다', () => {
    const o: Outfit = { id: 'x', name: 'x', imageByStage: { 2: 'characters/outfits/x/{gender}-3.webp' } };
    expect(characterImage(o, 'female', 2)).toBe('characters/outfits/x/female-3.webp');
    expect(characterImage(o, 'female', 1)).toBe(CHARACTER_IMAGES['female-2']);
  });

  it('모르는 의상 id 는 기본 의상', () => {
    expect(findOutfit('gone')).toBe(DEFAULT_OUTFIT);
    expect(findOutfit(null)).toBe(DEFAULT_OUTFIT);
  });
});
