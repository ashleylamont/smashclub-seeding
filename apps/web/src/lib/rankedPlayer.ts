import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useLocation, useRouter } from '@tanstack/react-router';
import { useDeferredValue, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { trpc } from './trpc';

declare module '@tanstack/react-router' {
  interface HistoryState {
    fromRankings?: boolean;
  }
}

export function rankedProfileState() {
  return { fromRankings: true };
}

// Charts measure their containers on mount. Keep that work and the long
// match log off the first commit so the name can start moving straight away.
export function RankingDetail({ children }: { children: ReactNode }) {
  return useDeferredValue(true, false) ? children : null;
}

export function playerQuery(playerId: string) {
  return queryOptions({
    queryKey: ['player', playerId],
    queryFn: () => trpc.public.player.query({ playerId, verifiedFits: true }),
  });
}

// Only the two adjacent history entries share a name. Direct loads and the
// Home link have no return position. Never carry profile data between pages.
interface Visit {
  boardKey: string;
  playerId: string;
  row: DOMRect;
  started?: number;
  returning?: DOMRect;
}
let visit: Visit | undefined;

// A direct visit, modified click or newly opened tab should follow the
// real link. Only pop an entry that was pushed by a rankings link.
export function useRankingsReturn() {
  const { history } = useRouter();
  const fromRankings = useLocation({ select: ({ state }) => state.fromRankings });
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      !fromRankings ||
      !history.canGoBack() ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    history.back();
  };
}

function rankingLink(playerId: string) {
  return document.querySelector<HTMLAnchorElement>(
    `.board-link[data-player="${CSS.escape(playerId)}"]`,
  );
}

function flyName(node: HTMLElement, from: DOMRect, started?: number) {
  if (
    started === undefined ||
    !matchMedia('(prefers-reduced-motion: no-preference)').matches ||
    performance.now() - started > 1250 ||
    from.bottom <= 0 ||
    from.top >= innerHeight ||
    !from.width ||
    !node.animate
  )
    return;
  const to = node.getBoundingClientRect();
  // A long or wrapped alias has no matching silhouette. Keep it fully legible.
  const scale = from.width / to.width;
  if (
    !to.width ||
    node.scrollWidth > node.clientWidth ||
    to.height > parseFloat(getComputedStyle(node).lineHeight) * 1.5 ||
    Math.abs(from.height - to.height * scale) > from.height * 0.65
  )
    return;
  node.classList.add('profile-travel');
  const flight = node.animate(
    [
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scale})` },
      { transform: 'none' },
    ],
    { duration: 315, easing: 'cubic-bezier(0.3, 0.54, 0.24, 1)' },
  );
  const clear = () => node.classList.remove('profile-travel');
  flight.addEventListener('finish', clear, { once: true });
  flight.addEventListener('cancel', clear, { once: true });
}

// The router resets scroll on its onRendered event. A cached profile may
// mount before that event, while a cold request will finish after it.
function afterScroll(router: ReturnType<typeof useRouter>, ready: () => void) {
  if (router.state.resolvedLocation?.state.__TSR_key === router.state.location.state.__TSR_key) {
    const frame = requestAnimationFrame(ready);
    return () => cancelAnimationFrame(frame);
  }
  const unsubscribe = router.subscribe('onRendered', () => {
    unsubscribe();
    ready();
  });
  return unsubscribe;
}

export function useRankedPlayer() {
  const router = useRouter();
  const client = useQueryClient();
  const timer = useRef<number>(undefined);
  const cancel = () => window.clearTimeout(timer.current);
  const prepare = (id: string) => {
    cancel();
    // A pointer passing through the list should not fetch every match log.
    timer.current = window.setTimeout(() => void client.prefetchQuery(playerQuery(id)), 160);
  };

  useLayoutEffect(() => {
    const boardKey = router.state.location.state.__TSR_key;
    const previous = visit;
    const stop = afterScroll(router, () => {
      if (!previous || previous !== visit || previous.boardKey !== boardKey) return;
      visit = undefined;
      const link = rankingLink(previous.playerId);
      const name = link?.querySelector<HTMLElement>('.identity-name');
      if (!link || !name) return;
      window.scrollBy({
        top: name.getBoundingClientRect().top - previous.row.top,
        behavior: 'instant',
      });
      link.focus({ preventScroll: true });
      if (previous.returning) flyName(name, previous.returning, previous.started);
    });
    return () => {
      stop();
      window.clearTimeout(timer.current);
    };
  }, [router]);

  function depart(link: HTMLAnchorElement) {
    const boardKey = router.state.location.state.__TSR_key;
    const playerId = link.dataset.player;
    if (!boardKey || !playerId) return;
    const name = rankingLink(playerId)?.querySelector<HTMLElement>('.identity-name');
    if (!name) return;
    visit = {
      boardKey,
      playerId,
      row: name.getBoundingClientRect(),
      started: name.scrollWidth > name.clientWidth ? undefined : performance.now(),
    };
  }

  return { prepare, cancel, depart };
}

export function useProfileName(playerId: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  const router = useRouter();
  useLayoutEffect(() => {
    const previous = visit;
    const node = heading.current;
    if (!previous || !node || previous.playerId !== playerId) return;
    // A cached profile may paint before the router restores scroll.
    if (previous.started !== undefined) node.classList.add('profile-pending');
    const stop = afterScroll(router, () => {
      node.classList.remove('profile-pending');
      if (visit !== previous) return;
      flyName(node, previous.row, previous.started);
    });
    const unsubscribe = router.subscribe('onBeforeNavigate', ({ toLocation, fromLocation }) => {
      if (toLocation.state.__TSR_key === previous.boardKey) {
        visit = {
          ...previous,
          returning: node.getBoundingClientRect(),
          started: performance.now(),
        };
      } else if (toLocation.pathname !== fromLocation?.pathname) {
        visit = undefined;
      }
    });
    return () => {
      node.classList.remove('profile-pending');
      unsubscribe();
      stop();
    };
  }, [playerId, router]);
  return heading;
}
