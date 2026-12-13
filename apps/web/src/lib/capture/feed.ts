import { useEffect, useRef, useState } from 'react';
import { captureChannel, capturePacketSchema, type CapturePacket } from '@smashclub/shared';
import { trpc } from '../trpc';

// The detector samples at 5 Hz. Never queue old damage numbers behind a slow
// request. Send the latest observation and a heartbeat during quiet stretches.
export function usePublishFrame(packet?: CapturePacket) {
  const [failed, setFailed] = useState(false);
  const flight = useRef({ previous: '', sent: 0, busy: false, next: 0 });
  useEffect(() => {
    if (!packet) {
      flight.current = { previous: '', sent: 0, busy: false, next: 0 };
      return;
    }
    const state = flight.current;
    const now = performance.now();
    const json = JSON.stringify(packet);
    if (state.busy || now < state.next || (state.previous === json && now - state.sent < 1000))
      return;
    // Sampling drives delivery. Never publish a stale frame on a timer if a tab
    // is suspended, and never accumulate queued submissions on a slow uplink.
    state.busy = true;
    void trpc.eventOps.capture
      .mutate(packet)
      .then(
        () => {
          if (state !== flight.current) return;
          state.previous = json;
          state.sent = performance.now();
          setFailed(false);
        },
        () => {
          if (state !== flight.current) return;
          state.next = performance.now() + 1100;
          setFailed(true);
        },
      )
      .finally(() => {
        state.busy = false;
      });
  }, [packet]);
  return Boolean(packet) && failed;
}

// A browser source is strictly a consumer. No camera permissions, no OBS
// credentials and no reliance on shared browser storage or an operator session.
export function useStationFrame(planId: string, stationId?: string) {
  const [packet, setPacket] = useState<CapturePacket>();
  const [selected, setSelected] = useState(stationId);
  if (selected !== stationId) {
    setSelected(stationId);
    setPacket(undefined);
  }
  useEffect(() => {
    if (!stationId || typeof EventSource === 'undefined') return;
    const channel = captureChannel(planId, stationId);
    const events = new EventSource(`/api/live/${encodeURIComponent(channel)}`);
    let timeout: number;
    events.addEventListener('capture', (event: MessageEvent<string>) => {
      let json: unknown;
      try {
        json = JSON.parse(event.data);
      } catch {
        return;
      }
      const parsed = capturePacketSchema.safeParse(json);
      if (!parsed.success || parsed.data.planId !== planId || parsed.data.stationId !== stationId)
        return;
      setPacket(parsed.data);
      clearTimeout(timeout);
      timeout = window.setTimeout(() => setPacket(undefined), 3500);
    });
    events.addEventListener('error', () => setPacket(undefined));
    return () => {
      events.close();
      clearTimeout(timeout);
    };
  }, [planId, stationId]);
  return packet?.stationId === stationId && packet?.planId === planId ? packet : undefined;
}
