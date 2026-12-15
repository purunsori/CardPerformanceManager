import { MemoryRouter } from 'react-router-dom';
import { render, type RenderResult } from '@testing-library/react';
import { AppProvider } from '../app/AppProvider';
import { AppRoutes } from '../app/routes';

export function renderApp(initialPath = '/'): RenderResult {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AppProvider>
        <AppRoutes />
      </AppProvider>
    </MemoryRouter>,
  );
}
