import { useEffect, useMemo, useRef, useState } from 'react';
import type { Highlight } from '../lib/capture/types';
import { useConfirmation } from '../lib/confirmation';
import {
  capacity,
  minimumSpace,
  startRecording,
  captions,
  timecode,
  type CaptureClip,
  type ClipCue,
  type RecordingMode,
} from '../lib/capture/recording';
import { canChooseFolder, chooseClipFolder, writeClip } from '../lib/capture/clipFolder';
import { downloadBlob } from '../lib/shareCard';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Field } from './ui/Field';
import { Select, SelectItem } from './ui/Select';
import { Switch } from './ui/Switch';
import { Notice } from './ui/Feedback';
import './CaptureRecording.css';

type Recording = CaptureClip & { savedTo?: string };

interface Props {
  stream: MediaStream | null;
  label: string;
  moment?: Highlight;
  mark: (text: string) => void;
}

function elapsed(seconds: number) {
  const clock = timecode(seconds);
  return seconds >= 3600 ? clock.slice(0, 8) : clock.slice(3, 8);
}

function RecordingClock() {
  const [started] = useState(() => performance.now());
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((performance.now() - started) / 1000), 500);
    return () => clearInterval(timer);
  }, [started]);
  return <span className="capture-rec-clock">Recording {elapsed(seconds)}</span>;
}

export function CaptureRecording({ stream, label, moment, mark }: Props) {
  const [mode, setMode] = useState<RecordingMode>('clips');
  const [automatic, setAutomatic] = useState(true);
  const [clips, setClips] = useState<Recording[]>([]);
  const [folder, setFolder] = useState<FileSystemDirectoryHandle>();
  const [choosing, setChoosing] = useState(false);
  const [pending, setPending] = useState(0);
  const [folderError, setFolderError] = useState('');
  const target = mode === 'clips' ? folder : undefined;
  const unsaved = clips.filter((c) => !c.savedTo);
  const [status, setStatus] = useState<'idle' | 'recording' | 'stopping'>('idle');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string>();
  const session = useRef<ReturnType<typeof startRecording> | undefined>(undefined);
  const confirm = useConfirmation();
  const available = capacity - unsaved.reduce((total, clip) => total + clip.video.size, 0);
  const supported = typeof MediaRecorder !== 'undefined';
  const busy = status !== 'idle';
  const last = useRef<string | undefined>(undefined);

  useEffect(
    () => () => {
      session.current?.stop();
    },
    [stream],
  );
  useEffect(() => {
    if (!moment || last.current === moment.id) return;
    last.current = moment.id;
    if (automatic) {
      const notice = session.current?.mark(moment.text);
      if (notice) setMessage(notice);
    }
  }, [automatic, moment]);
  const protect = busy || pending > 0 || unsaved.length > 0;
  useEffect(() => {
    if (!protect) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [protect]);

  async function chooseFolder() {
    setChoosing(true);
    try {
      setFolder(await chooseClipFolder());
      setFolderError('');
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError'))
        setFolderError('Cannot use that folder. Choose a writable folder on this device.');
    } finally {
      setChoosing(false);
    }
  }

  async function saveHighlight(clip: CaptureClip, destination: FileSystemDirectoryHandle) {
    setPending((n) => n + 1);
    try {
      const video = await writeClip(destination, clip.video, clip.startedAt);
      session.current?.release(clip.video.size);
      setClips((old) => [{ ...clip, video, savedTo: destination.name }, ...old]);
      setMessage(`Saved clip to ${destination.name}.`);
    } catch {
      setClips((old) => [clip, ...old]);
      setFolderError(
        'Couldn’t save a clip to disk. It’s still in this tab. Download it before leaving.',
      );
    } finally {
      setPending((n) => n - 1);
    }
  }

  function begin() {
    if (!stream || busy) return;
    setError(undefined);
    setMessage('');
    setStatus('recording');
    last.current = moment?.id;
    let count = 0;
    session.current = startRecording({
      mode,
      stream,
      label,
      available,
      save: (clip) => {
        count++;
        if (target) {
          void saveHighlight(clip, target);
          return;
        }
        setClips((old) => [clip, ...old]);
        setMessage('Recording ready to review.');
      },
      ended: (reason) => {
        session.current = undefined;
        setStatus('idle');
        setError(reason);
        if (reason || (target && count)) setMessage('');
        else
          setMessage(
            count ? 'Recording ready to review.' : 'No moments marked, so no clips were kept.',
          );
      },
    });
  }

  return (
    <section className="capture-recording" aria-label="Local recording">
      <div className="ui-actions">
        <h2>Local recording</h2>
        {busy && <RecordingClock />}
      </div>
      {!supported ? (
        <Notice tone="warning">Recording is unavailable in this browser.</Notice>
      ) : (
        <>
          <div className="ui-actions">
            <Select
              value={mode}
              onValueChange={(value) => setMode(value === 'set' ? 'set' : 'clips')}
              disabled={busy}
              aria-label="Recording mode"
            >
              <SelectItem value="clips">Highlights</SelectItem>
              <SelectItem value="set">Full set</SelectItem>
            </Select>
            <label className="ui-actions">
              <Switch checked={automatic} onCheckedChange={setAutomatic} />
              {mode === 'clips' ? 'Auto-save highlights' : 'Auto-mark moments'}
            </label>
            {busy ? (
              <>
                <Button
                  variant="primary"
                  disabled={status === 'stopping'}
                  onClick={() => {
                    mark('Manual marker');
                    setMessage(session.current?.mark('Manual marker') ?? '');
                  }}
                >
                  {mode === 'clips' ? 'Keep clip' : 'Add marker'}
                </Button>
                <Button
                  pending={status === 'stopping'}
                  onClick={() => {
                    setStatus('stopping');
                    session.current?.stop();
                  }}
                >
                  {status === 'stopping' ? 'Finishing…' : 'Stop recording'}
                </Button>
              </>
            ) : (
              <Button
                disabled={!stream || choosing || pending > 0 || available < minimumSpace}
                onClick={begin}
              >
                Start recording
              </Button>
            )}
          </div>
          {mode === 'clips' && canChooseFolder() && (
            <div className="ui-actions">
              <Button
                disabled={busy || choosing || pending > 0}
                onClick={() => void chooseFolder()}
              >
                {folder ? 'Change folder' : 'Choose folder'}
              </Button>
              {folder && (
                <Button
                  disabled={busy || pending > 0 || choosing}
                  onClick={() => {
                    setFolder(undefined);
                    setFolderError('');
                  }}
                >
                  Use tab only
                </Button>
              )}
              <span className="muted">
                {folder
                  ? `Save clips to ${folder.name} on this device`
                  : 'Save videos directly to this device'}
              </span>
            </div>
          )}
          <p className="muted">
            {!stream
              ? 'Connect a game feed to record.'
              : stream.getAudioTracks().length
                ? 'Includes source audio.'
                : 'Video only.'}{' '}
            {mode === 'clips'
              ? 'Saves 18-second clips around marked moments.'
              : 'Records until stopped or this tab fills up.'}{' '}
            {target
              ? 'Download edited notes separately.'
              : 'Recordings stay in this tab (256 MB). Download before leaving.'}
          </p>
        </>
      )}
      {available < minimumSpace && !busy ? (
        <Notice tone="warning">Download and remove recordings to free up space.</Notice>
      ) : (
        error && <Notice tone="warning">{error}</Notice>
      )}
      {folderError && <Notice tone="warning">{folderError}</Notice>}
      <span className="capture-rec-status" role="status">
        {pending ? 'Saving to folder…' : message}
      </span>
      {clips.length > 0 && (
        <ul>
          {clips.map((clip) => (
            <RecordingRow
              key={clip.startedAt}
              clip={clip}
              remove={async () => {
                if (await confirm('Remove this recording and its notes from this tab?')) {
                  if (!clip.savedTo) session.current?.release(clip.video.size);
                  setClips((old) => old.filter((item) => item !== clip));
                  setMessage('');
                  setError(undefined);
                }
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function RecordingRow({ clip, remove }: { clip: Recording; remove: () => void }) {
  const [open, setOpen] = useState(false);
  const [cues, setCues] = useState(clip.cues);
  const date = new Date(clip.startedAt);
  const name = `nemesis-${date.toISOString().replaceAll(':', '-')}`;
  const format = clip.video.type.includes('mp4') ? 'mp4' : 'webm';
  const saveVideo = () => downloadBlob(clip.video, `${name}.${format}`);
  return (
    <li>
      <div>
        <strong>{cues[0]?.text || clip.label}</strong>
        <div className="muted">
          <time dateTime={date.toISOString()}>{date.toLocaleTimeString()}</time> ·{' '}
          {clip.savedTo ? `Saved to ${clip.savedTo} · ` : 'In tab · '}
          {elapsed(clip.duration)} ·{' '}
          {clip.video.size < 1024 ** 2
            ? `${Math.ceil(clip.video.size / 1024)} KB`
            : `${(clip.video.size / 1024 ** 2).toFixed(1)} MB`}
        </div>
      </div>
      <div
        className="ui-actions"
        role="group"
        aria-label={`Recording at ${date.toLocaleTimeString()}`}
      >
        <Dialog
          title={clip.label || 'Recording'}
          open={open}
          onOpenChange={setOpen}
          trigger={<Button>Review</Button>}
          wide
        >
          {open && (
            <ClipReview
              clip={clip}
              cues={cues}
              setCues={setCues}
              saveVideo={saveVideo}
              name={name}
            />
          )}
        </Dialog>
        <Button onClick={saveVideo}>Download</Button>
        <Button onClick={remove}>{clip.savedTo ? 'Remove from tab' : 'Remove'}</Button>
      </div>
    </li>
  );
}

function ClipReview({
  clip,
  cues,
  setCues,
  name,
  saveVideo,
}: {
  clip: CaptureClip;
  cues: ClipCue[];
  setCues: (next: ClipCue[]) => void;
  name: string;
  saveVideo: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [draft, setDraft] = useState('');
  const [at, setAt] = useState(0);
  const subtitleText = useMemo(() => captions(cues, clip.duration), [cues, clip.duration]);
  const hasNotes = cues.some((cue) => cue.text.trim());
  function saveNotes() {
    const timeline = {
      title: clip.label,
      start: 0,
      end: clip.duration,
      recordedAt: new Date(clip.startedAt).toISOString(),
      cues: cues.filter((cue) => cue.text.trim()),
    };
    const notes = new Blob([JSON.stringify(timeline, null, 2)], { type: 'application/json' });
    downloadBlob(notes, `${name}.json`);
  }
  useEffect(() => {
    const player = video.current!;
    const url = URL.createObjectURL(clip.video);
    // Chromium can write a live WebM with an unknown duration. A one-off seek
    // to the end of the local blob resolves its seek bar before review.
    const events = new AbortController();
    player.addEventListener(
      'loadedmetadata',
      () => {
        if (player.duration !== Infinity) return;
        player.addEventListener(
          'seeked',
          () => {
            player.currentTime = 0;
          },
          { once: true, signal: events.signal },
        );
        player.currentTime = clip.duration + 1;
      },
      { once: true, signal: events.signal },
    );
    player.src = url;
    return () => {
      events.abort();
      player.pause();
      player.removeAttribute('src');
      player.load();
      URL.revokeObjectURL(url);
    };
  }, [clip.video, clip.duration]);
  function jump(time: number) {
    if (!video.current) return;
    video.current.pause();
    video.current.currentTime = time;
  }
  return (
    <div className="capture-review">
      <video
        ref={video}
        controls
        playsInline
        aria-label="Recording playback"
        onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
      >
        <track
          kind="captions"
          src={`data:text/vtt;charset=utf-8,${encodeURIComponent(subtitleText)}`}
          label="Markers"
          srcLang="en"
          default
        />
      </video>
      <form
        className="ui-actions"
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          const time = Math.min(
            video.current?.currentTime ?? at,
            Math.max(0, clip.duration - 0.001),
          );
          setCues([...cues, { text: draft.trim(), time }].sort((a, b) => a.time - b.time));
          setDraft('');
        }}
      >
        <Field
          label={`Note at ${elapsed(at)}`}
          maxLength={160}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={() => video.current?.pause()}
          placeholder="What happened here?"
        />
        <Button type="submit" disabled={!draft.trim()}>
          Add note
        </Button>
      </form>
      {cues.map((cue, index) => (
        <div className="ui-actions" key={index}>
          <Button onClick={() => jump(cue.time)} aria-label={`Jump to ${elapsed(cue.time)}`}>
            {elapsed(cue.time)}
          </Button>
          <Field
            label={`Marker ${index + 1}`}
            value={cue.text}
            onFocus={() => video.current?.pause()}
            maxLength={160}
            onChange={(event) =>
              setCues(
                cues.map((other, i) =>
                  index === i ? { ...cue, text: event.target.value } : other,
                ),
              )
            }
          />
          <Button
            onClick={() => setCues(cues.filter((_, i) => i !== index))}
            aria-label={`Remove marker ${index + 1}`}
          >
            ×
          </Button>
        </div>
      ))}
      <div className="ui-actions">
        <Button variant="primary" onClick={saveVideo}>
          Download video
        </Button>
        <Button
          disabled={!hasNotes}
          onClick={() =>
            downloadBlob(new Blob([subtitleText], { type: 'text/vtt' }), `${name}.vtt`)
          }
        >
          Download captions
        </Button>
        <Button disabled={!hasNotes} onClick={saveNotes}>
          Export notes
        </Button>
      </div>
    </div>
  );
}
