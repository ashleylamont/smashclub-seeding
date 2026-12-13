import { opsSectionFromSearch, type OpsSection } from './opsWorkspace';
import { profileClaimSearch } from './profileClaim';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function eventId(value: unknown) {
  return typeof value === 'string' && value.length === 36 && uuid.test(value)
    ? value.toLowerCase()
    : undefined;
}

export type OperatorDestination = {
  operate: string;
  view?: OpsSection;
  station?: string;
  capture?: 'browser' | 'obs';
};

export function operatorDestination(
  search: Record<string, unknown>,
): OperatorDestination | undefined {
  const operate = eventId(search.operate);
  if (!operate) return;
  const view = opsSectionFromSearch(search.view);
  const station = view === 'broadcast' ? eventId(search.station) : undefined;
  const capture =
    view === 'broadcast' && (search.capture === 'browser' || search.capture === 'obs')
      ? search.capture
      : undefined;
  return { operate, view, station, capture };
}

export function loginSearch(search: Record<string, unknown>): Partial<OperatorDestination> & {
  claim?: string;
  crowdPicks?: string;
  play?: string;
  player?: string;
} {
  const { claim } = profileClaimSearch(search);
  const operator = claim ? undefined : operatorDestination(search);
  const crowdPicks = search.crowdPicks === 'home' ? 'home' : eventId(search.crowdPicks);
  const play = !claim && !operator && !crowdPicks ? eventId(search.play) : undefined;
  return {
    play,
    player: play ? eventId(search.player) : undefined,
    claim,
    operate: operator?.operate,
    view: operator?.view,
    station: operator?.station,
    capture: operator?.capture,
    crowdPicks: !claim && !operator ? crowdPicks : undefined,
  };
}

export function operatorPath({ operate, view, station, capture }: OperatorDestination) {
  const search = new URLSearchParams();
  if (capture) {
    if (station) search.set('station', station);
    if (capture === 'obs') search.set('source', 'obs');
    return `/capture/${operate}${search.size ? `?${search}` : ''}`;
  }
  if (view) search.set('view', view);
  if (station) search.set('station', station);
  return `/operate/${operate}${search.size ? `?${search}` : ''}`;
}
