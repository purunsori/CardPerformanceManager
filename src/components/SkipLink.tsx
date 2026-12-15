export function SkipLink() {
  return (
    <button
      type="button"
      className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      onClick={() => {
        const main = document.getElementById('main');
        main?.focus();
      }}
    >
      본문으로 건너뛰기
    </button>
  );
}
