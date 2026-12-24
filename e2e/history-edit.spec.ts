import { expect, test, type Page } from '@playwright/test';

const BENCH = '바벨 벤치프레스';
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
const card = (page: Page, heading: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: heading }) });
const weight = (page: Page) => card(page, BENCH).getByRole('spinbutton', { name: '무게' });
const reps = (page: Page) => card(page, BENCH).getByRole('spinbutton', { name: '반복' });

async function startFree(page: Page) {
  await page.goto('/#today');
  await page.getByRole('button', { name: '루틴 없이 자유 운동 시작' }).click();
  await page.getByRole('button', { name: '+ 운동 추가' }).click();
  await page.getByPlaceholder('운동 이름 검색').fill(BENCH);
  await card(page, '운동 추가').getByRole('listitem').filter({ hasText: BENCH }).first().getByRole('button').click();
}

async function log(page: Page, kg: number, n: number, kind?: '워밍업' | '드랍') {
  await weight(page).fill(String(kg));
  await reps(page).fill(String(n));
  if (kind) await card(page, BENCH).getByRole('checkbox', { name: kind }).check();
  await card(page, BENCH).getByRole('button', { name: /세트 완료/ }).click();
  await expect(card(page, BENCH).getByText(`${kg}kg × ${n} RIR`)).toBeVisible();
}

async function finish(page: Page) {
  await page.getByRole('button', { name: '운동 종료' }).click();
  await page.getByRole('button', { name: '종료하고 저장' }).click();
}

/** 앱 DB 에 끝난 운동을 직접 넣는다: 하루에 하나, i 번째는 i+1 일 전 · (100+i)kg × 5 */
async function seedSessions(page: Page, count: number, manual: boolean) {
  await page.goto('/#stats');
  await expect(page.getByText('완료된 운동이 없습니다.')).toBeVisible();
  await page.evaluate(
    async ({ count, manual }) => {
      const database = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open('gym-coach');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = database.transaction(['sessions', 'sets'], 'readwrite');
      const noon = new Date().setHours(12, 0, 0, 0);
      for (let i = 0; i < count; i++) {
        const t = noon - (i + 1) * 86_400_000;
        tx.objectStore('sessions').add({ id: i + 1, startedAt: t, endedAt: t + 1_800_000, ...(manual ? { manual: true } : {}) });
        for (let k = 0; k < 2; k++) tx.objectStore('sets').add({ sessionId: i + 1, exerciseId: 'bench_press', order: k, weight: 100 + i, reps: 5 + k, rir: 2, completedAt: t + k * 180_000 });
      }
      await new Promise<void>((res, rej) => {
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      database.close();
    },
    { count, manual },
  );
  await page.reload();
}

test.describe('지난 운동 확인·정정', () => {
  test('30건보다 오래된 기록도 더 보기로 열어 세트를 수정·삭제·되돌릴 수 있다', async ({ page }) => {
    await seedSessions(page, 35, false);
    const history = card(page, '운동 이력');
    const rows = history.locator('button[aria-expanded]');
    await expect(rows).toHaveCount(30);
    await history.getByRole('button', { name: /더 보기 \(5건 남음\)/ }).click();
    await expect(rows).toHaveCount(35);

    await rows.last().click();
    await history.getByRole('button', { name: '1세트 수정' }).click();
    await history.getByRole('spinbutton', { name: '수정 반복' }).fill('9');
    await history.getByRole('button', { name: '수정 저장' }).click();
    await expect(history.getByText('134kg × 9')).toBeVisible();

    await history.getByRole('button', { name: '2세트 삭제' }).click();
    await expect(history.getByText('134kg × 6')).toHaveCount(0);
    await page.getByRole('button', { name: '되돌리기' }).click();
    await expect(history.getByText('134kg × 6')).toBeVisible();

    // 되돌리지 않고 화면을 떠나면 삭제가 확정된다
    await history.getByRole('button', { name: '2세트 삭제' }).click();
    await nav(page, '오늘');
    await nav(page, '분석');
    await history.getByRole('button', { name: /더 보기/ }).click();
    await rows.last().click();
    await expect(history.getByText('134kg × 9')).toBeVisible();
    await expect(history.getByText('134kg × 6')).toHaveCount(0);
  });

  test('직접 입력한 운동에는 세트를 추가할 수 있다', async ({ page }) => {
    await seedSessions(page, 1, true);
    const history = card(page, '운동 이력');
    await history.locator('button[aria-expanded]').click();
    await history.getByRole('button', { name: '세트 추가' }).click();
    await history.getByRole('spinbutton', { name: '추가 무게' }).fill('90');
    await history.getByRole('spinbutton', { name: '추가 반복' }).fill('12');
    await history.getByRole('button', { name: '추가 저장' }).click();
    await expect(history.getByText('90kg × 12')).toBeVisible();
    await expect(history.locator('button[aria-expanded]')).toHaveCount(1);
    await expect(history.getByText(/· 3세트/)).toBeVisible();
  });

  test('마지막 세트를 지우면 확인 후 기록 전체를 지운다', async ({ page }) => {
    await seedSessions(page, 1, false);
    const history = card(page, '운동 이력');
    await history.locator('button[aria-expanded]').click();
    await history.getByRole('button', { name: '2세트 삭제' }).click();
    page.once('dialog', (d) => d.accept());
    await history.getByRole('button', { name: '1세트 삭제' }).click();
    await expect(history.getByText('완료된 운동이 없습니다.')).toBeVisible();
  });
});

test.describe('운동 중 입력·정정', () => {
  test('루틴이 없어도 오늘 탭에서 바로 자유 운동을 시작한다', async ({ page }) => {
    await page.goto('/#today');
    const start = page.getByRole('button', { name: '루틴 없이 자유 운동 시작' });
    await expect(start).toBeInViewport();
    await start.click();
    await expect(page.getByRole('heading', { name: '자유 운동' })).toBeVisible();
  });

  test('워밍업·드랍 무게가 다음 작업 세트 입력에 남지 않는다', async ({ page }) => {
    await startFree(page);
    await log(page, 30, 15, '워밍업');
    await expect(weight(page)).toHaveValue('20'); // 기록이 없을 때의 기본값
    await log(page, 60, 8);
    await log(page, 40, 12, '드랍');
    await expect(weight(page)).toHaveValue('60');
    await expect(reps(page)).toHaveValue('8');
  });

  test('이전 세트를 한 번에 기록하고, 지난 운동의 세트 값을 복사한다', async ({ page }) => {
    await startFree(page);
    await log(page, 60, 8);
    await page.getByRole('button', { name: /이전 세트 그대로 기록/ }).click();
    await expect(card(page, BENCH).getByText('60kg × 8 RIR')).toHaveCount(2);
    await finish(page);

    await startFree(page);
    await weight(page).fill('10');
    await page.getByRole('button', { name: '지난번 1번째 60kg 8회 복사' }).click();
    await expect(weight(page)).toHaveValue('60');
    await expect(reps(page)).toHaveValue('8');
  });

  test('세트 삭제를 되돌리고, 종료 전 요약을 확인한 뒤 끝낸다', async ({ page }) => {
    await startFree(page);
    await log(page, 60, 8);
    await card(page, BENCH).getByRole('button', { name: '1세트 삭제' }).click();
    await expect(card(page, BENCH).getByText('60kg × 8 RIR')).toHaveCount(0);
    await page.getByRole('button', { name: '되돌리기' }).click();
    await expect(card(page, BENCH).getByText('60kg × 8 RIR')).toBeVisible();

    await page.getByRole('button', { name: '운동 종료' }).click();
    const summary = card(page, '이번 운동 요약');
    await expect(summary.getByText(/1세트 · 총 480kg/)).toBeVisible();
    await summary.getByRole('button', { name: '계속 운동' }).click();
    await expect(summary).toHaveCount(0);

    await finish(page);
    await expect(page.getByRole('heading', { name: '오늘 운동 완료 ✓' })).toBeVisible();
  });
});
