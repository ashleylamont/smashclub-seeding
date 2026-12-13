import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { Layout } from './components/Layout';
import { PageHeader } from './components/ui/PageHeader';
import { LoadingState } from './components/ui/Feedback';
import { trpc } from './lib/trpc';
import { LeaderboardPage } from './pages/LeaderboardPage';
import { PlayerPage } from './pages/PlayerPage';
import { TournamentsPage } from './pages/TournamentsPage';
import { TournamentPage } from './pages/TournamentPage';
import { EventPage } from './pages/EventPage';
import { RecapPage } from './pages/RecapPage';
import { EventLivePage, EventOverlayPage } from './pages/EventLivePage';
import { AdminEventOperationsPage } from './pages/admin/AdminEventOperationsPage';
import { EventOperatorPage } from './pages/EventOperatorPage';
import { EventNightsPage } from './pages/EventNightsPage';
import { EventShortLinkError } from './pages/EventShortLinkError';
import { PlayerEventPage } from './pages/PlayerEventPage';
import { GuestEventPage } from './pages/GuestEventPage';
import { VenuePage } from './pages/VenuePage';
import { LoginPage } from './pages/LoginPage';
import { MePage } from './pages/MePage';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AdminTournamentsPage } from './pages/admin/AdminTournamentsPage';
import { AdminReviewPage } from './pages/admin/AdminReviewPage';
import { AdminPlayersPage } from './pages/admin/AdminPlayersPage';
import { AdminCompaniesPage } from './pages/admin/AdminCompaniesPage';
import { AdminImportPage } from './pages/admin/AdminImportPage';
import { AdminSeedingPage } from './pages/admin/AdminSeedingPage';
import { AdminEventPlannerPage } from './pages/admin/eventPlanner/AdminEventPlannerPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';
import { AdminAccountsPage } from './pages/admin/AdminAccountsPage';
import { AdminBreakthroughPage } from './pages/admin/AdminBreakthroughPage';
import { opsSection, opsSectionFromSearch } from './lib/opsWorkspace';
import { playerIdFromSearch, profileClaimSearch } from './lib/profileClaim';
import { loginSearch } from './lib/operatorDestination';
import { breakthroughSearch } from './lib/breakthrough';

const rootRoute = createRootRoute({ component: Layout });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: LeaderboardPage,
});

const headToHeadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/head-to-head',
  validateSearch: (search: Record<string, unknown>): { first?: string; second?: string } => ({
    first: playerIdFromSearch(search.first),
    second: playerIdFromSearch(search.second),
  }),
  component: lazyRouteComponent(() => import('./pages/HeadToHeadPage'), 'HeadToHeadPage'),
});

const crowdPicksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/crowd-picks',
  component: lazyRouteComponent(() => import('./pages/CrowdPicksPage'), 'CrowdPicksPage'),
});

const crowdMatchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/crowd-picks/matches/$planId/$matchId',
  component: lazyRouteComponent(() => import('./pages/CrowdPickDetailsPage'), 'CrowdMatchPage'),
});

const crowdSpectatorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/crowd-picks/spectators/$spectatorId',
  component: lazyRouteComponent(() => import('./pages/CrowdPickDetailsPage'), 'CrowdSpectatorPage'),
});

const playerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/players/$playerId',
  component: PlayerPage,
});

const tournamentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tournaments',
  component: TournamentsPage,
});

const tournamentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tournaments/$slug',
  component: TournamentPage,
});

const eventRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/events/$slug',
  component: EventPage,
});

/**
 * Venue mode. Nested under the tournament so the URL reads as a view of that
 * bracket; it hides the app shell itself rather than living outside the root
 * layout, which keeps every other route's chrome untouched.
 */
const venueRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tournaments/$slug/live',
  component: VenuePage,
});

/**
 * A night's recap. Addressed by a tournament slug rather than a date so an
 * existing bracket link maps onto it, and any bracket of the evening resolves
 * to the same night.
 */
const recapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/recaps/$slug',
  component: RecapPage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: loginSearch,
  component: LoginPage,
});

const meRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/me',
  validateSearch: profileClaimSearch,
  component: MePage,
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  component: AdminLayout,
});

const adminIndexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/admin/tournaments' });
  },
});

const adminTournamentsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/tournaments',
  component: AdminTournamentsPage,
});

const adminReviewRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/review',
  component: AdminReviewPage,
});

const adminPlayersRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/players',
  component: AdminPlayersPage,
});

const adminCompaniesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/companies',
  component: AdminCompaniesPage,
});

const adminImportRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/import',
  component: AdminImportPage,
});

const adminSeedingRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/seeding',
  component: AdminSeedingPage,
});

/**
 * Which plan and which step are in the URL, not in component state. An event is
 * run off this screen by more than one person — the organiser sets it up on a
 * laptop, somebody else records pool results on a phone — so a refresh, a
 * back button or a pasted link has to land on the same place.
 */
const adminEventPlannerRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/event-planner',
  component: AdminEventPlannerPage,
  validateSearch: (search: Record<string, unknown>): { plan?: string; step?: string } => ({
    ...(typeof search.plan === 'string' && search.plan !== '' ? { plan: search.plan } : {}),
    ...(typeof search.step === 'string' && search.step !== '' ? { step: search.step } : {}),
  }),
});

const adminSettingsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/settings',
  component: AdminSettingsPage,
});

const adminFeedbackRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/review/feedback',
  component: lazyRouteComponent(
    () => import('./pages/admin/AdminFeedbackPage'),
    'AdminFeedbackPage',
  ),
});

const adminAccountsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/accounts',
  component: AdminAccountsPage,
});

const adminBreakthroughRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/breakthroughs',
  component: AdminBreakthroughPage,
  validateSearch: breakthroughSearch,
});

const eventLiveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live/$planId',
  component: EventLivePage,
});
const captureRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/capture/$planId',
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.station === 'string' ? { station: search.station } : {}),
    ...(search.source === 'obs' ? { source: 'obs' as const } : {}),
  }),
  component: lazyRouteComponent(() => import('./pages/CapturePage'), 'CapturePage'),
});
const eventOverlayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/overlay/$planId',
  component: EventOverlayPage,
});
const eventGuestRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/guest/$planId',
  component: GuestEventPage,
});
const eventNightsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/play',
  component: EventNightsPage,
});
const eventPlayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/play/$planId',
  component: PlayerEventPage,
});
const eventShortLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/e/$code',
  beforeLoad: async ({ params, location }) => {
    const { planId } = await trpc.eventOps.resolvePublicCode.query({ code: params.code });
    throw redirect({
      to: '/play/$planId',
      params: { planId },
      search: () => location.search,
      hash: location.hash,
      replace: true,
    });
  },
  pendingComponent: () => (
    <>
      <PageHeader title="Open event" />
      <LoadingState>Opening event…</LoadingState>
    </>
  ),
  errorComponent: EventShortLinkError,
});

const eventOperateRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/operate/$planId',
  component: EventOperatorPage,
  validateSearch: (search: Record<string, unknown>) => ({
    view: opsSectionFromSearch(search.view),
    ...(typeof search.station === 'string' ? { station: search.station } : {}),
  }),
});
const adminEventOperationsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/event-operations',
  component: AdminEventOperationsPage,
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.plan === 'string' ? { plan: search.plan } : {}),
    ...(typeof search.station === 'string' ? { station: search.station } : {}),
    view: opsSection(search.view),
  }),
});

const uiGalleryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ui',
  component: lazyRouteComponent(() => import('./pages/UiGalleryPage'), 'UiGalleryPage'),
});

const privacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/privacy',
  component: lazyRouteComponent(() => import('./pages/PrivacyPage'), 'PrivacyPage'),
});

const changelogRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/changelog',
  component: lazyRouteComponent(() => import('./pages/ChangelogPage'), 'ChangelogPage'),
});

const routeTree = rootRoute.addChildren([
  privacyRoute,
  changelogRoute,
  uiGalleryRoute,
  eventNightsRoute,
  eventLiveRoute,
  eventOverlayRoute,
  captureRoute,
  eventPlayRoute,
  eventShortLinkRoute,
  eventOperateRoute,
  eventGuestRoute,
  indexRoute,
  playerRoute,
  headToHeadRoute,
  crowdPicksRoute,
  crowdMatchRoute,
  crowdSpectatorRoute,
  tournamentsRoute,
  tournamentRoute,
  eventRoute,
  venueRoute,
  recapRoute,
  loginRoute,
  meRoute,
  adminRoute.addChildren([
    adminIndexRoute,
    adminTournamentsRoute,
    adminBreakthroughRoute,
    adminReviewRoute,
    adminPlayersRoute,
    adminCompaniesRoute,
    adminImportRoute,
    adminSeedingRoute,
    adminEventPlannerRoute,
    adminEventOperationsRoute,
    adminSettingsRoute,
    adminAccountsRoute,
    adminFeedbackRoute,
  ]),
]);

export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
