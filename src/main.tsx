import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

// 서비스 워커 등록과 업데이트 안내는 AppProvider의 안내 컴포넌트가 담당한다.
// 정적 자산만 캐시하며 IndexedDB 데이터는 업데이트 후에도 보존된다.

const container = document.getElementById('root');
if (!container) {
  throw new Error('#root 요소를 찾을 수 없습니다.');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
