import { describe, expect, it } from 'vitest';
import { decryptKey, encryptKey, isValidApiKey, maskKey, normalizeApiKey, validPin, VaultError } from './keyVault';

const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';

describe('API 키 암호화 보관', () => {
  it('PIN 으로 암호화하면 저장본에 키 원문이 없고, 같은 PIN 으로만 복호화', async () => {
    const blob = await encryptKey(KEY, '482913', 1000);
    expect(JSON.stringify(blob)).not.toContain('sk-ant');
    expect(await decryptKey(blob, '482913')).toBe(KEY);
    await expect(decryptKey(blob, '000000')).rejects.toBeInstanceOf(VaultError);
  });
  it('같은 키·PIN 이어도 매번 다른 저장본 (salt·iv 무작위)', async () => {
    const a = await encryptKey(KEY, '482913', 1000);
    const b = await encryptKey(KEY, '482913', 1000);
    expect(a.ct).not.toBe(b.ct);
    expect(a.salt).not.toBe(b.salt);
  });
  it('저장본이 변조되면 복호화 거부', async () => {
    const blob = await encryptKey(KEY, '482913', 1000);
    const bad = { ...blob, ct: blob.ct.slice(0, -4) + (blob.ct.endsWith('AAAA') ? 'BBBB' : 'AAAA') };
    await expect(decryptKey(bad, '482913')).rejects.toBeInstanceOf(VaultError);
  });
  it('기본 반복 횟수는 60만 회 이상', async () => {
    const blob = await encryptKey(KEY, '482913');
    expect(blob.iter).toBeGreaterThanOrEqual(600_000);
  }, 20_000);
});

describe('입력 검사', () => {
  it('API 키 형식', () => {
    expect(isValidApiKey(KEY)).toBe(true);
    expect(isValidApiKey('  ' + KEY + ' ')).toBe(true);
    expect(isValidApiKey('sk-proj-123')).toBe(false);
    expect(isValidApiKey('sk-ant-짧음')).toBe(false);
  });
  it('PIN 은 6자리 이상 숫자, 같은 숫자 반복·연속 숫자는 거부', () => {
    expect(validPin('482913')).toBe(true);
    expect(validPin('12345')).toBe(false);
    expect(validPin('111111')).toBe(false);
    expect(validPin('123456')).toBe(false);
    expect(validPin('654321')).toBe(false);
    expect(validPin('48a913')).toBe(false);
  });
  it('휴대폰 복사로 섞인 보이지 않는 문자·줄바꿈·바뀐 대시·따옴표를 정리', () => {
    const messy = `"sk‑ant–api03-abc​defghij\nklmnop qrstuv wxyz0123456789"`;
    expect(normalizeApiKey(messy)).toBe(KEY);
    expect(isValidApiKey(messy)).toBe(true);
    expect(normalizeApiKey(`﻿${KEY}\r\n`)).toBe(KEY);
    expect(normalizeApiKey(`Sk-ant-${KEY.slice(7)}`)).toBe(KEY);
  });
  it('화면에는 끝 4자리만', () => {
    expect(maskKey(KEY)).toBe('sk-ant-…6789');
  });
});
