import type { Highlight } from '../lib/capture/types';
import { useEffect, useRef, useState } from 'react';
import { Disclosure } from './ui/Disclosure';
import { Button } from './ui/Button';
import { Notice } from './ui/Feedback';
import { Select, SelectItem } from './ui/Select';
import { Input } from './ui/Input';
import { ObsInput } from './ObsInput';

export type Source = 'display' | 'device' | 'obs' | 'file';
function stop(stream?: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop());
}

export function CaptureSource({
  mode,
  change,
  stream,
  onStream,
  phase,
  winId,
  highlight,
  mark,
}: {
  mode: Source;
  change: (mode: Source) => void;
  stream: MediaStream | null;
  onStream: (s: MediaStream | null) => void;
  phase?: string;
  winId?: string;
  highlight?: Highlight;
  mark: (text: string) => void;
}) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(0);
  const file = useRef<HTMLVideoElement>(null);
  const fileUrl = useRef('');
  useEffect(() => {
    if (mode !== 'device') return;
    const list = () =>
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then((items) =>
          setDevices(items.filter((item) => item.kind === 'videoinput' && item.deviceId)),
        )
        .catch(() => setDevices([]));
    list();
    navigator.mediaDevices?.addEventListener('devicechange', list);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', list);
  }, [mode, stream]);
  useEffect(
    () => () => {
      pending.current++;
      URL.revokeObjectURL(fileUrl.current);
    },
    [],
  );
  useEffect(() => {
    if (!stream || mode === 'obs') return;
    const track = stream.getVideoTracks()[0];
    function ended() {
      onStream(null);
    }
    track?.addEventListener('ended', ended);
    if (!track || track.readyState === 'ended') ended();
    return () => {
      track?.removeEventListener('ended', ended);
      stop(stream);
    };
  }, [stream, onStream, mode]);
  async function start(input?: File) {
    const attempt = ++pending.current;
    setBusy(true);
    setError('');
    try {
      let result: MediaStream;
      if (input) {
        const video = file.current as HTMLVideoElement & { captureStream?: () => MediaStream };
        if (!video?.captureStream) throw new Error();
        URL.revokeObjectURL(fileUrl.current);
        video.src = fileUrl.current = URL.createObjectURL(input);
        await video.play();
        result = video.captureStream();
      } else if (mode === 'device') {
        result = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: device ? { exact: device } : undefined,
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });
      } else {
        result = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      }
      if (attempt === pending.current) onStream(result);
      else stop(result);
    } catch {
      if (attempt === pending.current)
        setError(
          input
            ? 'Unable to play this file. Try an MP4 or WebM in Chrome.'
            : 'No video received. Check browser permissions and that the input is available.',
        );
    } finally {
      if (attempt === pending.current) setBusy(false);
    }
  }
  function end() {
    pending.current++;
    file.current?.pause();
    URL.revokeObjectURL(fileUrl.current);
    if (file.current) file.current.removeAttribute('src');
    onStream(null);
  }
  return (
    <>
      <label className="ui-field">
        Game source
        <Select
          value={mode}
          disabled={busy || Boolean(stream)}
          onValueChange={(value) => {
            setError('');
            change(value as Source);
          }}
        >
          <SelectItem value="display">Tab or window</SelectItem>
          <SelectItem value="device">Capture card or virtual camera</SelectItem>
          <SelectItem value="obs">OBS Studio</SelectItem>
          <SelectItem value="file">Rehearsal file</SelectItem>
        </Select>
      </label>
      {mode === 'obs' ? (
        <ObsInput
          onStream={onStream}
          phase={phase}
          winId={winId}
          highlight={highlight}
          mark={mark}
        />
      ) : (
        <>
          {mode === 'device' && !stream && (
            <>
              <label className="ui-field">
                Video input
                <Select value={device} disabled={busy} onValueChange={setDevice}>
                  <SelectItem value="">Default video input</SelectItem>
                  {devices.map((d, i) => (
                    <SelectItem key={d.deviceId} value={d.deviceId}>
                      {d.label || `Video input ${i + 1}`}
                    </SelectItem>
                  ))}
                </Select>
              </label>
              <p className="muted">Video only. Allow camera access to list all inputs.</p>
            </>
          )}
          {mode === 'file' && <video muted playsInline hidden ref={file} onEnded={end} />}
          {stream ? (
            <Button onClick={end}>Stop capture</Button>
          ) : mode === 'file' ? (
            <label className="ui-field">
              Local video · preview only
              <Input
                type="file"
                accept="video/*"
                disabled={busy}
                onChange={(event) => {
                  const f = event.target.files?.[0];
                  event.target.value = '';
                  if (f) void start(f);
                }}
              />
            </label>
          ) : (
            <Button pending={busy} variant="primary" onClick={() => void start()}>
              {mode === 'device' ? 'Start video input' : 'Share tab or window'}
            </Button>
          )}
          {stream && mode !== 'file' && (
            <Disclosure key={stream.id} title="OBS scenes and replays">
              <ObsInput phase={phase} winId={winId} highlight={highlight} mark={mark} />
            </Disclosure>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
        </>
      )}
    </>
  );
}
