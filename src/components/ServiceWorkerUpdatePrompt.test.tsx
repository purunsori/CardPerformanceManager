import { afterEach, describe, expect, it } from 'vitest';
import { hasActiveWork } from '../lib/activeWork';

afterEach(() => {
  document.body.innerHTML = '';
  document.body.focus();
});

describe('서비스 워커 업데이트 보류', () => {
  it('입력 중이거나 대화상자가 열려 있으면 업데이트 안내를 보류한다', () => {
    expect(hasActiveWork()).toBe(false);

    document.body.innerHTML = '<input value="입력 중" />';
    const input = document.querySelector('input')!;
    input.focus();
    expect(hasActiveWork()).toBe(true);

    document.body.innerHTML = '<div role="dialog"></div>';
    expect(hasActiveWork()).toBe(true);
  });

  it('저장 중 버튼이 있으면 업데이트 안내를 보류한다', () => {
    document.body.innerHTML = '<button aria-busy="true">저장 중...</button>';
    expect(hasActiveWork()).toBe(true);
    document.body.innerHTML = '<button aria-busy="false">저장</button>';
    expect(hasActiveWork()).toBe(false);
  });
});
