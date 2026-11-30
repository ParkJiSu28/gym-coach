/**
 * Claude API 키 금고: PIN 으로 암호화해서만 저장한다.
 * - PBKDF2(SHA-256, 60만 회) 로 PIN → AES-256-GCM 키, salt·iv 는 매번 무작위
 * - 저장소(localStorage)에는 암호문만 남고, 키 원문은 잠금 해제한 동안 메모리에만 있다
 * - GCM 인증 태그 덕분에 PIN 이 틀리거나 저장본이 변조되면 복호화가 실패한다
 */

export interface VaultBlob {
  v: 1;
  iter: number;
  salt: string;
  iv: string;
  ct: string;
}

export class VaultError extends Error {}

export const DEFAULT_ITER = 600_000;

const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(pin: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptKey(apiKey: string, pin: string, iter = DEFAULT_ITER): Promise<VaultBlob> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pin, salt, iter);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(normalizeApiKey(apiKey))));
  return { v: 1, iter, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

export async function decryptKey(blob: VaultBlob, pin: string): Promise<string> {
  try {
    const key = await deriveKey(pin, unb64(blob.salt), blob.iter);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) as BufferSource }, key, unb64(blob.ct) as BufferSource);
    return dec.decode(pt);
  } catch {
    throw new VaultError('PIN이 맞지 않아요.');
  }
}

export function isVaultBlob(v: unknown): v is VaultBlob {
  const b = v as VaultBlob | null;
  return !!b && b.v === 1 && typeof b.iter === 'number' && typeof b.salt === 'string' && typeof b.iv === 'string' && typeof b.ct === 'string';
}

/**
 * 휴대폰에서 복사·붙여넣기하며 섞이는 것 정리:
 * 공백·줄바꿈·보이지 않는 문자(zero-width, BOM, NBSP), 스마트 구두점으로 바뀐 대시(‐‑‒–—−), 앞뒤 따옴표
 */
export function normalizeApiKey(raw: string): string {
  return raw
    .replace(/[‐-―−﹘﹣－]/g, '-')
    .replace(/[\s ​-‍⁠﻿]/g, '')
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, '')
    .replace(/^sk-ant-/i, 'sk-ant-'); // 키보드 자동 대문자(Sk-ant-) 보정
}

/** Anthropic API 키 모양 (sk-ant- 로 시작, 영숫자·-·_ 만, 충분히 김) */
export function isValidApiKey(key: string): boolean {
  return /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(normalizeApiKey(key));
}

/** PIN: 숫자 6자리 이상, 같은 숫자 반복·연속 숫자(123456, 654321) 금지 */
export function validPin(pin: string): boolean {
  if (!/^\d{6,12}$/.test(pin)) return false;
  if (/^(\d)\1+$/.test(pin)) return false;
  const d = [...pin].map(Number);
  const step = d[1]! - d[0]!;
  if (Math.abs(step) === 1 && d.every((x, i) => i === 0 || x - d[i - 1]! === step)) return false;
  return true;
}

export function maskKey(key: string): string {
  return `sk-ant-…${key.trim().slice(-4)}`;
}
