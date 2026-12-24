import { lazy, Suspense, useEffect, useState } from 'react';
import { useOpenSession } from './data/hooks';
import { LogPage } from './pages/LogPage';
import { ProgramPage } from './pages/ProgramPage';
import { RecoveryPage } from './pages/RecoveryPage';
import { TodayPage } from './pages/TodayPage';
import { WeekPage } from './pages/WeekPage';

// 차트 라이브러리(recharts)가 커서 분석 탭은 지연 로드
const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })));
// 캐릭터 이미지(base64 임베드)가 커서 캐릭터 탭은 지연 로드
const CharacterPage = lazy(() => import('./pages/CharacterPage').then((m) => ({ default: m.CharacterPage })));

export type Tab = 'today' | 'log' | 'char' | 'recovery' | 'stats' | 'program' | 'week';

const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: '오늘' },
  { id: 'log', label: '기록' },
  { id: 'char', label: '캐릭터' },
  { id: 'week', label: '주간' },
  { id: 'recovery', label: '회복' },
  { id: 'stats', label: '분석' },
  { id: 'program', label: '루틴' },
];

function readHash(): Tab {
  const h = window.location.hash.replace('#', '') as Tab;
  return TABS.some((t) => t.id === h) ? h : 'today';
}

export default function App() {
  const [tab, setTab] = useState<Tab>(readHash);
  const open = useOpenSession();

  useEffect(() => {
    const onHash = () => setTab(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (t: Tab) => {
    if (t !== tab) window.location.hash = t;
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col">
      <main className="flex-1 px-4 pt-4 pb-28">
        {tab === 'today' && <TodayPage go={go} />}
        {tab === 'log' && <LogPage go={go} />}
        {tab === 'char' && (
          <Suspense fallback={<p className="text-sm text-slate-400">불러오는 중…</p>}>
            <CharacterPage />
          </Suspense>
        )}
        {tab === 'week' && <WeekPage />}
        {tab === 'recovery' && <RecoveryPage />}
        {tab === 'stats' && (
          <Suspense fallback={<p className="text-sm text-slate-400">불러오는 중…</p>}>
            <StatsPage />
          </Suspense>
        )}
        {tab === 'program' && <ProgramPage />}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-800 bg-slate-950/95 backdrop-blur" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <ul className="mx-auto grid max-w-xl grid-cols-7">
          {TABS.map((t) => {
            const on = tab === t.id;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => go(t.id)}
                  aria-current={on ? 'page' : undefined}
                  className={`relative flex min-h-[56px] w-full flex-col items-center justify-center gap-1.5 text-[12px] font-bold ${on ? 'text-slate-100' : 'text-slate-500'}`}
                >
                  {t.label}
                  <span className={`h-[5px] w-[5px] rounded-full ${on ? 'bg-emerald-300' : 'bg-transparent'}`} aria-hidden />
                  {t.id === 'log' && open && <span className="absolute top-2 right-[18%] h-2 w-2 rounded-full bg-amber-400" aria-label="진행 중인 운동" />}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
