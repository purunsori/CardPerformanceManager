import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
}

/** 예기치 않은 렌더링 오류 시 흰 화면 대신 안내와 복구 버튼을 보여준다. */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('앱 렌더링 오류', error, info.componentStack);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="app-shell items-center justify-center p-6">
          <div role="alert" className="panel w-full text-center">
            <h1 className="text-lg font-bold">문제가 발생했습니다</h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              화면을 표시하는 중 오류가 발생했습니다. 저장된 데이터는 브라우저에 남아 있습니다.
            </p>
            <button type="button" className="btn-primary mt-4 w-full" onClick={this.handleReload}>
              다시 불러오기
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
