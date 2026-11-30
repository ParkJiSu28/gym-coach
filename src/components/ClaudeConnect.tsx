import { useEffect, useState } from 'react';
import { checkApiKey, coachErrorMessage, loadApiKey, saveApiKey } from '../ai/coach';
import { Button, Card } from './ui';

/** 저장된 Claude API 키 (설정에서 바뀌면 바로 반영) */
export function useApiKey(): string | null {
  const [key, setKey] = useState(loadApiKey);
  useEffect(() => {
    const on = () => setKey(loadApiKey());
    window.addEventListener('claude-key-changed', on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener('claude-key-changed', on);
      window.removeEventListener('storage', on);
    };
  }, []);
  return key;
}

/** Claude 연결(API 키) 설정 카드 */
export function ClaudeConnect() {
  const key = useApiKey();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState(false);

  async function save() {
    const k = draft.trim();
    if (!k) return;
    setBusy(true);
    setMsg(null);
    try {
      await checkApiKey(k);
      saveApiKey(k);
      setDraft('');
      setEditing(false);
    } catch (e) {
      setMsg({ ok: false, text: coachErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    if (!window.confirm('이 기기에서 Claude API 키를 지울까요?')) return;
    saveApiKey(null);
    setMsg(null);
  }

  if (key && !editing) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-800 bg-emerald-950/30 px-3 py-2 text-sm">
        <span className="text-emerald-300">● Claude 연결됨</span>
        <span className="flex gap-3">
          <button type="button" className="text-xs text-slate-400" onClick={() => setEditing(true)}>
            키 변경
          </button>
          <button type="button" className="text-xs text-rose-300" onClick={remove}>
            연결 해제
          </button>
        </span>
      </div>
    );
  }

  return (
    <Card title="Claude 코치 연결" className="border-sky-800">
      <p className="text-sm text-slate-300">Anthropic 콘솔(console.anthropic.com)에서 만든 API 키를 넣으면 앱이 Claude에게 바로 물어보고 답을 받아요.</p>
      <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-400">
        <li>키는 이 휴대폰에만 저장돼요 (GitHub·다른 곳에 올라가지 않음).</li>
        <li>쓴 만큼 콘솔 계정에 과금돼요. 운동 분석 1회 약 50~100원.</li>
        <li>다른 사람이 이 휴대폰으로 앱을 쓰면 키도 쓰일 수 있어요.</li>
      </ul>
      <input
        type="password"
        autoComplete="off"
        aria-label="Claude API 키"
        placeholder="sk-ant-..."
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className="mt-3 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base outline-none focus:border-emerald-500"
      />
      <div className="mt-2 flex gap-2">
        {key && (
          <Button variant="ghost" className="flex-1" onClick={() => setEditing(false)}>
            취소
          </Button>
        )}
        <Button className="flex-1" onClick={save} disabled={busy || !draft.trim()}>
          {busy ? '확인 중…' : '연결'}
        </Button>
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
          {msg.text}
        </p>
      )}
    </Card>
  );
}

/** Claude 답변 표시 (줄바꿈 유지) */
export function AiText({ text, className = '' }: { text: string; className?: string }) {
  return <div className={`text-sm leading-relaxed whitespace-pre-wrap text-slate-200 ${className}`}>{text}</div>;
}
