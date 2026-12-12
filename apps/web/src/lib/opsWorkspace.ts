import { useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { jumpToOpsControl } from './opsAttention';

export const OPS_SECTIONS = [
  { value: 'run', label: 'Run matches' },
  { value: 'players', label: 'Players' },
  { value: 'setup', label: 'Event setup' },
  { value: 'draw', label: 'Standings / draw' },
  { value: 'broadcast', label: 'Broadcast' },
  { value: 'history', label: 'History' },
  { value: 'settings', label: 'Settings' },
] as const;
export type OpsSection = (typeof OPS_SECTIONS)[number]['value'];

export const finalsPreviewControlId = 'native-finals-preview';
export const returnCallControlId = (matchId: string) => `return-call-${matchId}`;
export const stationQueueId = (stationId: string) => `station-queue-${stationId}`;
export const poolOrderControlId = (poolId: string) => `pool-order-${poolId}`;

export function opsSection(value: unknown): OpsSection {
  return opsSectionFromSearch(value) ?? 'run';
}

export function opsSectionFromSearch(value: unknown): OpsSection | undefined {
  return OPS_SECTIONS.find((section) => section.value === value)?.value;
}

function setupControl(id: string) {
  return id === 'station-controls' || id === 'dispatch-setup';
}

export function useOpsWorkspace() {
  const search = useSearch({ strict: false }) as { view?: string };
  const navigate = useNavigate();
  const hash = useLocation({ select: (location) => location.hash });
  const section = setupControl(hash) ? 'setup' : opsSection(search.view);
  const changeSection = (value: string) =>
    navigate({
      to: '.',
      search: (previous) => ({ ...previous, view: opsSection(value) }),
      resetScroll: false,
    });
  const openControl = async (id: string, value: OpsSection = 'run') => {
    await changeSection(setupControl(id) ? 'setup' : value);
    requestAnimationFrame(() => jumpToOpsControl(id));
  };
  return { section, changeSection, openControl };
}
