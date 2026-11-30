import { useEffect, useState } from 'react';
import { checkApiKey, coachErrorMessage, forgetKey, getKey, keyState, lockKey, migrateLegacyKey, storeKey, unlockKey, type KeyState } from '../ai/coach';
import { isValidApiKey, maskKey, normalizeApiKey, validPin } from '../ai/keyVault';
import { Button, Card } from './ui';

function useKeyState(): { state: KeyState; key: string | null } {
  const read = () => ({ state: keyState(), key: getKey() });
  const [v, setV] = useState(read);
  useEffect(() => {
    const on = () => setV(read());
    window.addEventListener('claude-key-changed', on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener('claude-key-changed', on);
      window.removeEventListener('storage', on);
    };
  }, []);
  return v;
}

/** 잠금 해제된 Claude API 키 (없거나 잠겨 있으면 null) */
export function useApiKey(): string | null {
  return useKeyState().key;
}

/** 키가 왜 안 맞는지 구체적으로 (키 내용은 보여주지 않음) */
function keyHint(k: string): string {
  if (!k.startsWith('sk-ant-')) return `"sk-ant-"로 시작해야 하는데 지금은 "${k.slice(0, 7)}"로 시작해요. 키 전체를 다시 복사해 붙여넣어 주세요.`;
  const bad = [...new Set(k.slice(7).replace(/[A-Za-z0-9_-]/g, ''))];
  if (bad.length) return `키에 들어갈 수 없는 문자(${bad.join(' ')})가 섞여 있어요. 키를 다시 복사해 붙여넣어 주세요.`;
  return `키가 너무 짧아요 (${k.length}자). 일부만 복사된 것 같아요. 콘솔에서 키 전체를 복사해 주세요.`;
}

const inputCls = 'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base outline-none focus:border-emerald-500';

function PinInput({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <input
      type="password"
      inputMode="numeric"
      autoComplete="off"
      aria-label={label}
      placeholder={label}
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 12))}
      className={`${inputCls} tracking-widest`}
    />
  );
}

/** Claude 연결: 키 등록(PIN 으로 암호화) · 잠금 해제 · 잠그기 · 삭제 */
export function ClaudeConnect() {
  const { state, key } = useKeyState();
  const [apiKey, setApiKey] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);

  const reset = () => {
    setApiKey('');
    setPin('');
    setPin2('');
    setErr(null);
  };

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      reset();
      setChanging(false);
    } catch (e) {
      setErr(coachErrorMessage(e));
      setPin('');
      setPin2('');
    } finally {
      setBusy(false);
    }
  }

  function forget() {
    if (!window.confirm('이 기기에서 Claude API 키를 완전히 지울까요? (운동 기록은 그대로)')) return;
    forgetKey();
    reset();
  }

  const pinProblem = pin && !validPin(pin) ? 'PIN은 숫자 6자리 이상, 같은 숫자 반복(111111)이나 연속 숫자(123456)는 안 돼요.' : pin2 && pin !== pin2 ? 'PIN이 서로 달라요.' : null;
  const errorLine = (err || pinProblem) && (
    <p role="alert" className="mt-2 text-sm text-rose-300">
      {err ?? pinProblem}
    </p>
  );

  if (state === 'unlocked' && !changing) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-800 bg-emerald-950/30 px-3 py-2 text-sm">
        <span className="text-emerald-300">● Claude 연결됨 {key && <span className="text-xs text-slate-400">({maskKey(key)})</span>}</span>
        <span className="flex gap-3">
          <button type="button" className="text-xs text-slate-300" onClick={lockKey}>
            잠그기
          </button>
          <button type="button" className="text-xs text-slate-400" onClick={() => setChanging(true)}>
            키 변경
          </button>
          <button type="button" className="text-xs text-rose-300" onClick={forget}>
            삭제
          </button>
        </span>
      </div>
    );
  }

  if (state === 'locked' && !changing) {
    return (
      <Card title="🔒 Claude 잠김" className="border-sky-800">
        <p className="text-sm text-slate-400">키는 암호화돼 있어요. PIN을 넣으면 앱을 닫을 때까지 쓸 수 있어요.</p>
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => unlockKey(pin));
          }}
        >
          <PinInput label="PIN" value={pin} onChange={setPin} />
          <Button type="submit" disabled={busy || pin.length < 6}>
            {busy ? '…' : '열기'}
          </Button>
        </form>
        {err && (
          <p role="alert" className="mt-2 text-sm text-rose-300">
            {err}
          </p>
        )}
        <button type="button" className="mt-2 text-xs text-slate-500" onClick={forget}>
          PIN을 잊었어요 (키 삭제 후 다시 등록)
        </button>
      </Card>
    );
  }

  if (state === 'legacy' && !changing) {
    return (
      <Card title="🔐 키를 PIN으로 잠가 주세요" className="border-amber-700">
        <p className="text-sm text-slate-300">이전 버전에서 저장한 키가 암호화 없이 남아 있어요. PIN을 정하면 암호화해서 다시 저장하고 원래 것은 지워요.</p>
        <div className="mt-2 space-y-2">
          <PinInput label="새 PIN (숫자 6자리 이상)" value={pin} onChange={setPin} />
          <PinInput label="PIN 한 번 더" value={pin2} onChange={setPin2} />
        </div>
        {errorLine}
        <Button className="mt-2 w-full" disabled={busy || !validPin(pin) || pin !== pin2} onClick={() => act(() => migrateLegacyKey(pin))}>
          {busy ? '암호화 중…' : 'PIN으로 잠그기'}
        </Button>
        <button type="button" className="mt-2 text-xs text-slate-500" onClick={forget}>
          대신 키 삭제
        </button>
      </Card>
    );
  }

  return (
    <Card title="Claude 코치 연결" className="border-sky-800">
      <p className="text-sm text-slate-300">Anthropic 콘솔(console.anthropic.com)에서 만든 API 키를 넣으면 앱이 Claude에게 바로 물어보고 답을 받아요.</p>
      <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-400">
        <li>키는 PIN으로 암호화해서 이 휴대폰에만 저장돼요. 원문은 어디에도 저장되지 않아요.</li>
        <li>앱을 닫거나 15분 넘게 다른 앱에 있으면 잠기고, PIN으로 다시 열어요.</li>
        <li>앱은 Anthropic(api.anthropic.com) 말고 다른 곳으로는 키를 보낼 수 없게 막혀 있어요.</li>
        <li>콘솔에서 월 사용 한도를 꼭 걸어 두세요. 쓴 만큼 과금돼요 (운동 분석 1회 약 50~100원).</li>
      </ul>
      <div className="mt-3 space-y-2">
        <input type="password" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-label="Claude API 키" placeholder="sk-ant-..." value={apiKey} onChange={(e) => setApiKey(e.target.value)} className={inputCls} />
        <PinInput label="PIN 정하기 (숫자 6자리 이상)" value={pin} onChange={setPin} />
        <PinInput label="PIN 한 번 더" value={pin2} onChange={setPin2} />
      </div>
      {apiKey && !isValidApiKey(apiKey) && <p className="mt-2 text-sm text-amber-300">{keyHint(normalizeApiKey(apiKey))}</p>}
      {errorLine}
      <div className="mt-2 flex gap-2">
        {changing && (
          <Button
            variant="ghost"
            className="flex-1"
            onClick={() => {
              reset();
              setChanging(false);
            }}
          >
            취소
          </Button>
        )}
        <Button
          className="flex-1"
          disabled={busy || !isValidApiKey(apiKey) || !validPin(pin) || pin !== pin2}
          onClick={() =>
            act(async () => {
              await checkApiKey(normalizeApiKey(apiKey));
              await storeKey(apiKey, pin);
            })
          }
        >
          {busy ? '확인 중…' : '연결하고 잠그기'}
        </Button>
      </div>
    </Card>
  );
}

/** Claude 답변 표시 (줄바꿈 유지, HTML 로 해석하지 않음) */
export function AiText({ text, className = '' }: { text: string; className?: string }) {
  return <div className={`text-sm leading-relaxed whitespace-pre-wrap text-slate-200 ${className}`}>{text}</div>;
}
