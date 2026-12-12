import { Link, Navigate, Outlet, useRouterState } from '@tanstack/react-router';
import { Button } from '../../components/ui/Button';
import { TabNavigation } from '../../components/ui/Tabs';
import { authClient, useCurrentUser } from '../../lib/auth';
import './Admin.css';

const TABS = [
  { to: '/admin/tournaments', label: 'Tournaments' },
  { to: '/admin/breakthroughs', label: 'Breakthroughs' },
  { to: '/admin/review', label: 'Review' },
  { to: '/admin/players', label: 'Players' },
  { to: '/admin/companies', label: 'Companies' },
  { to: '/admin/import', label: 'Import' },
  { to: '/admin/seeding', label: 'Seeding' },
  { to: '/admin/event-planner', label: 'Event planner' },
  { to: '/admin/event-operations', label: 'Run event' },
  { to: '/admin/settings', label: 'Settings' },
  { to: '/admin/accounts', label: 'Admins' },
] as const;

export function AdminLayout() {
  const { data: session, isPending } = authClient.useSession();
  const currentUser = useCurrentUser(session);
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  if (isPending || (session && currentUser.isPending))
    return <p className="loading-text">Checking access…</p>;
  if (!session) return <Navigate to="/login" />;
  if (currentUser.isError) return <p className="error-text">{currentUser.error.message}</p>;
  if (currentUser.data?.role !== 'admin') return <Navigate to="/" />;

  return (
    <div className="admin-layout">
      <div className="admin-header">
        <h1>Admin</h1>
        <Button asChild size="small">
          <Link to="/ui">UI guide</Link>
        </Button>
        <TabNavigation className="admin-tabs" aria-label="Admin sections" activeKey={pathname}>
          {TABS.map((tab) => (
            <Link key={tab.to} to={tab.to} className="ui-tab">
              {tab.label}
            </Link>
          ))}
        </TabNavigation>
      </div>
      <Outlet />
    </div>
  );
}
