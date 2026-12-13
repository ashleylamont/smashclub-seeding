import type { monitorBrowser } from './monitoring';
type Monitor = ReturnType<typeof monitorBrowser>;

// Loading diagnostics must never block the app, including when offline or
// when an extension blocks Sentry.
let ready: Promise<Monitor | undefined> | undefined;
export function startDiagnostics() {
  return (ready ??= loadMonitor());
}
async function loadMonitor() {
  try {
    const response = await fetch('/monitoring.json', { referrerPolicy: 'no-referrer' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
    const { dsn, environment } = await response.json();
    if (dsn && (environment === 'production' || environment === 'development')) {
      const { monitorBrowser } = await import('./monitoring');
      return monitorBrowser(dsn, environment);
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
