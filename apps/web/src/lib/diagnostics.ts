import type { monitorBrowser } from './monitoring';
// Importing the live router from a lazy chunk pulls page styles ahead of
// base controls in Vite's production build. Pass the existing instance in.
type Router = Parameters<typeof monitorBrowser>[2];
type Monitor = ReturnType<typeof monitorBrowser>;

// Loading diagnostics must never block the app, including when offline or
// when an extension blocks Sentry.
let ready: Promise<Monitor | undefined> | undefined;
export function startDiagnostics(router: Router) {
  return (ready ??= loadMonitor(router));
}
async function loadMonitor(router: Router) {
  try {
    const response = await fetch('/monitoring.json', { referrerPolicy: 'no-referrer' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
    const { dsn, environment } = await response.json();
    if (dsn && (environment === 'production' || environment === 'development')) {
      const { monitorBrowser } = await import('./monitoring');
      return monitorBrowser(dsn, environment, router);
    }
  } catch {
    // Monitoring is optional.
  }
}

export function onCaughtError(error: unknown) {
  console.error(error);
  void ready?.then((monitor) => monitor?.capture(error));
}

export function logConnection(
  message: 'Live updates interrupted' | 'Live updates restored' | 'Guest pass rejected',
) {
  void ready?.then((monitor) => monitor?.log(message));
}
