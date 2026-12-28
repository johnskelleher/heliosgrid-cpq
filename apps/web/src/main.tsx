import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './app.css';
import { AppShell } from './components/AppShell';
import { CrmLog } from './routes/CrmLog';
import { QuoteEditor } from './routes/QuoteEditor';
import { QuotesList } from './routes/QuotesList';
import { Rules } from './routes/Rules';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <Navigate to="/quotes" replace /> },
      { path: 'quotes', element: <QuotesList /> },
      { path: 'quotes/new', element: <QuoteEditor /> },
      { path: 'quotes/:id', element: <QuoteEditor /> },
      { path: 'rules', element: <Rules /> },
      { path: 'crm', element: <CrmLog /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
