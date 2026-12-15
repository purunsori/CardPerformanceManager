export function createId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  const randomPart = () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `${randomPart()}-${randomPart()}-${randomPart()}-${randomPart()}`;
}
