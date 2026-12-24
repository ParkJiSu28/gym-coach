import { useEffect, useMemo, useState } from 'react';
import { useAllSets, useAnalysisNow } from '../data/hooks';
import { avatarGrowth, BODY_PARTS, GEAR, PART_LABEL, PART_STAT, STAGES } from '../engine/avatar';
import { characterImage, findOutfit, GENDERS, OUTFITS, stageImage, type Gender } from '../engine/outfits';

const ACCENT = '#c6ff3d';
const GOLD = '#e3b341';
const LOCK = 'M7 11V8a5 5 0 0 1 10 0v3 M5 11h14v10H5z';
const SEEN_KEY = 'gym.characterStage';
const GENDER_KEY = 'gym.characterGender';
const OUTFIT_KEY = 'gym.characterOutfit';

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 저장 못 해도 화면은 정상 */
  }
}

function readSeen(): number | null {
  const v = readStored(SEEN_KEY);
  return v === null ? null : Number(v);
}

/** 하나만 고르는 버튼 줄 (성별·의상) */
function Choice({ label, options, value, onChange }: { label: string; options: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <span className="shrink-0 text-xs font-bold text-slate-400">{label}</span>
      <div className="flex flex-1 gap-1.5 overflow-x-auto">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={o.id === value}
            onClick={() => onChange(o.id)}
            className={`min-h-11 flex-1 rounded-lg border-2 px-3 text-sm font-bold whitespace-nowrap ${o.id === value ? 'border-emerald-300 bg-emerald-950 text-emerald-300' : 'border-slate-700 bg-slate-900 text-slate-400'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 캐릭터 탭: 운동 기록으로 자라는 내 캐릭터 */
export function CharacterPage() {
  const sets = useAllSets();
  const now = useAnalysisNow(sets);
  const g = useMemo(() => avatarGrowth(sets, now), [sets, now]);
  const [gender, setGender] = useState<Gender>(() => (readStored(GENDER_KEY) === 'female' ? 'female' : 'male'));
  const [outfit, setOutfit] = useState(() => findOutfit(readStored(OUTFIT_KEY)));
  // 의상 이미지를 못 불러오면 기본 단계 이미지로
  const [failed, setFailed] = useState<string | null>(null);
  const wanted = characterImage(outfit, gender, g.stage);
  const image = wanted === failed ? stageImage(gender, g.stage) : wanted;
  const pumping = g.pumped.length > 0;
  const stage = STAGES[g.stage]!;
  const next = STAGES[g.stage + 1];
  const nextGear = GEAR.filter((x) => x.at === g.stage + 1).map((x) => x.name);
  const frame = g.stage >= 4 ? GOLD : g.stage >= 3 ? ACCENT : '#4a4a55';
  const lv = Math.floor(g.avg * 50) + 1;
  const total = Math.round(BODY_PARTS.reduce((a, p) => a + g.sets[p], 0));

  // 지난번 본 단계보다 올랐으면 전직 알림 한 번
  const [changed, setChanged] = useState<number | null>(null);
  useEffect(() => {
    if (sets.length === 0) return;
    const seen = readSeen();
    if (seen !== null && g.stage > seen) setChanged(g.stage);
    writeStored(SEEN_KEY, String(g.stage));
  }, [g.stage, sets.length]);
  const unlockedNow = changed !== null ? GEAR.filter((x) => x.at === changed).map((x) => x.name) : [];

  return (
    <div className="space-y-3">
      <header className="flex items-center justify-between">
        <div>
          <p className="font-pixel text-[10px] text-emerald-300">CHARACTER</p>
          <h1 className="font-display mt-1 text-3xl leading-none">{stage.name}</h1>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300">{stage.job}</span>
          <span className="font-pixel text-xs">LV.{lv}</span>
        </div>
      </header>

      <Choice
        label="캐릭터 선택"
        options={GENDERS}
        value={gender}
        onChange={(id) => {
          setGender(id as Gender);
          writeStored(GENDER_KEY, id);
        }}
      />
      {OUTFITS.length > 1 && (
        <Choice
          label="의상"
          options={OUTFITS.map((o) => ({ id: o.id, label: o.brand ? `${o.brand} ${o.name}` : o.name }))}
          value={outfit.id}
          onChange={(id) => {
            setOutfit(findOutfit(id));
            writeStored(OUTFIT_KEY, id);
          }}
        />
      )}

      <section className="relative h-[430px] overflow-hidden rounded-2xl border-2 border-[#2e2e38] bg-[#15151c]" aria-label="캐릭터">
        <div className="absolute inset-x-0 bottom-0 h-[58px] border-t-4 border-[#2a2a36] bg-[#1e1e28]" aria-hidden />
        <div className="absolute bottom-[30px] left-1/2 w-[230px] -translate-x-1/2 rounded-[50%]" style={{ height: g.stage >= 4 ? 260 : 40, background: g.stage >= 4 ? `${GOLD}33` : `${ACCENT}33` }} aria-hidden />
        <div className="anim-twinkle absolute top-[60px] right-[40px] h-1.5 w-1.5 bg-emerald-300" aria-hidden />
        <div className="anim-twinkle absolute top-[120px] right-[150px] h-1 w-1 bg-slate-100" style={{ animationDelay: '.7s' }} aria-hidden />

        <div className="absolute top-3 left-3 flex flex-col items-start gap-1.5">
          <span className="font-pixel border bg-slate-950 px-1.5 py-1 text-[8px]" style={{ borderColor: frame, color: frame }}>
            GFX {stage.gfx}
          </span>
        </div>

        {/* 이미지에 배경이 있어 카드로 보여준다. 펌핑 부위가 있으면 카드 둘레에 라임 오라 */}
        <div className="absolute inset-x-0 bottom-[60px] flex justify-center">
          <img
            src={image.startsWith('data:') ? image : import.meta.env.BASE_URL + image}
            width={143}
            height={340}
            alt={`캐릭터 전신, ${stage.job} ${stage.name}${pumping ? `, 펌핑 부위 ${g.pumped.map((p) => PART_LABEL[p]).join('·')}` : ''}`}
            onError={() => setFailed(wanted)}
            className="anim-bob h-[340px] w-[143px] rounded-lg object-cover"
            style={{ border: `3px solid ${pumping ? ACCENT : frame}`, boxShadow: pumping ? `0 0 14px 3px ${ACCENT}cc, 0 0 44px 14px ${ACCENT}66` : '0 0 0 2px #0b0b0d' }}
          />
        </div>

        {changed !== null && (
          <button type="button" onClick={() => setChanged(null)} className="absolute top-2.5 right-2.5 left-[126px] rounded-lg border-2 border-emerald-300 bg-slate-950/95 px-2.5 py-2 text-left">
            <span className="font-pixel block text-[8px] text-emerald-300">CLASS CHANGE!</span>
            <span className="text-xs leading-snug">
              {STAGES[changed]!.job} {STAGES[changed]!.name}
              {unlockedNow.length ? ` — ${unlockedNow.join(', ')} 해금` : ''}, 그래픽 {STAGES[changed]!.gfx}
            </span>
          </button>
        )}

        <div className="absolute inset-x-3 bottom-2.5 space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="font-pixel text-[9px] text-emerald-300">EXP</span>
            <span className="text-slate-300">
              다음 전직 <b className="text-slate-100">{next ? next.name : '만렙'}</b> · {g.stagePct}%
            </span>
          </div>
          <div className="h-2.5 border-2 border-[#3a3a42] bg-slate-950" role="progressbar" aria-valuenow={g.stagePct} aria-valuemin={0} aria-valuemax={100} aria-label="다음 전직까지">
            <div className="h-1.5 bg-emerald-300" style={{ width: `${g.stagePct}%` }} />
          </div>
        </div>
      </section>

      <section>
        <div className="mb-1.5 flex items-baseline justify-between">
          <h2 className="text-sm font-black">장비</h2>
          <span className="text-[11px] text-slate-400">
            다음 보상 <b className="text-emerald-300">{next ? [...nextGear, `그래픽 ${next.gfx}`].join(' · ') : '모든 장비 해금'}</b>
          </span>
        </div>
        <ul className="grid grid-cols-6 gap-1.5">
          {GEAR.map((e) => {
            const on = e.at <= g.stage;
            return (
              <li key={e.id} className="flex flex-col items-center gap-0.5 rounded-lg border-2 px-0.5 pt-1.5 pb-1" style={{ background: on ? '#16180f' : '#111114', borderColor: on ? ACCENT : '#26262b' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={on ? ACCENT : '#6b6b73'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={on ? e.icon : LOCK} />
                </svg>
                <span className={`text-center text-[9.5px] leading-tight font-bold ${on ? 'text-slate-100' : 'text-slate-500'}`}>{e.name}</span>
                <span className={`text-[9px] ${on ? 'text-emerald-300' : 'text-slate-500'}`}>{on ? '장착' : STAGES[e.at]!.job}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <p className="flex items-center gap-2.5 rounded-xl border-2 border-[#3d2a18] bg-[#1a140f] px-3 py-2.5">
        <span className="font-pixel shrink-0 text-[9px] text-amber-400">QUEST</span>
        <span className="text-[13px] leading-snug text-amber-200">
          {next ? `${PART_LABEL[g.weakest]} 운동을 더 해 주세요 — 가장 약한 부위예요. 채우면 전직이 빨라져요.` : '진 각성 완료. 지금 몸을 지키는 게 다음 퀘스트.'}
        </span>
      </p>

      <ul className="grid grid-cols-2 gap-1.5">
        {BODY_PARTS.map((p) => {
          const v = g.level[p];
          const pump = g.pumped.includes(p);
          return (
            <li key={p} className="rounded-lg border-2 border-slate-800 bg-slate-900 px-2.5 py-2">
              <div className="flex items-baseline justify-between">
                <span className="text-[13px] font-bold">
                  {PART_LABEL[p]} <span className="font-pixel text-[7px] text-slate-400">{PART_STAT[p]}</span>
                  {pump && <span className="ml-1 text-[10px] text-emerald-300">펌핑</span>}
                </span>
                <span className={`font-num text-[13px] font-bold ${pump ? 'text-emerald-300' : 'text-slate-300'}`}>Lv.{Math.floor(v * 50) + 1}</span>
              </div>
              <div className="mt-1 h-1.5 border border-[#3a3a42] bg-slate-950">
                <div className="h-1" style={{ width: `${Math.round(v * 100)}%`, background: v < 0.3 ? '#ff8a3d' : ACCENT }} />
              </div>
              <p className="mt-1 text-[10px] text-slate-500 tabular-nums">누적 {Math.round(g.sets[p])}세트</p>
            </li>
          );
        })}
      </ul>
      <p className="text-center text-[11px] text-slate-500">
        누적 유효 세트 {total} · 워밍업·RIR 5 이상은 안 세요 · 라임색 = 최근 3일 펌핑 부위
      </p>
    </div>
  );
}
