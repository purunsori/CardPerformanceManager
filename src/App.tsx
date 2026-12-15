import { HashRouter } from 'react-router-dom';
import { AppProvider } from './app/AppProvider';
import { ErrorBoundary } from './app/ErrorBoundary';
import { AppRoutes } from './app/routes';

export function App() {
  return (
    <ErrorBoundary>
      <HashRouter>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </HashRouter>
    </ErrorBoundary>
  );
}
