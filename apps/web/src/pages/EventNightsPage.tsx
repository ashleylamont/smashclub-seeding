import { PageHeader } from '../components/ui/PageHeader';
import { LoadingState, Notice } from '../components/ui/Feedback';
import { Button } from '../components/ui/Button';
import { Disclosure } from '../components/ui/Disclosure';
import { Link } from '@tanstack/react-router';
import { hasOpenCrowdPicks, usePublicEventNights } from '../lib/publicEvents';
import './EventNights.css';

const closed = (status: string) => ['complete', 'cancelled'].includes(status);
export function EventNightsPage() {
  const events = usePublicEventNights();
  const open = events.data?.filter((event) => !closed(event.status)) ?? [];
  const finished = events.data?.filter((event) => closed(event.status)) ?? [];
  return (
    <div className="event-nights">
      <PageHeader
        title="Events"
        description="Choose an event to find your matches and results. Scan the event QR to report scores as a guest."
        actions={
          <Button asChild>
            <Link to="/crowd-picks">Crowd Picks</Link>
          </Button>
        }
      />
      {events.isPending && <LoadingState>Loading published events…</LoadingState>}
      {events.isError && (
        <Notice tone="danger">
          The event list could not be refreshed.{' '}
          <Button size="small" onClick={() => void events.refetch()}>
            Try again
          </Button>
        </Notice>
      )}
      <section aria-label="Open event nights">
        <h2>Open events</h2>
        {!events.isPending && !events.isError && !open.length && (
          <p>{finished.length ? 'No open events right now.' : 'No events are published yet.'}</p>
        )}
        <div className="event-nights-grid">
          {open.map((event) => (
            <article className="card" key={event.id}>
              <h3>{event.name}</h3>
              <p>
                {new Date(event.eventDate).toLocaleDateString(undefined, { dateStyle: 'medium' })} ·{' '}
                {event.status.replaceAll('_', ' ')}
              </p>
              <div className="ui-actions">
                <Button asChild variant="primary">
                  <Link to="/play/$planId" params={{ planId: event.id }}>
                    Open event
                  </Link>
                </Button>
                {hasOpenCrowdPicks(event) && (
                  <Button asChild>
                    <Link to="/play/$planId" params={{ planId: event.id }} hash="crowd-picks">
                      Make a Crowd Pick
                    </Link>
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
      {finished.length > 0 && (
        <Disclosure title={<> Recent finished events ({finished.length}) </>}>
          <div className="event-nights-grid">
            {finished.map((event) => (
              <article className="card" key={event.id}>
                <h3>{event.name}</h3>
                <p>
                  {new Date(event.eventDate).toLocaleDateString(undefined, { dateStyle: 'medium' })}{' '}
                  · {event.status === 'cancelled' ? 'Cancelled' : 'Finished'}
                </p>
                {event.status === 'cancelled' ? (
                  <a href={`/play/${event.id}`}>View event →</a>
                ) : (
                  <Button asChild>
                    <a href={`/play/${event.id}#event-archive`}>View archive</a>
                  </Button>
                )}
              </article>
            ))}
          </div>
        </Disclosure>
      )}
    </div>
  );
}
