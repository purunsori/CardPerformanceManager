import { afterEach, describe, expect, it, vi } from 'vitest';
import { getStoragePersistenceStatus, requestStoragePersistence } from './storagePersistence';

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(window.navigator, 'storage');
});

function defineStorage(storage: unknown) {
  Object.defineProperty(window.navigator, 'storage', { configurable: true, value: storage });
}

describe('storage persistence', () => {
  it('지원하지 않는 환경에서도 정상 상태로 처리한다', async () => {
    Reflect.deleteProperty(window.navigator, 'storage');
    await expect(getStoragePersistenceStatus()).resolves.toBe('unsupported');
    await expect(requestStoragePersistence()).resolves.toBe('unsupported');
  });

  it('현재 승인 상태와 요청 결과를 읽는다', async () => {
    defineStorage({ persisted: vi.fn().mockResolvedValue(true), persist: vi.fn().mockResolvedValue(true) });
    await expect(getStoragePersistenceStatus()).resolves.toBe('granted');
    await expect(requestStoragePersistence()).resolves.toBe('granted');
  });

  it('거부 또는 오류를 unavailable로 구분한다', async () => {
    defineStorage({ persisted: vi.fn().mockResolvedValue(false), persist: vi.fn().mockResolvedValue(false) });
    await expect(getStoragePersistenceStatus()).resolves.toBe('denied');
    await expect(requestStoragePersistence()).resolves.toBe('denied');

    defineStorage({ persisted: vi.fn().mockRejectedValue(new Error('오류')) });
    await expect(getStoragePersistenceStatus()).resolves.toBe('unavailable');
  });
});
