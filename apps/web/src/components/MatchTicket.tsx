import type { ReactNode } from 'react';
import './MatchTicket.css';

/** The match call and its destination stay together as play advances. */
export function MatchTicket({
  live,
  status,
  caption,
  player,
  opponent,
  location,
  action,
  stub,
}: {
  live: boolean;
  status: ReactNode;
  caption?: string;
  player?: string | null;
  opponent?: string | null;
  location?: string | null;
  action?: ReactNode;
  stub?: ReactNode;
}) {
  return (
    <div className="match-ticket" data-live={live || undefined}>
      <div className="ticket-call">
        <div className="ticket-meta">
          <strong>{status}</strong>
          {caption && <small>{caption}</small>}
        </div>
        {player && (
          <h3>
            {player}{' '}
            {opponent ? (
              <>
                <span>vs</span> {opponent}
              </>
            ) : (
              '· Awaiting opponent'
            )}
          </h3>
        )}
        {(location || action) && (
          <div className="ticket-destination">
            {location && <strong>{location}</strong>}
            {action}
          </div>
        )}
      </div>
      {stub}
    </div>
  );
}
