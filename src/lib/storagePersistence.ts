export type StoragePersistenceStatus = 'granted' | 'denied' | 'unsupported' | 'unavailable';

interface StorageManagerLike {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

function storageManager(): StorageManagerLike | null {
  if (typeof navigator === 'undefined') return null;
  const storage = (navigator as Navigator & { storage?: StorageManagerLike }).storage;
  return storage && typeof storage.persisted === 'function' ? storage : null;
}

export async function getStoragePersistenceStatus(): Promise<StoragePersistenceStatus> {
  const storage = storageManager();
  if (!storage?.persisted) return 'unsupported';
  try {
    return (await storage.persisted()) ? 'granted' : 'denied';
  } catch {
    return 'unavailable';
  }
}

export async function requestStoragePersistence(): Promise<StoragePersistenceStatus> {
  const storage = storageManager();
  if (!storage?.persisted || typeof storage.persist !== 'function') return 'unsupported';
  try {
    return (await storage.persist()) ? 'granted' : 'denied';
  } catch {
    return 'unavailable';
  }
}
