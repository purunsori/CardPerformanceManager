export function hasActiveWork(): boolean {
  if (document.querySelector('[role="dialog"]')) return true;
  if (document.querySelector('button[aria-busy="true"]')) return true;
  const active = document.activeElement;
  return Boolean(
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement ||
    (active instanceof HTMLInputElement && !active.disabled) ||
    (active instanceof HTMLElement && active.isContentEditable),
  );
}
