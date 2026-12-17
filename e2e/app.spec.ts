import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { expect, test, type Locator, type Page } from '@playwright/test';

/** 한국 시간(Asia/Seoul) 기준 월 라벨. 예: 2026년 12월 */
function seoulMonthLabel(offset = 0): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());
  const [year, month] = parts.split('-').map(Number);
  const base = new Date(Date.UTC(year ?? 2026, (month ?? 1) - 1 + offset, 15));
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
  }).format(base);
}

async function createCard(page: Page, name: string, target: string, category = '필수'): Promise<void> {
  await page.goto('./#/cards/new');
  await expect(page.getByRole('heading', { level: 1, name: '카드 추가' })).toBeVisible();
  await page.getByLabel('카드 이름').fill(name);
  await page.getByLabel('할인율 (%)').fill('10');
  await page.getByLabel('월 목표 실적 (원)').fill(target);
  await page.getByRole('radio', { name: category }).check();
  await page.getByRole('button', { name: '카드 추가' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

async function enterCardAmount(page: Page, digits: string): Promise<void> {
  const keypad = page.getByRole('group', { name: '숫자 키패드' });
  for (const digit of digits) {
    await keypad.getByRole('button', { name: digit, exact: true }).click();
  }
  await expect(page.getByRole('textbox', { name: '사용금액' })).toHaveValue(
    digits.replace(/\B(?=(\d{3})+(?!\d))/g, ','),
  );
}

test('모바일 메인 화면은 배포 하위 경로에서 열리고 사용금액 입력 요소가 없다', async ({
  page,
}) => {
  await page.goto('./');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel());
  await expect(page.getByText('이 달에 표시할 카드가 없습니다')).toBeVisible();

  // 메인 화면에는 사용금액 입력 요소가 없어야 한다.
  await expect(page.locator('main input, main textarea, main select')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('사용금액 입력');

  // 하위 경로의 매니페스트와 서비스 워커 파일이 제공된다.
  const manifest = await page.request.get('./manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  expect((await manifest.json()).name).toBe('카드 실적 관리');

  const viewportOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(viewportOverflow).toBeLessThanOrEqual(1);
});

test('카드 상세 2×2 요약은 글꼴을 유지하고 자체 키패드로 입력·저장한다', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await createCard(page, '요약 검증 카드', '999999999');
  const summary = page.getByRole('region', { name: '카드 실적 요약' });
  const input = page.getByRole('textbox', { name: '사용금액' });
  await expect(input).toHaveAttribute('readonly', '');
  await expect(input).toHaveAttribute('inputmode', 'none');
  await expect(page.getByText('사용금액', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/입력 중:/)).toHaveCount(0);

  await input.focus();
  await page.keyboard.press('1');
  await page.keyboard.press('2');
  await expect(input).toHaveValue('12');
  await page.keyboard.press('Backspace');
  await expect(input).toHaveValue('1');
  await page.keyboard.press('Delete');
  await expect(input).toHaveValue('');
  await page.keyboard.press('1');
  await page.keyboard.press('2');
  await page.keyboard.press('3');
  await page.keyboard.press('4');
  await expect(input).toHaveValue('1,234');
  await page.keyboard.press('Delete');

  await page.getByRole('button', { name: '+5만원 더하기' }).click();
  await expect(input).toHaveValue('50,000');
  const controlSizes = await page.getByRole('region', { name: '사용금액 입력' })
    .getByRole('button').evaluateAll((buttons) => buttons.map((button) => {
      const { width, height } = button.getBoundingClientRect();
      return { width, height };
    }));
  expect(controlSizes.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true);
  await input.focus();
  await page.keyboard.press('Delete');

  for (const [size, labelSize, valueSize] of [
    ['100', '12.2px', '18px'],
    ['115', '14.03px', '20.7px'],
    ['130', '15.86px', '23.4px'],
  ]) {
    await page.locator('html').evaluate((el, fontSize) => { el.dataset.fontSize = fontSize; }, size);
    const metrics = await summary.locator('dl').evaluate((dl) => ({
      height: dl.getBoundingClientRect().height,
      items: [...dl.children].map((item) => {
        const label = item.querySelector('dt')!;
        const value = item.querySelector('dd')!;
        return {
          label: label.textContent,
          labelSize: getComputedStyle(label).fontSize,
          labelWeight: getComputedStyle(label).fontWeight,
          valueSize: getComputedStyle(value).fontSize,
          valueWeight: getComputedStyle(value).fontWeight,
          background: getComputedStyle(item).backgroundColor,
        };
      }),
    }));
    expect(metrics.items.map((metric) => metric.label)).toEqual(['월 목표', '누적 사용', '남은 잔액', '달성률']);
    for (const metric of metrics.items) {
      expect(metric).toMatchObject({
        labelSize, labelWeight: '400', valueSize, valueWeight: '700',
        background: 'rgba(0, 0, 0, 0)',
      });
    }
    // 수정 전 운영 화면의 동일 폭 요약 높이: 202.9 / 223.2 / 243.5px.
    expect(metrics.height).toBeLessThan(195);
  }
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )).toBeLessThanOrEqual(1);
  await page.locator('html').evaluate((el) => { el.dataset.fontSize = '115'; });
  await enterCardAmount(page, '10000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('10,000원 추가 완료')).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(summary.getByText('10,000원')).toBeVisible();

  await input.focus();
  for (const digit of '1234567890') await page.keyboard.press(digit);
  await expect(input).toHaveValue('123,456,789');
  await page.keyboard.press('Delete');
  await page.goto('./#/cards/new');
  const cardName = page.getByLabel('카드 이름');
  await cardName.fill('다른 입력');
  await cardName.press('7');
  await expect(cardName).toHaveValue('다른 입력7');
});

test('카드 상세 진입은 문서 스크롤을 초기화하고 입력·복귀에서는 위치를 보존한다', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 915 });
  const names = Array.from({ length: 8 }, (_, index) => `스크롤 검증 카드 ${index + 1}`);
  for (const name of names) await createCard(page, name, '1000000');
  await page.goto('./');

  const mainLink = (name: string) => page.getByRole('link', { name: `${name} 상세 보기` });
  await expect(mainLink(names[7]!)).toBeVisible();
  const currentMonthHref = await mainLink(names[0]!).getAttribute('href');
  const currentMonth = currentMonthHref?.match(/[?&]month=(\d{4}-\d{2})/)?.[1] ?? null;
  expect(currentMonth).toMatch(/^\d{4}-\d{2}$/);

  const enterDetail = async (name: string) => {
    const link = mainLink(name);
    await link.scrollIntoViewIfNeeded();
    const mainY = await page.evaluate(() => document.scrollingElement!.scrollTop);
    await link.click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    const position = await page.getByRole('region', { name: '카드 실적 요약' }).evaluate((summary) => ({
      top: summary.getBoundingClientRect().top,
      scrollTop: document.scrollingElement!.scrollTop,
      headerBottom: document.querySelector('header')!.getBoundingClientRect().bottom,
    }));
    expect(position.scrollTop).toBe(0);
    expect(position.top).toBeGreaterThanOrEqual(position.headerBottom - 1);
    return mainY;
  };
  const returnToMainAt = async (expectedY: number) => {
    await page.getByRole('button', { name: '뒤로 가기' }).click();
    await expect(mainLink(names[0]!)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(expectedY);
  };
  const setMainScroll = async (y: number) => {
    await page.evaluate((scrollTop) => {
      document.scrollingElement!.scrollTop = scrollTop;
    }, y);
    return page.evaluate(() => document.scrollingElement!.scrollTop);
  };

  // Main top -> detail top; saving keeps the detail scroll position.
  await setMainScroll(0);
  const topSelectionY = await enterDetail(names[0]!);
  expect(topSelectionY).toBe(0);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => { document.scrollingElement!.scrollTop = 100; });
  for (const digit of ['1', '2', '3']) {
    await page.getByRole('group', { name: '숫자 키패드' }).getByRole('button', { name: digit, exact: true }).click();
  }
  const amountBeforeSave = await page.evaluate(() => document.scrollingElement!.scrollTop);
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('123원 추가 완료')).toBeVisible();
  await expect(page.getByRole('region', { name: '사용 내역' })).toContainText('123원');
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(amountBeforeSave);
  expect(await page.getByRole('textbox', { name: '사용금액' }).evaluate((input) => document.activeElement === input))
    .toBe(false);
  await page.evaluate(() => {
    const root = document.scrollingElement!;
    root.scrollTop = root.scrollHeight - root.clientHeight;
  });
  const detailBottom = await page.evaluate(() => document.scrollingElement!.scrollTop);
  expect(detailBottom).toBeGreaterThan(0);
  await returnToMainAt(topSelectionY);

  // Middle -> detail top -> scroll detail bottom -> restore the exact main position.
  const middleY = await setMainScroll(400);
  expect(middleY).toBeGreaterThan(0);
  const selectedFromMiddleY = await enterDetail(names[3]!);
  expect(selectedFromMiddleY).toBeGreaterThan(0);
  await page.evaluate(() => {
    const root = document.scrollingElement!;
    root.scrollTop = root.scrollHeight - root.clientHeight;
  });
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBeGreaterThan(0);
  await returnToMainAt(selectedFromMiddleY);

  // Re-enter the same card, then select another card from the restored bottom.
  const reentryY = await enterDetail(names[3]!);
  await returnToMainAt(reentryY);
  const bottomY = await page.evaluate(() => {
    const root = document.scrollingElement!;
    root.scrollTop = root.scrollHeight - root.clientHeight;
    return root.scrollTop;
  });
  expect(bottomY).toBeGreaterThan(middleY);
  const bottomSelectionY = await enterDetail(names[7]!);
  expect(bottomSelectionY).toBeGreaterThan(middleY);
  await returnToMainAt(bottomSelectionY);

  // Start a new month, select the previous (historical) month, and enter its card.
  await page.goto('./#/settings');
  await page.getByRole('button', { name: `새 달 시작 (${seoulMonthLabel(1)})` }).click();
  await page.getByRole('dialog', { name: '새 달을 시작할까요?' }).getByRole('button', { name: '시작' }).click();
  await expect(page.getByText(`${seoulMonthLabel(1)}을 시작했습니다.`)).toBeVisible();
  await page.goto('./');
  await page.getByRole('button', { name: '이전 달' }).click();
  await expect(mainLink(names[0]!)).toHaveAttribute('href', new RegExp(`month=${currentMonth}`));
  await setMainScroll(350);
  await enterDetail(names[5]!);
  await expect(page).toHaveURL(new RegExp(`month=${currentMonth}`));
});

test('카드 분류 색과 완료 상태를 양쪽 테마에서 구분하고 텍스트 명암비를 유지한다', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await createCard(page, '파랑 테스트', '100000');
  await enterCardAmount(page, '100000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('100,000원 추가 완료')).toBeVisible();
  await createCard(page, '주황 테스트', '100000', '선택');
  await enterCardAmount(page, '99999');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('99,999원 추가 완료')).toBeVisible();

  const checkSurface = async (surface: Locator, background: string, accent: string) => {
    await expect(surface).toHaveCSS('background-color', background);
    await expect(surface).toHaveCSS('border-left-width', '6px');
    await expect(surface).toHaveCSS('border-left-color', accent);
    const lowContrast = await surface.evaluate((root) => {
      const rgba = (color: string) => color.match(/[\d.]+/g)!.map(Number);
      const luminance = (rgb: number[]) => rgb.slice(0, 3).reduce((sum, channel, index) => {
        const srgb = channel / 255;
        const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
        return sum + linear * [0.2126, 0.7152, 0.0722][index]!;
      }, 0);
      const compose = (upper: number[], lower: number[]) => {
        const opacity = upper[3] ?? 1;
        return lower.map((channel, index) => upper[index]! * opacity + channel * (1 - opacity));
      };
      const backgroundOf = (element: Element): number[] => {
        const rgbaBackground = rgba(getComputedStyle(element).backgroundColor);
        if (rgbaBackground.length === 3) return rgbaBackground;
        return compose(rgbaBackground, element.parentElement ? backgroundOf(element.parentElement) : [255, 255, 255]);
      };
      return [root, ...root.querySelectorAll('*')].flatMap((element) => {
        const text = [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent?.trim()).filter(Boolean).join(' ');
        if (!text) return [];
        const background = backgroundOf(element);
        const a = luminance(compose(rgba(getComputedStyle(element).color), background));
        const b = luminance(background);
        const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        return contrast < 4.5 ? [{ text, contrast }] : [];
      });
    });
    expect(lowContrast).toEqual([]);
  };

  for (const palette of [
    { theme: '라이트', blue: 'rgb(219, 234, 254)', blueAccent: 'rgb(29, 78, 216)',
      orange: 'rgb(255, 237, 213)', orangeAccent: 'rgb(194, 65, 12)', green: 'rgb(4, 120, 87)' },
    { theme: '다크', blue: 'rgb(25, 59, 112)', blueAccent: 'rgb(147, 197, 253)',
      orange: 'rgb(67, 20, 7)', orangeAccent: 'rgb(253, 186, 116)', green: 'rgb(110, 231, 183)' },
  ]) {
    for (const [size, scale] of [['기본 100%', 1], ['크게 115%', 1.15], ['매우 크게 130%', 1.3]] as const) {
      await page.goto('./#/settings');
      await page.getByRole('radio', { name: palette.theme, exact: true }).check();
      await page.getByRole('radio', { name: size, exact: true }).check();
      await page.goto('./');
      const required = page.getByRole('link', { name: '파랑 테스트 상세 보기' });
      const optional = page.getByRole('link', { name: '주황 테스트 상세 보기' });
      await expect(required.getByText('필수 카드', { exact: true })).toBeVisible();
      await expect(optional.getByText('선택 카드', { exact: true })).toBeVisible();
      for (const [tile, category] of [[required, '필수 카드'], [optional, '선택 카드']] as const) {
        const badge = await tile.getByText(category, { exact: true }).boundingBox();
        const details = tile.getByText('할인율 10% · 내역 1건', { exact: true });
        const line = await details.boundingBox();
        expect(await details.evaluate((element) => parseFloat(getComputedStyle(element).fontSize)))
          .toBeCloseTo(12.2 * scale);
        expect(badge).not.toBeNull();
        expect(line).not.toBeNull();
        const metadata = await details.evaluate((element) => {
          const row = element.parentElement!;
          const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
          const widths = [...row.children].map((child) => child.getBoundingClientRect().width);
          return {
            containerWidth: row.getBoundingClientRect().width,
            naturalWidth: widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, widths.length - 1),
            height: row.getBoundingClientRect().height,
          };
        });
        const sameLine =
          line!.x > badge!.x + badge!.width &&
          Math.abs(line!.y + line!.height / 2 - (badge!.y + badge!.height / 2)) < 2;
        if (sameLine) {
          expect(metadata.height).toBeLessThan(badge!.height + 4 + line!.height);
        } else {
          // 허용되는 줄바꿈은 실제 너비가 부족할 때만 발생해야 한다.
          expect(metadata.naturalWidth).toBeGreaterThan(metadata.containerWidth + 0.5);
          expect(metadata.height).toBeLessThan(badge!.height + line!.height + 12);
        }
      }
      await expect(required.getByRole('progressbar').locator('div')).toHaveCSS('background-color', palette.green);
      await expect(optional.getByRole('progressbar').locator('div')).toHaveCSS('background-color', palette.orangeAccent);
      await expect(optional.getByText('완료', { exact: true })).toHaveCount(0);
      await checkSurface(required, palette.blue, palette.blueAccent);
      await checkSurface(optional, palette.orange, palette.orangeAccent);
      await checkSurface(page.getByRole('region', { name: '필수 분류 요약' }), palette.blue, palette.blueAccent);
      await checkSurface(page.getByRole('region', { name: '선택 분류 요약' }), palette.orange, palette.orangeAccent);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    }
    await page.getByRole('link', { name: '파랑 테스트 상세 보기' }).click();
    const detail = page.getByRole('region', { name: '카드 실적 요약' });
    await checkSurface(detail, palette.blue, palette.blueAccent);
    await expect(detail.getByText('목표 달성')).toBeVisible();
    await expect(detail.getByRole('progressbar').locator('div')).toHaveCSS('background-color', palette.green);
    await page.goto('./');
    await page.getByRole('link', { name: '주황 테스트 상세 보기' }).click();
    await checkSurface(detail, palette.orange, palette.orangeAccent);
  }

  const detail = page.getByRole('region', { name: '카드 실적 요약' });
  await enterCardAmount(page, '1');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(detail.getByText('목표 달성')).toBeVisible();
  await expect(detail.getByRole('progressbar').locator('div')).toHaveCSS('background-color', 'rgb(110, 231, 183)');
  await checkSurface(detail, 'rgb(67, 20, 7)', 'rgb(253, 186, 116)');
});

test('전체 실적 금액은 원래 글자 크기를 유지하고 공간이 부족할 때만 다음 행에 표시된다', async ({ page }) => {
  await createCard(page, '요약 배치 소액 카드', '100000');
  await enterCardAmount(page, '30000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('30,000원 추가 완료')).toBeVisible();
  const summary = page.getByRole('region', { name: '전체 실적 요약' });
  const values = summary.locator('dd');
  const verifyLayout = async (expected: string[], largeAmounts: boolean) => {
    for (const theme of ['라이트', '다크']) {
      for (const [option, scale] of [['기본 100%', 1], ['크게 115%', 1.15], ['매우 크게 130%', 1.3]] as const) {
        await page.goto('./#/settings');
        await page.getByRole('radio', { name: theme, exact: true }).check();
        await page.getByRole('radio', { name: option, exact: true }).check();
        await page.goto('./');
        await expect(summary.getByText('단위: 원', { exact: true })).toBeVisible();
        await expect(values).toHaveText(expected);

        for (const width of [320, 360, 390, 412]) {
          await page.setViewportSize({ width, height: 800 });
          const amounts = await values.evaluateAll((parts) => parts.map((part) => {
            const style = getComputedStyle(part);
            const label = getComputedStyle(part.previousElementSibling!);
            const bounds = part.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(part);
            const text = range.getBoundingClientRect();
            return {
              row: part.parentElement!.getBoundingClientRect().top,
              itemWidth: part.parentElement!.getBoundingClientRect().width,
              containerWidth: part.parentElement!.parentElement!.getBoundingClientRect().width,
              bottom: bounds.bottom,
              size: parseFloat(style.fontSize),
              weight: style.fontWeight,
              labelSize: parseFloat(label.fontSize),
              labelWeight: label.fontWeight,
              whiteSpace: style.whiteSpace,
              box: { left: bounds.left, right: bounds.right },
              text: { left: text.left, right: text.right },
              lines: range.getClientRects().length,
            };
          }));
          for (const [index, amount] of amounts.entries()) {
            expect(amount.whiteSpace).toBe('nowrap');
            expect(amount.lines).toBe(1);
            expect(amount.text.left).toBeGreaterThanOrEqual(amount.box.left - 0.5);
            expect(amount.text.right).toBeLessThanOrEqual(amount.box.right + 0.5);
            expect(amount.size).toBeCloseTo((index === 0 ? 16 : 18) * scale);
            expect(amount.weight).toBe('700');
            expect(amount.labelSize).toBeCloseTo(12.2 * scale);
            expect(amount.labelWeight).toBe('400');
            const siblings = amounts.filter(({ row }) => row === amount.row);
            for (const sibling of siblings) expect(sibling.bottom).toBeCloseTo(amount.bottom, 1);
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
          const rowCount = new Set(amounts.map(({ row }) => row)).size;
          if (!largeAmounts && width >= 360 && scale === 1) expect(rowCount).toBe(1);
          if (rowCount > 1) {
            // 허용되는 줄바꿈은 세 항목의 자연 너비가 실제로 부족할 때만 발생해야 한다.
            const naturalTotal = amounts.reduce((sum, amount) => sum + amount.itemWidth, 0) + 16;
            expect(naturalTotal).toBeGreaterThan((amounts[0]?.containerWidth ?? 0) + 0.5);
          }
        }
      }
    }
  };

  await verifyLayout(['100,000', '30,000', '70,000'], false);
  await createCard(page, '요약 배치 고액 카드 A', '999999999');
  await enterCardAmount(page, '654321987');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('654,321,987원 추가 완료')).toBeVisible();
  await createCard(page, '요약 배치 고액 카드 B', '888888888');
  await enterCardAmount(page, '543219876');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('543,219,876원 추가 완료')).toBeVisible();
  await verifyLayout(['1,888,988,887', '1,197,571,863', '691,417,024'], true);
  await expect(page.getByRole('region', { name: '필수 분류 요약' })).toContainText('1,888,988,887원');
});

test('카드를 등록하고 상세에서 금액을 입력하면 새로고침 후에도 유지된다', async ({ page }) => {
  await createCard(page, 'E2E 카드', '100000');

  // 실제 숫자 입력
  await enterCardAmount(page, '30000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('30,000원 추가 완료')).toBeVisible();

  // 숫자 키패드 입력
  for (const digit of ['5', '0', '0', '0', '0']) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('50,000원 추가 완료')).toBeVisible();

  const summary = page.getByRole('region', { name: '카드 실적 요약' });
  await expect(summary).toContainText('80,000원');
  await expect(summary).toContainText('20,000원');

  await page.reload();

  await expect(page.getByRole('heading', { level: 1, name: 'E2E 카드' })).toBeVisible();
  const entries = page.getByRole('region', { name: '사용 내역' });
  await expect(entries).toContainText('30,000원');
  await expect(entries).toContainText('50,000원');

  await page.goto('./');
  await expect(page.getByRole('link', { name: 'E2E 카드 상세 보기' })).toBeVisible();
  const overall = page.getByRole('region', { name: '전체 실적 요약' });
  await expect(overall.getByText('80,000', { exact: true })).toBeVisible();
  await expect(page.locator('main input, main textarea, main select')).toHaveCount(0);
});

test('새 달 시작·취소와 이전 달 편집, 월 이동이 동작한다', async ({ page }) => {
  await createCard(page, '월 전환 카드', '100000');
  await enterCardAmount(page, '120000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('120,000원 추가 완료')).toBeVisible();

  await page.goto('./#/settings');
  await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible();

  // 대상 연/월을 확인한 뒤 새 달을 시작한다.
  await page.getByRole('button', { name: `새 달 시작 (${seoulMonthLabel(1)})` }).click();
  const dialog = page.getByRole('dialog', { name: '새 달을 시작할까요?' });
  await expect(dialog).toContainText(seoulMonthLabel(1));
  await dialog.getByRole('button', { name: '시작' }).click();
  await expect(page.getByText(`${seoulMonthLabel(1)}을 시작했습니다.`)).toBeVisible();

  // 실수로 시작한 새 달을 취소하고 이전 달로 돌아간다.
  await page.getByRole('button', { name: `새 달 시작 취소 (${seoulMonthLabel(1)})` }).click();
  const cancelDialog = page.getByRole('dialog', { name: '새 달 시작을 취소할까요?' });
  await expect(cancelDialog).toContainText(seoulMonthLabel(1));
  await expect(cancelDialog).toContainText(seoulMonthLabel());
  await cancelDialog.getByRole('button', { name: '취소하기' }).click();
  await expect(page.getByText(new RegExp(`${seoulMonthLabel(1)} 시작을 취소`))).toBeVisible();
  await expect(
    page.getByRole('button', { name: `새 달 시작 취소 (${seoulMonthLabel(1)})` }),
  ).toHaveCount(0);

  // 다시 새 달을 시작한다.
  await page.getByRole('button', { name: `새 달 시작 (${seoulMonthLabel(1)})` }).click();
  await page
    .getByRole('dialog', { name: '새 달을 시작할까요?' })
    .getByRole('button', { name: '시작' })
    .click();
  await expect(page.getByText(`${seoulMonthLabel(1)}을 시작했습니다.`)).toBeVisible();

  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel(1));
  await expect(page.getByRole('region', { name: '전체 실적 요약' }).locator('dd')).toHaveText(['100,000', '0', '100,000']);

  // 메인 화면에서 이전 달로 이동하면 보존된 기록이 보인다.
  await page.getByRole('button', { name: '이전 달' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel());
  const pastOverall = page.getByRole('region', { name: '전체 실적 요약' });
  await expect(pastOverall.getByText('120,000', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '이전 달' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '다음 달' })).toBeEnabled();

  // 이전 달 상세에서도 사용금액 등록·수정·삭제가 가능하다.
  await page.getByRole('link', { name: '월 전환 카드 상세 보기' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '월 전환 카드' })).toBeVisible();
  await enterCardAmount(page, '30000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('30,000원 추가 완료')).toBeVisible();
  const pastCardSummary = page.getByRole('region', { name: '카드 실적 요약' });
  await expect(pastCardSummary).toContainText('150,000원');

  await page.getByRole('button', { name: '30,000원 내역 수정' }).click();
  const editDialog = page.getByRole('dialog', { name: '사용금액 수정' });
  await editDialog.getByRole('textbox', { name: '사용금액' }).fill('20000');
  await editDialog.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('사용금액을 20,000원으로 수정했습니다.')).toBeVisible();
  await expect(pastCardSummary).toContainText('140,000원');

  await page.getByRole('button', { name: '120,000원 내역 삭제' }).click();
  const deleteDialog = page.getByRole('dialog', { name: '사용 내역 삭제' });
  await deleteDialog.getByRole('button', { name: '삭제' }).click();
  await expect(page.getByText('사용 내역을 삭제했습니다.')).toBeVisible();
  await expect(pastCardSummary).toContainText('20,000원');
  await expect(pastCardSummary).toContainText('80,000원');

  // 다른 달(새 달)은 그대로 0원이고, 이전 달 집계는 즉시 반영된다.
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel(1));
  await expect(page.getByRole('region', { name: '전체 실적 요약' }).locator('dd')).toHaveText(['100,000', '0', '100,000']);
  await page.getByRole('button', { name: '이전 달' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel());
  const pastOverallAfter = page.getByRole('region', { name: '전체 실적 요약' });
  await expect(pastOverallAfter.getByText('20,000', { exact: true })).toBeVisible();
  await expect(pastOverallAfter.getByText('80,000', { exact: true })).toBeVisible();

  // 이번 달 버튼으로 현재 작업 월에 즉시 돌아간다.
  await page.getByRole('button', { name: '이번 달' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel(1));
  await expect(page.getByRole('region', { name: '전체 실적 요약' }).locator('dd')).toHaveText(['100,000', '0', '100,000']);
});

test('정기 결제 항목을 등록하고 완료하면 사용 내역과 카드 실적에 반영된다', async ({ page }) => {
  await createCard(page, '정기 카드', '100000');

  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel());
  await expect(page.locator('main input, main textarea, main select')).toHaveCount(0);

  await page.getByRole('link', { name: '정기 결제 항목' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '정기 결제 항목' })).toBeVisible();
  await expect(page.getByText('등록된 정기 결제 항목이 없습니다')).toBeVisible();

  await page.getByRole('button', { name: '항목 추가' }).click();
  const addDialog = page.getByRole('dialog', { name: '정기 결제 항목 추가' });
  await addDialog.getByLabel('결제 카드').selectOption({ label: '정기 카드' });
  await addDialog.getByLabel('결제 항목명').fill('택시비');
  await addDialog.getByLabel('예정 결제금액').fill('80000');
  await addDialog.getByRole('button', { name: '추가' }).click();
  await expect(page.getByText('정기 결제 항목을 추가했습니다.')).toBeVisible();
  await expect(page.getByText('택시비')).toBeVisible();

  // 메인 카드 타일에는 미완료 예정 금액이 잔액보다 적어 빨간색으로 표시된다.
  await page.goto('./');
  const scheduledTile = page.getByRole('link', { name: '정기 카드 상세 보기' });
  const scheduledText = scheduledTile.getByText('예정 80,000원', { exact: true });
  await expect(scheduledText).toBeVisible();
  await expect(scheduledText).toHaveClass(/text-red-700/);
  await expect(scheduledText.locator('svg')).toHaveCount(1);
  await scheduledText.click();
  await expect(page.getByRole('heading', { level: 1, name: '정기 결제 항목' })).toBeVisible();
  const listSection = page.getByRole('region', { name: '정기 결제 항목 목록' });
  await expect(page.getByRole('region', { name: '필터' })).toHaveCount(0);
  await expect(listSection).toContainText('정기 카드 · 미완료');
  await expect(listSection).toContainText('조회 결과 1건 / 합계 80,000원');
  const filterToggle = page.getByRole('button', { name: '필터 펼치기' });
  await expect(filterToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(filterToggle).toHaveClass(/text-indigo-600/);
  const toggleBox = await filterToggle.boundingBox();
  expect(toggleBox?.width).toBeGreaterThanOrEqual(44);
  expect(toggleBox?.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole('region', { name: '정기 결제 요약' })).toContainText('전체 예정 금액');
  await filterToggle.click();
  const filterRegion = page.getByRole('region', { name: '필터' });
  await expect(filterRegion.getByLabel('카드')).toHaveValue(/.+/);
  await expect(filterRegion.getByRole('button', { name: '미완료' })).toHaveAttribute('aria-pressed', 'true');
  await filterRegion.getByRole('button', { name: '접기' }).click();
  await expect(page.getByRole('region', { name: '필터' })).toHaveCount(0);
  await expect(listSection).toContainText('정기 카드 · 미완료');
  await listSection.getByRole('button', { name: '필터 해제' }).click();
  await expect(listSection).toContainText('조회 결과 1건 / 합계 80,000원');
  await expect(page.getByRole('button', { name: '택시비 완료' })).toBeEnabled();
  await expect(page.getByRole('button', { name: '필터 펼치기' })).not.toHaveClass(/text-indigo-600/);

  // 완료 확인 모달에서 대상 월/카드/금액을 확인하고 실제 금액으로 수정한다.
  await page.getByRole('button', { name: '택시비 완료' }).click();
  const completeDialog = page.getByRole('dialog', { name: '정기 결제 완료 처리' });
  await expect(completeDialog).toContainText(seoulMonthLabel());
  await expect(completeDialog).toContainText('정기 카드');
  await expect(completeDialog).toContainText('택시비');
  await expect(completeDialog).toContainText('80,000원');
  await completeDialog.getByLabel('실제 결제금액').fill('75000');
  await completeDialog.getByRole('button', { name: '완료 처리' }).click();
  await expect(
    page.getByText(`${seoulMonthLabel()} 택시비 75,000원 완료 처리했습니다.`),
  ).toBeVisible();

  const recurringSummary = page.getByRole('region', { name: '정기 결제 요약' });
  await expect(recurringSummary).toContainText('80,000원');
  await expect(recurringSummary).toContainText('75,000원');
  await expect(recurringSummary).toContainText('1개');
  await expect(listSection).toContainText('조회 결과 1건 / 합계 75,000원');
  await page.getByRole('button', { name: '필터 펼치기' }).click();
  const filterRegionAfterComplete = page.getByRole('region', { name: '필터' });
  await filterRegionAfterComplete.getByRole('button', { name: '완료', exact: true }).click();
  await expect(listSection).toContainText('조회 결과 1건 / 합계 75,000원');
  await filterRegionAfterComplete.getByRole('button', { name: '미완료' }).click();
  await expect(listSection).toContainText('조회 결과 0건 / 합계 0원');
  await expect(recurringSummary).toContainText('전체 예정 금액');
  await expect(recurringSummary).toContainText('80,000원');
  await filterRegionAfterComplete.getByRole('button', { name: '초기화' }).click();
  await expect(page.getByText('예정 금액 80,000원 · 실제 결제금액 기준')).toBeVisible();

  // 새로고침 후에도 항목과 월별 완료 상태가 유지된다.
  await page.reload();
  await expect(page.getByText('예정 금액 80,000원 · 실제 결제금액 기준')).toBeVisible();
  await expect(page.getByRole('button', { name: '택시비 완료 취소' })).toBeVisible();

  // 메인 집계와 카드 상세 사용 내역에 반영된다.
  await page.goto('./');
  await expect(page.getByRole('region', { name: '전체 실적 요약' }).getByText('75,000', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '정기 카드 상세 보기' }).getByText('예정 80,000원', { exact: true }))
    .toHaveCount(0);
  await page.getByRole('link', { name: '정기 카드 상세 보기' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '정기 카드' })).toBeVisible();
  const entries = page.getByRole('region', { name: '사용 내역' });
  await expect(entries).toContainText('정기 결제');
  await expect(entries).toContainText('택시비');
  await expect(entries).toContainText('75,000원');
  await expect(page.getByRole('region', { name: '카드 실적 요약' })).toContainText('75,000원');

  // 완료를 취소하면 연결된 사용 내역이 삭제되고 미완료 상태로 돌아간다.
  await page.goto('./#/recurring');
  await expect(page.getByRole('button', { name: '택시비 완료 취소' })).toBeVisible();
  await page.getByRole('button', { name: '택시비 완료 취소' }).click();
  const cancelDialog = page.getByRole('dialog', { name: '정기 결제 완료를 취소할까요?' });
  await cancelDialog.getByRole('button', { name: '완료 취소' }).click();
  await expect(page.getByText('완료 처리를 취소하고 연결된 사용 내역을 삭제했습니다.')).toBeVisible();
  await expect(page.getByRole('button', { name: '택시비 완료' })).toBeEnabled();
  await expect(page.locator('span.badge').filter({ hasText: '미완료' })).toBeVisible();
});

test('정기결제 필터 영역은 24개 모바일 조합에서 잘리지 않는다', async ({ page }) => {
  await createCard(page, '필터 카드', '100000');
  await page.goto('./#/recurring');
  await page.getByRole('button', { name: '항목 추가' }).click();
  const addDialog = page.getByRole('dialog', { name: '정기 결제 항목 추가' });
  await addDialog.getByLabel('결제 항목명').fill('필터 택시비');
  await addDialog.getByLabel('예정 결제금액').fill('50000');
  await addDialog.getByRole('button', { name: '추가' }).click();
  await expect(page.getByText('정기 결제 항목을 추가했습니다.')).toBeVisible();

  for (const theme of ['라이트', '다크'] as const) {
    for (const [size] of [['기본 100%'], ['크게 115%'], ['매우 크게 130%']] as const) {
      for (const width of [320, 360, 390, 412]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto('./#/settings');
        await page.getByRole('radio', { name: theme, exact: true }).check();
        await page.getByRole('radio', { name: size, exact: true }).check();
        await page.goto('./#/recurring');
        await expect(page.getByRole('region', { name: '필터' })).toHaveCount(0);
        const listSection = page.getByRole('region', { name: '정기 결제 항목 목록' });
        await expect(listSection).toContainText('조회 결과 1건 / 합계 50,000원');
        await expect(page.getByRole('region', { name: '정기 결제 요약' })).toBeVisible();
        const toggle = page.getByRole('button', { name: '필터 펼치기' });
        const toggleBox = await toggle.boundingBox();
        expect(toggleBox).not.toBeNull();
        expect(toggleBox!.width).toBeGreaterThanOrEqual(44);
        expect(toggleBox!.height).toBeGreaterThanOrEqual(44);
        expect(toggleBox!.x).toBeGreaterThanOrEqual(0);
        expect(toggleBox!.x + toggleBox!.width).toBeLessThanOrEqual(width + 1);
        await toggle.click();
        const filterRegion = page.getByRole('region', { name: '필터' });
        await expect(filterRegion).toBeVisible();
        const layout = await filterRegion.evaluate((root) => {
          const rects = [...root.querySelectorAll('select, button')].map((element) => {
            const rect = element.getBoundingClientRect();
            return { left: rect.left, right: rect.right, height: rect.height };
          });
          return {
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            rects,
          };
        });
        expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
        for (const rect of layout.rects) {
          expect(rect.left).toBeGreaterThanOrEqual(-1);
          expect(rect.right).toBeLessThanOrEqual(width + 1);
          expect(rect.height).toBeGreaterThanOrEqual(44);
        }
      }
    }
  }
});

test('정기결제 필터를 여러 번 변경한 뒤 뒤로 가기와 상단 화살표로 메인에 한 번에 돌아온다', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await createCard(page, '뒤로 알파 카드', '100000');
  await createCard(page, '뒤로 베타 카드', '100000');
  await enterCardAmount(page, '20000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('20,000원 추가 완료')).toBeVisible();

  await page.goto('./#/recurring');
  await page.getByRole('button', { name: '항목 추가' }).click();
  const add1 = page.getByRole('dialog', { name: '정기 결제 항목 추가' });
  await add1.getByLabel('결제 카드').selectOption({ label: '뒤로 알파 카드' });
  await add1.getByLabel('결제 항목명').fill('뒤로 택시비');
  await add1.getByLabel('예정 결제금액').fill('50000');
  await add1.getByRole('button', { name: '추가' }).click();
  await expect(page.getByText('정기 결제 항목을 추가했습니다.')).toBeVisible();
  await page.getByRole('button', { name: '항목 추가' }).click();
  const add2 = page.getByRole('dialog', { name: '정기 결제 항목 추가' });
  await add2.getByLabel('결제 카드').selectOption({ label: '뒤로 베타 카드' });
  await add2.getByLabel('결제 항목명').fill('뒤로 통신비');
  await add2.getByLabel('예정 결제금액').fill('30000');
  await add2.getByRole('button', { name: '추가' }).click();
  await expect(page.getByText('정기 결제 항목을 추가했습니다.')).toBeVisible();

  const changeFiltersManyTimes = async () => {
    await page.getByRole('button', { name: '필터 펼치기' }).click();
    const filter = page.getByRole('region', { name: '필터' });
    const cardSelect = filter.getByLabel('카드');
    const alphaValue = await cardSelect.evaluate((el) =>
      [...(el as HTMLSelectElement).options].find((option) => option.textContent === '뒤로 알파 카드')?.value,
    );
    const betaValue = await cardSelect.evaluate((el) =>
      [...(el as HTMLSelectElement).options].find((option) => option.textContent === '뒤로 베타 카드')?.value,
    );
    expect(alphaValue).toBeTruthy();
    expect(betaValue).toBeTruthy();
    for (let i = 0; i < 3; i += 1) {
      await cardSelect.selectOption(betaValue!);
      await filter.getByRole('button', { name: '미완료' }).click();
      await cardSelect.selectOption(alphaValue!);
      await filter.getByRole('button', { name: '완료', exact: true }).click();
      await filter.getByRole('button', { name: '초기화' }).click();
    }
    await filter.getByRole('button', { name: '접기' }).click();
    await page.getByRole('button', { name: '필터 펼치기' }).click();
    await page.getByRole('region', { name: '필터' }).getByRole('button', { name: '미완료' }).click();
    await page.getByRole('region', { name: '필터' }).getByRole('button', { name: '접기' }).click();
    const list = page.getByRole('region', { name: '정기 결제 항목 목록' });
    await list.getByRole('button', { name: '필터 해제' }).click();
    await expect(list).toContainText('조회 결과 2건');
  };
  const expectMain = async () => {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel());
    await expect(page.getByRole('link', { name: '뒤로 알파 카드 상세 보기' })).toBeVisible();
  };

  // 1) 메뉴 진입 후 필터 10회 이상 변경 + 초기화/해제 + 펼침/접힘 반복 후 상단 화살표
  await page.goto('./');
  await page.getByRole('link', { name: '정기 결제 항목' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '정기 결제 항목' })).toBeVisible();
  await changeFiltersManyTimes();
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  await expectMain();

  // 2) 예정 금액 클릭 진입 후 필터 변경 + 상단 화살표, 스크롤 위치 유지
  const tile = page.getByRole('link', { name: '뒤로 알파 카드 상세 보기' });
  await tile.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const scrollBefore = await page.evaluate(() => window.scrollY);
  expect(scrollBefore).toBeGreaterThan(0);
  await tile.getByText('예정 50,000원', { exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: '정기 결제 항목' })).toBeVisible();
  await expect(page.getByRole('region', { name: '필터' })).toHaveCount(0);
  await changeFiltersManyTimes();
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  await expectMain();
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThanOrEqual(Math.max(0, scrollBefore - 5));

  // 3) 브라우저 뒤로 가기: 필터 이력을 한 단계씩 거치지 않고 메인으로 이동
  await page.getByRole('link', { name: '정기 결제 항목' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '정기 결제 항목' })).toBeVisible();
  await changeFiltersManyTimes();
  await page.goBack();
  await expectMain();

  // 4) 직접 접속 후 상단 화살표
  await page.goto('./#/recurring');
  await expect(page.getByRole('heading', { level: 1, name: '정기 결제 항목' })).toBeVisible();
  await changeFiltersManyTimes();
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  await expectMain();
});

test('카드 할인율을 소수점 한 자리로 등록·수정하고 메인과 상세에 표시한다', async ({ page }) => {
  await page.goto('./#/cards/new');
  await page.getByLabel('카드 이름').fill('소수 할인 카드');
  await page.getByLabel('월 목표 실적 (원)').fill('50000');
  const rate = page.getByRole('spinbutton', { name: '할인율 (%)' });
  await expect(rate).toHaveAttribute('inputmode', 'decimal');
  await expect(rate).toHaveAttribute('step', '0.1');
  await rate.pressSequentially('1.55');
  await page.getByRole('button', { name: '카드 추가' }).click();
  await expect(page.getByText(/소수점 첫째 자리까지/)).toBeVisible();
  await rate.fill('');
  await rate.pressSequentially('1.5');
  await page.getByRole('button', { name: '카드 추가' }).click();
  await expect(page.getByText('할인율 1.5%', { exact: true })).toBeVisible();
  await page.goto('./');
  await expect(page.getByRole('link', { name: '소수 할인 카드 상세 보기' })).toContainText('할인율 1.5%');
  await page.getByRole('link', { name: '소수 할인 카드 상세 보기' }).click();
  await page.getByRole('link', { name: '카드 설정 수정' }).click();
  await expect(rate).toHaveValue('1.5');
  await rate.fill('5.0');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('할인율 5%', { exact: true })).toBeVisible();
});

test('백업 파일을 내려받고 그 파일로 복원할 수 있다', async ({ page }) => {
  await createCard(page, '백업 카드', '50000');
  await page.getByRole('link', { name: '카드 설정 수정' }).click();
  await page.getByLabel('할인율 (%)').fill('2.7');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('할인율 2.7%', { exact: true })).toBeVisible();

  await page.goto('./#/dinner-calculator');
  await page.getByRole('textbox', { name: '팀비' }).fill('25000');
  await expect(page.getByText('입력값 자동 저장')).toBeVisible();

  await page.goto('./#/settings');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '백업 내려받기' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^card-performance-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/,
  );

  const path = await download.path();
  expect(path).toBeTruthy();
  const backup = JSON.parse(await readFile(path as string, 'utf8')) as {
    app: string;
    version: number;
    data: {
      cards: { name: string; rate: number }[];
      monthlyCards: { rate: number }[];
      dinnerCalculator: { teamFund: number };
    };
  };
  expect(backup.app).toBe('CardPerformanceManager');
  expect(backup.version).toBe(3);
  expect(backup.data.cards).toMatchObject([{ name: '백업 카드', rate: 2.7 }]);
  expect(backup.data.monthlyCards).toMatchObject([{ rate: 2.7 }]);
  expect(backup.data.dinnerCalculator.teamFund).toBe(25000);

  // 카드를 하나 더 만든 뒤 백업으로 되돌린다.
  await page.goto('./#/cards/new');
  await page.getByLabel('카드 이름').fill('복원 후 사라질 카드');
  await page.getByLabel('할인율 (%)').fill('5');
  await page.getByLabel('월 목표 실적 (원)').fill('20000');
  await page.getByRole('button', { name: '카드 추가' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: '복원 후 사라질 카드' }),
  ).toBeVisible();

  await page.goto('./#/dinner-calculator');
  await page.getByRole('textbox', { name: '팀비' }).fill('50000');
  await expect(page.getByText('입력값 자동 저장')).toBeVisible();

  await page.goto('./#/settings');
  await page.getByLabel('복원할 백업 파일 선택').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  const dialog = page.getByRole('dialog', { name: '백업으로 복원할까요?' });
  await expect(dialog).toContainText('복원할 데이터: 카드 1개, 월 1개, 월별 카드 1개, 사용 내역 0건');
  await expect(dialog).toContainText('현재 데이터: 카드 2개');
  await dialog.getByRole('button', { name: '복원' }).click();
  await expect(page.getByText(/복원 완료/)).toBeVisible();

  await page.goto('./');
  await expect(page.getByRole('link', { name: '백업 카드 상세 보기' })).toContainText('할인율 2.7%');
  await expect(page.getByText('복원 후 사라질 카드')).toHaveCount(0);
  await page.getByRole('link', { name: '설정', exact: true }).click();
  await page.getByRole('link', { name: '팀 저녁식대 계산기' }).click();
  await expect(page.getByRole('textbox', { name: '팀비' })).toHaveValue('25000');
});

test('설정 하단의 계산기 메뉴가 라이트·다크와 세 글자 크기에서 동작한다', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('./');
  await expect(page.getByRole('link', { name: '정기 결제 항목' })).toBeVisible();
  await expect(page.getByRole('link', { name: '팀 저녁식대 계산기' })).toHaveCount(0);
  await page.getByRole('link', { name: '설정', exact: true }).click();
  const extras = page.getByRole('region', { name: '부가 기능' });
  const menu = extras.getByRole('link', { name: '팀 저녁식대 계산기' });
  await expect(page.locator('main > section').last()).toHaveAttribute('aria-labelledby', 'extras-heading');
  await expect(menu).toHaveAttribute('href', '#/dinner-calculator');
  await expect(menu.locator('svg').first()).toHaveAttribute('aria-hidden', 'true');

  for (const theme of ['라이트', '다크']) {
    for (const [label, size, scale] of [['기본 100%', '100', 1], ['크게 115%', '115', 1.15], ['매우 크게 130%', '130', 1.3]] as const) {
      await page.getByRole('radio', { name: theme, exact: true }).check();
      await page.getByRole('radio', { name: label, exact: true }).check();
      await expect(page.locator('html')).toHaveAttribute('data-font-size', size);
      const box = await menu.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(await menu.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeCloseTo(14 * scale);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await menu.click();
      await expect(page.getByRole('heading', { name: '팀 저녁식대 계산기', level: 1 })).toBeVisible();
      await expect(page.locator('html')).toHaveCSS('color-scheme', theme === '다크' ? 'dark' : 'light');
      await expect(page.locator('html')).toHaveAttribute('data-font-size', size);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await page.getByRole('button', { name: '뒤로 가기' }).click();
      await expect(extras).toBeVisible();
    }
  }
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  await expect(page.getByRole('link', { name: '정기 결제 항목' })).toBeVisible();
  await page.goto('./#/dinner-calculator');
  await expect(page.getByRole('heading', { name: '팀 저녁식대 계산기', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  await expect(extras).toBeVisible();
});

test('계산기 입력은 한 줄로 배치되고 결과 영역은 기존 스타일을 유지한다', async ({ page }) => {
  await page.goto('./#/dinner-calculator');
  await page.getByRole('textbox', { name: '1인당 저녁식대' }).fill('12000');
  await page.getByRole('textbox', { name: '팀비' }).fill('100000');
  await page.getByRole('textbox', { name: '팀원' }).fill('14');
  await page.getByRole('textbox', { name: '그룹장' }).fill('1');
  await page.getByRole('textbox', { name: '외주' }).fill('3');
  await expect(page.getByText('입력값 자동 저장')).toBeVisible();

  const amounts = page.getByRole('region', { name: '기본 금액' });
  const counts = page.getByRole('region', { name: '구분별 인원' });
  const results = page.getByRole('region', { name: '계산 결과' });
  const centerY = (box: { y: number; height: number }) => box.y + box.height / 2;

  for (const theme of ['라이트', '다크']) {
    for (const [option, scale] of [['기본 100%', 1], ['크게 115%', 1.15], ['매우 크게 130%', 1.3]] as const) {
      await page.goto('./#/settings');
      await page.getByRole('radio', { name: theme, exact: true }).check();
      await page.getByRole('radio', { name: option, exact: true }).check();
      await page.goto('./#/dinner-calculator');

      for (const width of [320, 360, 390, 412]) {
        await page.setViewportSize({ width, height: 800 });

        for (const [index, label] of ['1인당 저녁식대', '팀비'].entries()) {
          const labelBox = await amounts.getByText(label, { exact: true }).boundingBox();
          const input = amounts.getByRole('textbox', { name: label });
          const inputBox = await input.boundingBox();
          const unitBox = await amounts.getByText('원', { exact: true }).nth(index).boundingBox();
          expect(labelBox).not.toBeNull();
          expect(inputBox).not.toBeNull();
          expect(unitBox).not.toBeNull();
          expect(Math.abs(centerY(labelBox!) - centerY(inputBox!))).toBeLessThan(2);
          expect(Math.abs(centerY(unitBox!) - centerY(inputBox!))).toBeLessThan(2);
          expect(inputBox!.x - (labelBox!.x + labelBox!.width)).toBeGreaterThanOrEqual(-0.5);
          expect(unitBox!.x).toBeGreaterThanOrEqual(inputBox!.x + inputBox!.width - 0.5);
          expect(inputBox!.height).toBeGreaterThanOrEqual(44);
          expect(await input.evaluate((element) => getComputedStyle(element).textAlign)).toBe('right');
          expect(await input.evaluate((element) => parseFloat(getComputedStyle(element).fontSize)))
            .toBeCloseTo(18 * scale);
          const fit = await input.evaluate((element) => {
            const style = getComputedStyle(element);
            const canvas = document.createElement('canvas').getContext('2d')!;
            canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            return {
              textWidth: canvas.measureText((element as HTMLInputElement).value).width,
              contentWidth: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
            };
          });
          expect(fit.textWidth).toBeLessThanOrEqual(fit.contentWidth + 0.5);
        }

        for (const label of ['팀원', '그룹장', '외주']) {
          const labelBox = await counts.getByText(label, { exact: true }).boundingBox();
          const minus = counts.getByRole('button', { name: `${label} 인원 줄이기` });
          const plus = counts.getByRole('button', { name: `${label} 인원 늘리기` });
          const input = counts.getByRole('textbox', { name: label });
          const minusBox = await minus.boundingBox();
          const plusBox = await plus.boundingBox();
          const inputBox = await input.boundingBox();
          expect(labelBox).not.toBeNull();
          expect(minusBox).not.toBeNull();
          expect(plusBox).not.toBeNull();
          expect(inputBox).not.toBeNull();
          expect(Math.abs(centerY(labelBox!) - centerY(inputBox!))).toBeLessThan(2);
          expect(Math.abs(centerY(minusBox!) - centerY(inputBox!))).toBeLessThan(2);
          expect(Math.abs(centerY(plusBox!) - centerY(inputBox!))).toBeLessThan(2);
          expect(minusBox!.x - (labelBox!.x + labelBox!.width)).toBeGreaterThanOrEqual(-0.5);
          expect(minusBox!.width).toBeGreaterThanOrEqual(44);
          expect(plusBox!.width).toBeGreaterThanOrEqual(44);
          expect(inputBox!.height).toBeGreaterThanOrEqual(44);
          expect(await input.evaluate((element) => getComputedStyle(element).textAlign)).toBe('right');
        }

        const unified = await page.evaluate(() => {
          const boxes = ['dinner-mealPrice', 'dinner-teamFund', 'dinner-teamMembers', 'dinner-groupLeaders', 'dinner-contractors']
            .map((id) => document.getElementById(id)!.getBoundingClientRect());
          return {
            widths: boxes.map((box) => box.width),
            heights: boxes.map((box) => box.height),
            amountStarts: boxes.slice(0, 2).map((box) => box.x),
            countStarts: boxes.slice(2).map((box) => box.x),
          };
        });
        expect(Math.max(...unified.widths) - Math.min(...unified.widths)).toBeLessThan(1);
        expect(Math.max(...unified.heights) - Math.min(...unified.heights)).toBeLessThan(1);
        expect(new Set(unified.amountStarts.map((x) => Math.round(x))).size).toBe(1);
        expect(new Set(unified.countStarts.map((x) => Math.round(x))).size).toBe(1);

        const alignment = await page.evaluate(() => {
          const x = (element: Element) => element.getBoundingClientRect().x;
          const ids = ['dinner-mealPrice', 'dinner-teamFund', 'dinner-teamMembers', 'dinner-groupLeaders', 'dinner-contractors'];
          const labels = ids.map((id) => document.querySelector(`label[for="${id}"]`)!);
          return {
            amountHeadingX: x(document.getElementById('dinner-amounts')!),
            countHeadingX: x(document.getElementById('dinner-counts')!),
            labelXs: labels.map(x),
            aligns: labels.map((label) => getComputedStyle(label).textAlign),
          };
        });
        expect(Math.abs(alignment.labelXs[0]! - alignment.amountHeadingX)).toBeLessThan(1);
        expect(Math.abs(alignment.labelXs[1]! - alignment.amountHeadingX)).toBeLessThan(1);
        for (const labelX of alignment.labelXs.slice(2)) {
          expect(Math.abs(labelX - alignment.countHeadingX)).toBeLessThan(1);
        }
        expect(alignment.aligns.every((align) => align === 'left' || align === 'start')).toBe(true);

        const rightAlignment = await page.evaluate(() => {
          const contentRight = (section: HTMLElement) => {
            const rect = section.getBoundingClientRect();
            return rect.right - parseFloat(getComputedStyle(section).paddingRight);
          };
          const amounts = document.querySelector<HTMLElement>('[aria-labelledby="dinner-amounts"]')!;
          const counts = document.querySelector<HTMLElement>('[aria-labelledby="dinner-counts"]')!;
          const units = [...amounts.querySelectorAll('span')].filter((el) => el.textContent === '원');
          const pluses = [...counts.querySelectorAll('button')].filter((el) => el.textContent === '+');
          return {
            amountDiffs: units.map((el) => contentRight(amounts) - el.getBoundingClientRect().right),
            countDiffs: pluses.map((el) => contentRight(counts) - el.getBoundingClientRect().right),
          };
        });
        for (const diff of [...rightAlignment.amountDiffs, ...rightAlignment.countDiffs]) {
          expect(Math.abs(diff)).toBeLessThan(1.5);
        }

        await expect(results).toHaveClass('panel space-y-3');
        await expect(results.getByRole('heading', { name: '계산 결과' })).toHaveClass('text-sm font-bold');
        await expect(results.getByText('총 저녁 회식 금액: 316,000원', { exact: true }))
          .toHaveClass('tabular text-xl font-bold');
        const heading = results.getByRole('heading', { name: '계산 결과' });
        const unit = results.getByText('금액 단위: 만원', { exact: true });
        const headingBox = await heading.boundingBox();
        const unitBox = await unit.boundingBox();
        expect(headingBox).not.toBeNull();
        expect(unitBox).not.toBeNull();
        expect(Math.abs(centerY(headingBox!) - centerY(unitBox!))).toBeLessThan(3);
        expect(unitBox!.x).toBeGreaterThan(headingBox!.x + headingBox!.width);
        const styleOf = async (locator: typeof heading) => locator.evaluate((element) => ({
          fontSize: parseFloat(getComputedStyle(element).fontSize),
          fontWeight: getComputedStyle(element).fontWeight,
        }));
        expect(await styleOf(heading)).toMatchObject({ fontWeight: '700' });
        expect((await styleOf(heading)).fontSize).toBeCloseTo(14 * scale);
        expect(await styleOf(unit)).toMatchObject({ fontWeight: '400' });
        expect((await styleOf(unit)).fontSize).toBeCloseTo(12.2 * scale);
        const peopleStyle = await styleOf(results.getByText(/총 18명/));
        expect(peopleStyle.fontWeight).toBe('600');
        expect(peopleStyle.fontSize).toBeCloseTo(14 * scale);
        const totalStyle = await styleOf(results.getByText('총 저녁 회식 금액: 316,000원', { exact: true }));
        expect(totalStyle.fontWeight).toBe('700');
        expect(totalStyle.fontSize).toBeCloseTo(20 * scale);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
    }
  }
});

test('계산기 9자리 금액과 최대 인원 입력이 레이아웃을 깨지 않는다', async ({ page }) => {
  await page.goto('./#/dinner-calculator');
  await page.getByRole('textbox', { name: '1인당 저녁식대' }).fill('123456789');
  await page.getByRole('textbox', { name: '팀비' }).fill('999999999');
  await page.getByRole('textbox', { name: '팀원' }).fill('9007199254740991');
  await expect(page.getByText('입력값 자동 저장')).toBeVisible();

  const measure = async (name: string) => page.getByRole('textbox', { name }).evaluate((element) => {
    const style = getComputedStyle(element);
    const canvas = document.createElement('canvas').getContext('2d')!;
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return {
      value: (element as HTMLInputElement).value,
      textWidth: canvas.measureText((element as HTMLInputElement).value).width,
      contentWidth: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      height: element.getBoundingClientRect().height,
    };
  });

  for (const [option, scale] of [['기본 100%', 1], ['크게 115%', 1.15], ['매우 크게 130%', 1.3]] as const) {
    await page.goto('./#/settings');
    await page.getByRole('radio', { name: option, exact: true }).check();
    await page.goto('./#/dinner-calculator');
    for (const width of [320, 360, 390, 412]) {
      await page.setViewportSize({ width, height: 800 });
      for (const name of ['1인당 저녁식대', '팀비', '팀원']) {
        const fit = await measure(name);
        expect(fit.height).toBeGreaterThanOrEqual(44);
        expect(fit.value).not.toBe('');
        if (name !== '팀원' && fit.textWidth > fit.contentWidth + 0.5) {
          // 9자리 금액은 좁은 화면·큰 글자 크기에서 입력칸 내부 스크롤로 표시된다(값은 보존).
          // 390px 이상·100%에서는 반드시 잘리지 않아야 한다.
          expect(width < 390 || scale > 1).toBe(true);
        }
        // 최대 인원(16자리)은 어떤 너비에서도 입력칸 내부 스크롤로 표시되며 레이아웃은 깨지지 않는다.
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  }
});

test('팀 저녁식대는 월 변경과 독립적이며 오프라인에서 계산·복사·저장된다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./');
  const menu = page.getByRole('link', { name: '팀 저녁식대 계산기' });
  await page.getByRole('link', { name: '설정', exact: true }).click();
  await menu.click();
  await expect(page.getByRole('heading', { level: 1, name: '팀 저녁식대 계산기' })).toBeVisible();
  await page.getByRole('textbox', { name: '1인당 저녁식대' }).fill('12000');
  await page.getByRole('textbox', { name: '팀비' }).fill('100000');
  await page.getByRole('textbox', { name: '팀원' }).fill('14');
  await page.getByRole('button', { name: '그룹장 인원 늘리기' }).click();
  await expect(page.getByText('입력값 자동 저장')).toBeVisible();

  await page.goto('./#/settings');
  await page.getByRole('button', { name: `새 달 시작 (${seoulMonthLabel(1)})` }).click();
  await page.getByRole('dialog', { name: '새 달을 시작할까요?' }).getByRole('button', { name: '시작' }).click();
  await expect(page.getByText(`${seoulMonthLabel(1)}을 시작했습니다.`)).toBeVisible();
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel(1));
  await expect(page.getByRole('region', { name: '전체 실적 요약' }).locator('dd')).toHaveText(['0', '0', '0']);
  await page.getByRole('link', { name: '설정', exact: true }).click();
  await menu.click();
  await expect(page.getByRole('textbox', { name: '팀원' })).toHaveValue('14');
  await expect(page.getByRole('textbox', { name: '그룹장' })).toHaveValue('1');
  await expect(page.getByRole('textbox', { name: '1인당 저녁식대' })).toHaveValue('12000');
  await expect(page.getByRole('textbox', { name: '팀비' })).toHaveValue('100000');

  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active !== null);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('textbox', { name: '외주' }).fill('3');
  const expected = '총 18명 (21.6) / 팀원 14명 (16.8) + 그룹장 1명 (1.2) + 외주 3명 (3.6)';
  await expect(page.getByText(expected, { exact: true })).toBeVisible();
  await expect(page.getByText('총 저녁 회식 금액: 316,000원')).toBeVisible();
  await page.getByRole('button', { name: '보고용 텍스트 복사' }).click();
  await expect(page.getByText('보고용 텍스트를 복사했습니다.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(expected);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expect(page.getByText('입력값 자동 저장')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: '외주' })).toHaveValue('3');
  await page.getByRole('button', { name: '인원수 초기화' }).click();
  await expect(page.getByText('총 저녁 회식 금액: 100,000원')).toBeVisible();
  await expect(page.getByRole('textbox', { name: '1인당 저녁식대' })).toHaveValue('12000');
});

test('서비스 워커 등록 후 오프라인에서도 저장된 데이터와 함께 앱이 열린다', async ({
  page,
  context,
}) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel());

  await page.waitForFunction(
    async () => {
      const registration = await navigator.serviceWorker.ready;
      return registration.active !== null;
    },
    undefined,
    { timeout: 60_000 },
  );

  // 오프라인 상태에서도 남아 있어야 하는 데이터를 먼저 저장한다.
  await createCard(page, '오프라인 카드', '50000');
  await enterCardAmount(page, '10000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('10,000원 추가 완료')).toBeVisible();
  await page.goto('./');
  await expect(page.getByRole('link', { name: '오프라인 카드 상세 보기' })).toBeVisible();

  // 컨트롤러가 생기도록 한 번 새로고침한 뒤 오프라인으로 전환한다.
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 60_000,
  });

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(seoulMonthLabel());
  await expect(page.getByRole('link', { name: '오프라인 카드 상세 보기' })).toBeVisible();
  await expect(page.getByRole('region', { name: '전체 실적 요약' }).getByText('10,000', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: '설정' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '설정' })).toBeVisible();
  await context.setOffline(false);
});

test('앱을 닫았다 다시 열어도 저장한 데이터가 유지된다', async ({ page, context }) => {
  await createCard(page, '재실행 카드', '100000');
  await enterCardAmount(page, '40000');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('40,000원 추가 완료')).toBeVisible();

  // 브라우저 탭(앱)을 닫고 새 탭에서 다시 연다. IndexedDB 데이터는 유지되어야 한다.
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto('./');

  await expect(reopened.getByRole('link', { name: '재실행 카드 상세 보기' })).toBeVisible();
  await expect(reopened.getByRole('region', { name: '전체 실적 요약' }).getByText('40,000', { exact: true })).toBeVisible();

  await reopened.getByRole('link', { name: '재실행 카드 상세 보기' }).click();
  await expect(reopened.getByRole('region', { name: '사용 내역' })).toContainText('40,000원');
});

test('320px 화면에서 글자 크기가 앱 전체에 적용되고 다시 열어도 유지된다', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const card = '가나다라마바사아자차카타파하ABCDEFGHIJKLMNO';
  await createCard(page, card, '999999999');
  await enterCardAmount(page, '123456789');
  await page.getByRole('button', { name: '사용금액 추가' }).click();
  await expect(page.getByText('123,456,789원 추가 완료')).toBeVisible();
  await page.goto('./#/settings');

  const options = page.getByRole('radiogroup', { name: '글자 크기' });
  const scale = page.locator('html');
  const bodySize = async () => page.locator('body').evaluate((body) => parseFloat(getComputedStyle(body).fontSize));
  await expect(options.getByRole('radio', { name: '크게 115%' })).toBeChecked();
  expect(await bodySize()).toBeCloseTo(18.4);
  const smallText = page.getByText('선택한 크기를 앱 전체에 적용하고 이 기기에 저장합니다.');
  expect(await smallText.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(14);
  expect(await page.getByRole('heading', { name: '월 관리' }).evaluate(
    (element) => parseFloat(getComputedStyle(element).fontSize),
  )).toBeGreaterThanOrEqual(16);
  await options.getByText('기본', { exact: true }).click();
  await expect(scale).toHaveAttribute('data-font-size', '100');
  expect(await bodySize()).toBeCloseTo(16);
  await options.getByText('매우 크게', { exact: true }).click();
  await expect(scale).toHaveAttribute('data-font-size', '130');
  expect(await bodySize()).toBeCloseTo(20.8);
  await page.reload();
  await expect(options.getByRole('radio', { name: '매우 크게 130%' })).toBeChecked();

  const checkLayout = async () => {
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      undersized: Array.from(document.querySelectorAll('button, a[class*="btn-"], label:has(input[type="radio"])'))
        .filter((element) => {
          const { width, height } = element.getBoundingClientRect();
          return width > 1 && height > 1 && (width < 44 || height < 44);
        })
        .map((element) => element.textContent?.trim() || element.getAttribute('aria-label')),
    }));
    expect(layout).toEqual({ width: 320, undersized: [] });
  };
  await checkLayout();

  await page.goto('./');
  const tile = page.getByRole('link', { name: `${card} 상세 보기` });
  await expect(tile.getByRole('heading', { name: card })).toBeVisible();
  await expect(tile).toContainText('876,543,210원');
  await checkLayout();
  await tile.click();
  await expect(page.getByRole('heading', { level: 1, name: card })).toBeVisible();
  expect(await page.getByRole('textbox', { name: '사용금액' }).evaluate(
    (element) => parseFloat(getComputedStyle(element).fontSize),
  )).toBeGreaterThanOrEqual(18);
  await checkLayout();

  await page.goto('./#/recurring');
  await page.getByRole('button', { name: '항목 추가' }).click();
  const dialog = page.getByRole('dialog', { name: '정기 결제 항목 추가' });
  await dialog.getByLabel('결제 항목명').fill('가나다라마바사아자차카타파하01234567890123456789');
  await dialog.getByLabel('예정 결제금액').fill('999999999');
  await page.setViewportSize({ width: 320, height: 420 });
  await checkLayout();
  await dialog.getByRole('button', { name: '추가' }).click();
  await expect(page.getByRole('region', { name: '정기 결제 요약' })).toContainText('999,999,999원');
  await checkLayout();

  await page.goto('./#/dinner-calculator');
  await page.getByRole('textbox', { name: '1인당 저녁식대' }).fill('12000');
  await page.getByRole('textbox', { name: '팀원' }).fill('14');
  await expect(page.getByText('총 저녁 회식 금액: 168,000원')).toBeVisible();
  await expect(scale).toHaveAttribute('data-font-size', '130');
  await checkLayout();
});

test('서비스 워커가 새 버전으로 교체되어도 저장된 실적과 글자 크기가 보존된다', async ({ page, context, baseURL }) => {
  if (!baseURL) throw new Error('Playwright의 미리보기 주소 설정이 필요합니다.');
  let updated = false;
  const server = createServer(async (request, response) => {
    try {
      const target = new URL(baseURL);
      target.pathname = new URL(request.url ?? '/', target).pathname;
      const asset = await fetch(target);
      const headers = { 'Content-Type': asset.headers.get('content-type') ?? '', 'Cache-Control': 'no-store' };
      if (updated && target.pathname.endsWith('/sw.js')) {
        response.writeHead(asset.status, headers).end(`${await asset.text()}\n// 테스트용 새 버전`);
      } else {
        response.writeHead(asset.status, headers).end(Buffer.from(await asset.arrayBuffer()));
      }
    } catch {
      response.writeHead(502).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const release = new URL(baseURL);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('테스트 서버 포트가 없습니다.');
    release.port = String(address.port);
    const session = await context.newCDPSession(page);
    const versions = new Map<string, string>();
    session.on('ServiceWorker.workerVersionUpdated', ({ versions: changes }) => {
      for (const worker of changes) {
        if (worker.scriptURL.startsWith(release.origin)) versions.set(worker.versionId, worker.status);
      }
    });
    await session.send('ServiceWorker.enable');
    await page.goto(new URL('#/cards/new', release).href);
    await page.getByLabel('카드 이름').fill('업데이트 보존 카드');
    await page.getByLabel('할인율 (%)').fill('10');
    await page.getByLabel('월 목표 실적 (원)').fill('100000');
    await page.getByRole('button', { name: '카드 추가' }).click();
    await enterCardAmount(page, '40000');
    await page.getByRole('button', { name: '사용금액 추가' }).click();
    await expect(page.getByText('40,000원 추가 완료')).toBeVisible();
    await page.goto(new URL('#/recurring', release).href);
    await page.getByRole('button', { name: '항목 추가' }).click();
    const addDialog = page.getByRole('dialog', { name: '정기 결제 항목 추가' });
    await addDialog.getByLabel('결제 항목명').fill('업데이트 보존 항목');
    await addDialog.getByLabel('예정 결제금액').fill('10000');
    await addDialog.getByRole('button', { name: '추가' }).click();
    await page.getByRole('button', { name: '업데이트 보존 항목 완료' }).click();
    await page.getByRole('dialog', { name: '정기 결제 완료 처리' })
      .getByRole('button', { name: '완료 처리' }).click();
    await expect(page.getByRole('button', { name: '업데이트 보존 항목 완료 취소' })).toBeVisible();
    await page.goto(new URL('#/dinner-calculator', release).href);
    await page.getByRole('textbox', { name: '팀비' }).fill('23000');
    await expect(page.getByText('입력값 자동 저장')).toBeVisible();
    await page.goto(new URL('#/settings', release).href);
    await page.getByRole('radiogroup', { name: '글자 크기' }).getByText('매우 크게', { exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-font-size', '130');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-font-size', '130');
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await expect.poll(() => [...versions.values()]).toContain('activated');
    const initialVersions = new Set(versions.keys());

    updated = true;
    const bundleBeforeUpdate = await page.locator('script[type=module][src]').getAttribute('src');
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return Boolean(registration.waiting);
    }), { timeout: 20_000 }).toBe(true);

    const prompt = page.getByRole('region', { name: '앱 업데이트' });
    // 글자 크기 라디오 입력에 포커스가 있는 동안에는 안내를 보류한다.
    await page.getByRole('radio', { name: '매우 크게 130%', exact: true }).focus();
    await page.waitForTimeout(1200);
    await expect(prompt).toHaveCount(0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(prompt).toBeVisible();

    // 대화상자가 열려 있으면 안내를 보류한다.
    await page.getByRole('button', { name: `새 달 시작 (${seoulMonthLabel(1)})` }).click();
    const monthDialog = page.getByRole('dialog', { name: '새 달을 시작할까요?' });
    await expect(monthDialog).toBeVisible();
    await expect(prompt).toHaveCount(0);
    await monthDialog.getByRole('button', { name: '취소' }).click();
    await expect(prompt).toBeVisible();

    // 나중에는 현재 버전을 유지하고, 앱 복귀 시 안내가 다시 나타난다.
    await prompt.getByRole('button', { name: '나중에' }).click();
    await expect(prompt).toHaveCount(0);
    await expect(page.locator('script[type=module][src]')).toHaveAttribute('src', bundleBeforeUpdate!);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: '지금 업데이트' }).click();
    await expect.poll(() => [...versions].filter(([id]) => !initialVersions.has(id)).map(([, status]) => status), { timeout: 20_000 })
      .toContain('activated');
    await page.goto(release.href);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-font-size', '130');
    await expect(page.getByRole('link', { name: '업데이트 보존 카드 상세 보기' })).toBeVisible();
    await expect(page.getByRole('region', { name: '전체 실적 요약' }).locator('dd')).toHaveText(['100,000', '50,000', '50,000']);
    await page.getByRole('link', { name: '정기 결제 항목' }).click();
    await expect(page.getByRole('button', { name: '업데이트 보존 항목 완료 취소' })).toBeVisible();
    await page.goto(new URL('#/settings', release).href);
    await page.getByRole('region', { name: '부가 기능' }).getByRole('link', { name: '팀 저녁식대 계산기' }).click();
    await expect(page.getByRole('textbox', { name: '팀비' })).toHaveValue('23000');
    await page.getByRole('button', { name: '뒤로 가기' }).click();
    await expect(page.getByRole('region', { name: '부가 기능' })).toBeVisible();
  } finally {
    await page.close();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
