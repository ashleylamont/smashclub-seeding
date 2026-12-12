import { useId, useRef, useState } from 'react';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Field } from './ui/Field';
import { Notice } from './ui/Feedback';
import { includesPlayer, sortPlayerMatches } from '../lib/playerMatchView';
import { playerMatchProgress } from '../lib/playerHubView';
import { matchPresentation } from '../lib/matchPresentation';
import type { PublicPlayer } from '../lib/playerSelection';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';
import { canReport, attendeeCaption, latestFirst } from '../lib/attendeeMatches';
import { AttendeeScoreCard } from './AttendeeScoreCard';

export function EventReportDialog({
  hub,
  data,
  matchId,
  onClose,
}: {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  matchId?: string;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const target = data.matches.find(({ id }) => id === matchId);
  const first = data.settings.scoreReportingMode === 'first_report';
  const [selected, setSelected] = useState(() =>
    target && hub.player && includesPlayer(target, hub.player) && first ? hub.player : '',
  );
  const [selectedMatchId, setSelectedMatchId] = useState<string>();
  const [opener] = useState(() => document.activeElement);
  const input = useRef<HTMLInputElement>(null);
  const selectedHeading = useRef<HTMLElement>(null);
  const suggestions = useRef<HTMLDivElement>(null);
  const candidates = matchId
    ? hub.players.filter(({ id }) => target && includesPlayer(target, id))
    : hub.players;
  const normalized = query.trim().toLocaleLowerCase();
  const filtered = candidates.filter(({ label }) => label.toLocaleLowerCase().includes(normalized));
  const id = useId();
  const selectedName = hub.players.find(({ id }) => id === selected)?.name;
  const pinned = data.matches.find(({ id }) => id === selectedMatchId);
  const ownMatches = selected
    ? sortPlayerMatches(
        data,
        data.matches.filter((match) => includesPlayer(match, selected)),
      )
    : [];
  const nextId = playerMatchProgress(ownMatches, hub.closed).nextMatch?.id;
  const current = matchId
    ? target
    : selectedMatchId
      ? pinned
      : ownMatches.find(({ id }) => id === nextId);
  const pairingChanged =
    Boolean(matchId || selectedMatchId) && (!current || !includesPlayer(current, selected));
  if (selected && !selectedMatchId && current) setSelectedMatchId(current.id);
  const recent = first
    ? []
    : latestFirst(
        ownMatches.filter(({ status, id }) => status === 'complete' && id !== current?.id),
      ).slice(0, 3);
  const choose = (player: PublicPlayer) => {
    setSelected(player.id);
    const matches = sortPlayerMatches(
      data,
      data.matches.filter((match) => includesPlayer(match, player.id)),
    );
    setSelectedMatchId(target?.id ?? playerMatchProgress(matches, hub.closed).nextMatch?.id);
    requestAnimationFrame(() => selectedHeading.current?.focus());
  };
  return (
    <Dialog
      title="Submit match"
      description={selected ? undefined : 'Choose your name to find the pairing.'}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        if (selected) selectedHeading.current?.focus();
        else input.current?.focus();
      }}
      onCloseAutoFocus={(event) => {
        if (
          opener instanceof HTMLElement &&
          opener !== document.body &&
          opener.isConnected &&
          opener.getClientRects().length > 0 &&
          !(opener instanceof HTMLButtonElement && opener.disabled)
        )
          return;
        event.preventDefault();
        const header = document.getElementById('ladder-submit-match');
        if (header instanceof HTMLButtonElement && !header.disabled) header.focus();
        else document.getElementById('my-matches')?.focus();
      }}
      className="ladder-submit-dialog"
    >
      {!hub.canWrite && !(first && selected && current && !pairingChanged) && (
        <Notice tone={hub.reporter ? 'warning' : 'info'}>
          {hub.redeeming
            ? 'Opening your guest pass…'
            : !hub.playOpen
              ? 'Reporting is closed until the organisers open play.'
              : !hub.reporter
                ? 'Sign in or scan the venue guest reporting QR to submit your result.'
                : 'Reporting is interrupted. Check your pass or connection.'}
        </Notice>
      )}
      {!selected ? (
        <div className="ladder-name-choices">
          <Field
            ref={input}
            label="Find your name"
            value={query}
            placeholder="Search names"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && filtered.length) {
                event.preventDefault();
                suggestions.current?.querySelector('button')?.focus();
              } else if (event.key === 'Enter' && filtered.length === 1) {
                event.preventDefault();
                choose(filtered[0]!);
              }
            }}
            aria-controls={id}
          />
          <div
            id={id}
            className="ladder-name-options"
            ref={suggestions}
            role="group"
            aria-label="Matching entrants"
          >
            {filtered.map((player) => (
              <Button key={player.id} onClick={() => choose(player)}>
                {player.label}
                {player.companyCode ? ` · ${player.companyCode}` : ''}
              </Button>
            ))}
            {!filtered.length && (
              <p>No matching names found. Check the pairing or try another name.</p>
            )}
          </div>
        </div>
      ) : (
        <div className="ladder-report-body">
          <div className="ladder-report-selection">
            <strong ref={selectedHeading} tabIndex={-1}>
              {first && current && !pairingChanged ? (
                <>
                  <small>{attendeeCaption(current, data)}</small>
                  <span className="ladder-pairing">{matchPresentation(current).title}</span>
                </>
              ) : (
                selectedName
              )}
            </strong>
            <Button
              size="small"
              onClick={() => {
                setSelected('');
                setSelectedMatchId(undefined);
                setQuery('');
                requestAnimationFrame(() => input.current?.focus());
              }}
            >
              Change name
            </Button>
          </div>
          {current && !pairingChanged ? (
            <AttendeeScoreCard
              hub={hub}
              data={data}
              match={current}
              selectedPlayer={selected}
              inline={first}
              edit
            />
          ) : (
            <p>
              {pairingChanged
                ? 'The pairing changed. Choose your name again.'
                : 'No current pairing is available yet. Wait for the next match or an organiser’s call.'}
            </p>
          )}
          {recent.length > 0 && (
            <div className="ladder-dialog-history">
              <h3>Recent results</h3>
              {recent.map((match) => (
                <div key={match.id}>
                  <small>
                    {attendeeCaption(match, data)} · {matchPresentation(match).title} ·{' '}
                    {matchPresentation(match).result ?? `${match.score1}–${match.score2}`}
                  </small>
                  {!matchId && canReport(hub, data, match) && (
                    <Button onClick={() => setSelectedMatchId(match.id)}>Review result</Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
