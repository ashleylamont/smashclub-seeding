import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Dialog } from './ui/Dialog';
import { eventPlayers } from '../lib/playerSelection';
import { trpc } from '../lib/trpc';
import { SearchSelect } from './ui/SearchSelect';
import { Link } from '@tanstack/react-router';
import { liveEventNights, usePublicEventNights } from '../lib/publicEvents';
import { useNow } from '../lib/useNow';
import { Button } from './ui/Button';
import './LiveEventEntry.css';

/** Public entry to the existing player hub, including any saved venue pass. */
export function LiveEventEntry() {
  const events = usePublicEventNights();
  const now = useNow(15_000);
  const live = liveEventNights(events.data ?? [], now);
  const active = !events.isError && live.length > 0;
  return (
    <section
      className={`home-live${active ? ' home-live-active' : ''}`}
      aria-labelledby="home-live-title"
    >
      <div className="home-live-heading">
        <h2 id="home-live-title" className={active ? undefined : 'visually-hidden'}>
          {active && (
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="2.5" fill="currentColor" />
              <path
                d="M6 6a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M3.5 3.5a9 9 0 0 0 0 13m13-13a9 9 0 0 1 0 13"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          )}
          Currently live
        </h2>
        <Link to="/play" className="home-live-browse">
          All events →
        </Link>
      </div>
      {events.isPending ? (
        <p className="muted" role="status">
          Checking for live tournaments…
        </p>
      ) : events.isError ? (
        <p role="alert">
          Live events could not be refreshed.{' '}
          <Button variant="plain" className="link-button" onClick={() => void events.refetch()}>
            Try again
          </Button>
        </p>
      ) : live.length === 0 ? (
        <p className="muted">No tournament is live right now.</p>
      ) : (
        <>
          {live.length > 1 && (
            <p className="muted">{live.length} live tournaments · choose yours.</p>
          )}
          <ul className="home-live-events">
            {live.map((event) => (
              <li key={event.id}>
                <div className="home-live-identity" id={`home-live-${event.id}`}>
                  <h3>{event.name}</h3>
                  <p className="muted">
                    {event.competitionFormat === 'doubles' ? 'Doubles' : 'Singles'} ·{' '}
                    {new Date(event.eventDate).toLocaleDateString(undefined, {
                      dateStyle: 'medium',
                    })}
                  </p>
                </div>
                <div className="home-live-actions">
                  <Button asChild>
                    <Link
                      to="/play/$planId"
                      params={{ planId: event.id }}
                      aria-describedby={`home-live-${event.id}`}
                    >
                      Open live tournament
                    </Link>
                  </Button>
                  <FindMatch planId={event.id} name={event.name} />
                  {event.twitchPromotion && Date.parse(event.twitchPromotion.expiresAt) > now && (
                    <a
                      href={`https://www.twitch.tv/${event.twitchPromotion.channel}`}
                      target="_blank"
                      rel="noreferrer"
                      aria-describedby={`home-live-${event.id}`}
                    >
                      Watch on Twitch
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Only fetch the roster for the event the visitor opens. The public query
 * contains no guest credentials or private reports. */
function FindMatch({ planId, name }: { planId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const snapshot = useQuery({
    queryKey: ['eventOpsPublic', planId],
    queryFn: () => trpc.eventOps.snapshot.query({ planId }),
    enabled: open,
    retry: false,
  });
  const players =
    open && snapshot.data ? eventPlayers(snapshot.data.matches, snapshot.data.entrants, true) : [];
  return (
    <Dialog
      title="Find my match"
      description={name}
      trigger={
        <Button variant="primary" aria-describedby={`home-live-${planId}`}>
          <svg
            aria-hidden="true"
            width="17"
            height="17"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="8" cy="8" r="6" />
            <path d="m12.5 12.5 6 6" />
          </svg>
          Find my match
        </Button>
      }
      open={open}
      onOpenChange={setOpen}
      className="home-find-match"
    >
      {snapshot.isError ? (
        <p role="alert">
          Couldn’t load names. <Button onClick={() => void snapshot.refetch()}>Retry</Button>
        </p>
      ) : snapshot.isPending ? (
        <p role="status">Loading players…</p>
      ) : !players.length ? (
        <p>No pairings have been published yet.</p>
      ) : (
        <SearchSelect
          focusOnMount
          label="Player or team"
          placeholder="Start typing a name"
          value=""
          options={players.map(({ label, id, companyCode }) => ({
            value: id,
            label: companyCode ? `${label} · ${companyCode}` : label,
          }))}
          onChange={(id) => {
            if (id)
              window.location.assign(
                `/play/${encodeURIComponent(planId)}?player=${encodeURIComponent(id)}`,
              );
          }}
        />
      )}
    </Dialog>
  );
}
