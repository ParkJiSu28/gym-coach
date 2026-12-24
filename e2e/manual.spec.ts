import { expect, test, type Page } from '@playwright/test';

async function create(page: Page, name: string) {
  const form = page.locator('section').filter({ has: page.getByRole('heading', { name: '루틴 직접 만들기' }) });
  await form.getByLabel('루틴 이름').fill(name);
  await form.getByRole('button', { name: '월', exact: true }).click();
  await form.getByLabel('종목 추가').selectOption('bench_press');
  await form.getByRole('button', { name: '새 루틴 저장 및 시작' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/#program');
  await create(page, '첫 루틴');
});

test('미저장 초안은 새 루틴으로 넘어가지 않는다', async ({ page }) => {
  await page.getByLabel('루틴 이름').fill('초안');
  await page.getByRole('button', { name: '새 루틴 직접 만들기' }).click();
  await create(page, '두 번째');
  await expect(page.getByLabel('루틴 이름')).toHaveValue('두 번째');
  await expect(page.getByText('변경 저장')).toHaveCount(0);
});

test('종목 추가, 순서, 삭제, 세트, 반복과 휴식 편집 후 요일만 변경', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('세트 증가').click();
  await button('휴식 늘리기').click();
  await page.getByLabel('최소 반복').fill('11');
  await page.getByLabel('최대 반복').fill('15');
  await page.getByLabel('종목 추가').selectOption('lat_pulldown');
  await button('위로').last().click();
  await button('종목 삭제').first().click();
  await button('변경 저장').click();
  await button('목').click();
  await button('요일 변경 적용').click();
  await expect(page.getByText('목 · 운동 1')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('최소 반복')).toHaveValue('11');
  await expect(page.getByLabel('최대 반복')).toHaveValue('15');
  await expect(page.getByText("휴식 2:45")).toBeVisible();
  await expect(page.getByText('4세트', { exact: true })).toBeVisible();
  await expect(page.getByLabel('바벨 벤치프레스 끌어서 이동')).toHaveCount(1);
});

test('운동 중 휴식 변경은 명시적 선택 전까지 오늘만 적용한다', async ({ page }) => {
  await page.goto('/#log');
  await page.getByRole('button', { name: /루틴 시작: 운동 1/ }).click();
  await page.getByLabel('휴식 늘리기').click();
  await expect(page.getByText('휴식 2:45')).toBeVisible();
  await page.goto('/#program');
  const rest = page.getByText(/^휴식 \d+:\d+$/);
  await expect(rest).toBeVisible();
  await expect(rest).toHaveText('휴식 2:30');
});
