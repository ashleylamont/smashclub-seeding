import { useCallback, useEffect, useRef, useState } from 'react';
import { downloadBlob } from '../shareCard';
import { timecode } from './recording';
import type { Highlight } from './types';

function readLog(key: string) {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

// Keep markers independent of both encoders. A failed save, a stopped replay
// buffer or two moments sharing one clip must not lose the original time.
export function useCaptureTimestamps(
  scope: string,
  stream: MediaStream | null,
  station: string,
  moment?: Highlight,
) {
  const key = `nemesis.capture.times.${scope}`;
  const [log, setLog] = useState(() => readLog(key));
  const [volatile, setVolatile] = useState(false);
  const started = useRef(0);
  const last = useRef<string>(undefined);
  useEffect(() => {
    if (stream) started.current = performance.now();
  }, [stream]);
  const contents = useRef(log);
  const mark = useCallback(
    (text: string) => {
      const now = new Date();
      const elapsed = timecode((performance.now() - started.current) / 1000);
      const local = now.toLocaleString('en-AU', { hour12: false, timeZoneName: 'short' });
      const entry = [local, now.toISOString(), elapsed, station, text]
        .map((s) => s.replaceAll(/\s+/g, ' '))
        .join('  |  ');
      contents.current += `${entry}\n`;
      setLog(contents.current);
      try {
        sessionStorage.setItem(key, contents.current);
        setVolatile(false);
      } catch {
        setVolatile(true);
      }
    },
    [key, station],
  );
  useEffect(() => {
    if (!stream || !moment || last.current === moment.id) return;
    last.current = moment.id;
    mark(moment.text);
  }, [stream, moment, mark]);
  const exportLog = () => {
    const header = 'Local time  |  UTC  |  From input start  |  Station  |  Moment\n';
    downloadBlob(
      new Blob([header, log], { type: 'text/plain;charset=utf-8' }),
      `nemesis-moments-${Date.now()}.txt`,
    );
  };
  return { mark, volatile, download: log ? exportLog : undefined };
}
