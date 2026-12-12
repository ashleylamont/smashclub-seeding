import { StepNavigation } from '../components/ui/StepNavigation';
import { SearchSelect } from '../components/ui/SearchSelect';
import { Select, SelectItem } from '../components/ui/Select';
import { useState } from 'react';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { Field } from '../components/ui/Field';
import { EmptyState, LoadingState, Notice } from '../components/ui/Feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Tab, TabList, TabPanel, Tabs } from '../components/ui/Tabs';
import { ScoreFields, type ScoreInputValue } from '../components/ScoreFields';
import { outsideButtonScoreRange } from '../lib/scoreReportScores';
import { InfoTip } from '../components/InfoTip';
import { Checkbox } from '../components/ui/Checkbox';
import { Switch } from '../components/ui/Switch';
import { Disclosure } from '../components/ui/Disclosure';
import { Progress } from '../components/ui/Progress';
import { useConfirmation } from '../lib/confirmation';
import './UiGallery.css';

/** Local examples: this page never submits to the tournament API. */
export function UiGalleryPage() {
  return (
    <div className="ui-gallery">
      <PageHeader
        title="UI guide"
        description="Shared controls, states and event workflows. Examples use local data."
      />
      <Tabs defaultValue="controls">
        <TabList aria-label="Component examples">
          <Tab value="controls">Controls</Tab>
          <Tab value="reporting">Reporting</Tab>
          <Tab value="foundations">Foundations</Tab>
        </TabList>
        <TabPanel value="controls">
          <ControlExamples />
        </TabPanel>
        <TabPanel value="reporting">
          <ReportingExamples />
        </TabPanel>
        <TabPanel value="foundations">
          <Foundations />
        </TabPanel>
      </Tabs>
    </div>
  );
}

function ControlExamples() {
  const [step, setStep] = useState(1);
  const [open, setOpen] = useState(false);
  const [player, setPlayer] = useState('');
  const [name, setName] = useState('Alex');
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  return (
    <div className="ui-gallery-grid">
      <section className="card ui-example">
        <h2>Actions</h2>
        <nav className="ui-section-links" aria-label="Control examples">
          <a href="#example-fields">Fields</a>
          <a href="#example-feedback">Feedback</a>
        </nav>
        <div className="ui-actions">
          <Button variant="inverse" onClick={() => setSaved('Score entry opened.')}>
            Report score
          </Button>
          <Button variant="primary" onClick={() => setSaved('Result confirmed.')}>
            Confirm result
          </Button>
          <Button>Cancel</Button>
          <Button variant="danger">Remove access</Button>
          <Button disabled>Event closed</Button>
          <Button pending>Saving…</Button>
        </div>
        <StepNavigation
          label="Personal draw"
          vertical
          selected={step}
          onSelect={setStep}
          steps={[
            { label: 'R1', description: 'Ace', detail: 'W 2–1', done: true },
            { label: 'R2', description: 'Sam', detail: 'Live', current: true },
            { label: 'Finals', description: 'Bracket', detail: 'Preview' },
          ]}
        />
        <StepNavigation
          label="Browse rounds"
          selected={step}
          onSelect={setStep}
          steps={[
            { label: 'R1', detail: 'Done', done: true },
            { label: 'R2', detail: 'Live', current: true },
            { label: 'R3', detail: 'Next', disabled: true },
          ]}
        />
        <Dialog
          title="Edit player"
          description="Change the name in this local example."
          open={open}
          onOpenChange={setOpen}
          trigger={<Button onClick={() => setSaved('')}>Edit player</Button>}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim()) {
                setError('Enter a player name.');
                return;
              }
              setError('');
              setSaved(`${name.trim()} saved.`);
              setOpen(false);
            }}
          >
            <Field
              label="Registry name"
              value={name}
              error={error}
              onChange={(event) => setName(event.target.value)}
            />
            <div className="modal-actions">
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary">
                Save player
              </Button>
            </div>
          </form>
        </Dialog>
        {saved && <Notice tone="success">{saved}</Notice>}
      </section>
      <section className="card ui-example">
        <h2 id="example-fields">Fields</h2>
        <SearchSelect
          label="Find your matches"
          value={player}
          onChange={setPlayer}
          placeholder="Search player names"
          options={['Alex', 'Ash', 'Luigi', 'Roy'].map((label) => ({ label, value: label }))}
        />
        <Field label="Player name" placeholder="Search players" hint="Names and public aliases." />
        <Field
          label="TO email"
          defaultValue="alex"
          error="Enter a valid email address."
          type="email"
        />
        <Field label="Station" value="Main stage" disabled readOnly />
        <label className="ui-field">
          Match view
          <Select defaultValue="playing">
            <SelectItem value="playing">Playing</SelectItem>
            <SelectItem value="all">All matches</SelectItem>
          </Select>
        </label>
      </section>
      <SelectionExamples />
      <section className="card ui-example">
        <h2 id="example-feedback">Feedback</h2>
        <LoadingState>Loading matches…</LoadingState>
        <Notice tone="success">Result confirmed.</Notice>
        <Notice tone="warning">Live updates interrupted. Last received scores are shown.</Notice>
        <Notice tone="danger">Could not save. Try again.</Notice>
        <p>6 of 10 sets complete</p>
        <Progress label="Example sets completed" value={6} max={10} />
        <p>
          Ranked rating{' '}
          <InfoTip label="Ranked rating">
            Club rating adjusts for attendance. Uncertainty affects automatic seeding.
          </InfoTip>
        </p>
      </section>
      <EmptyState title="No matches in this view" action={<Button>Clear filters</Button>}>
        Choose another view or clear your filters.
      </EmptyState>
    </div>
  );
}

function SelectionExamples() {
  const confirm = useConfirmation();
  const [station, setStation] = useState('');
  const [published, setPublished] = useState(false);
  const [hideInactive, setHideInactive] = useState(true);
  const [result, setResult] = useState('');
  return (
    <section className="card ui-example">
      <h2>Selection and disclosure</h2>
      <form
        className="ui-example"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          setResult(
            `Station: ${data.get('station') || 'Automatic'}. Published: ${data.has('published') ? 'Yes' : 'No'}.`,
          );
        }}
      >
        <label className="ui-field">
          Featured station
          <Select name="station" value={station} onValueChange={setStation}>
            <SelectItem value="">Automatic</SelectItem>
            <SelectItem value="stage">Main stage</SelectItem>
            <SelectItem value="unavailable" disabled>
              Unavailable station
            </SelectItem>
          </Select>
        </label>
        <label className="ui-actions">
          <Checkbox name="published" checked={published} onCheckedChange={setPublished} />
          Publish event board
        </label>
        <label className="ui-actions">
          <Switch checked={hideInactive} onCheckedChange={setHideInactive} />
          Hide inactive players
        </label>
        <label className="ui-actions">
          <Checkbox checked disabled />
          Event closed
        </label>
        <Disclosure title="Advanced settings">
          <Field label="Broadcast caption" defaultValue="Main stage" />
        </Disclosure>
        <div className="ui-actions">
          <Button type="submit">Read form values</Button>
          <Button
            variant="danger"
            onClick={async () => {
              const accepted = await confirm(
                'Remove guest access? Existing guest passes will stop working.',
              );
              setResult(
                accepted ? 'Access removed in this example.' : 'Access kept in this example.',
              );
            }}
          >
            Revoke example access
          </Button>
        </div>
      </form>
      {result && <Notice>{result}</Notice>}
    </section>
  );
}

function ReportingExamples() {
  const [score1, setScore1] = useState<ScoreInputValue>(0);
  const [score2, setScore2] = useState<ScoreInputValue>(0);
  const [confirmed, setConfirmed] = useState(false);
  const [winnerFirst, setWinnerFirst] = useState(false);
  const [scoreButtons, setScoreButtons] = useState(false);
  const blocked =
    score1 === '' ||
    score2 === '' ||
    score1 === score2 ||
    (scoreButtons && (outsideButtonScoreRange(score1) || outsideButtonScoreRange(score2)));
  return (
    <div className="ui-gallery-grid">
      <article className="card ui-example">
        <h2>Report a score</h2>
        <p>Upper · Pool A · Round 2</p>
        <label className="ui-actions">
          <Switch checked={scoreButtons} onCheckedChange={setScoreButtons} />
          Use game-count buttons
        </label>
        <label className="ui-actions">
          <Switch checked={winnerFirst} onCheckedChange={setWinnerFirst} />
          Choose the winner first
        </label>
        <form
          className="ui-example"
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked) return;
            setConfirmed(true);
          }}
        >
          <ScoreFields
            player1Name="Alex with a long tournament alias"
            player2Name="Jordan"
            score1={score1}
            score2={score2}
            onResult={
              winnerFirst
                ? (a, b) => {
                    setScore1(a);
                    setScore2(b);
                    setConfirmed(false);
                  }
                : undefined
            }
            controls={scoreButtons ? 'buttons' : 'inputs'}
            onScore1={(value) => {
              setScore1(value);
              setConfirmed(false);
            }}
            onScore2={(value) => {
              setScore2(value);
              setConfirmed(false);
            }}
          />
          <Button type="submit" variant="primary" disabled={blocked}>
            Confirm result
          </Button>
          <p className="ui-field-hint">A different score goes to TO review.</p>
          {confirmed && (
            <Notice tone="success">
              Result confirmed: {score1}–{score2}.
            </Notice>
          )}
        </form>
      </article>
      <section className="card ui-example">
        <h2>Event workflows</h2>
        <ol>
          <li>Player: open event → choose name → find match → report score.</li>
          <li>Guest: scan event QR → choose name → report score → check confirmation.</li>
          <li>TO: Run matches → choose pairing → finish match or review a report.</li>
          <li>TO: Players → find player → open match or adjust attendance.</li>
          <li>Broadcast: select station → update live score → finish match.</li>
        </ol>
        <p>Player, TO and OBS screens share data and score controls. Each has its own layout.</p>
      </section>
    </div>
  );
}

function Foundations() {
  const colors = [
    ['bg', 'Page'],
    ['surface', 'Control'],
    ['text-h', 'Heading'],
    ['text', 'Body'],
    ['accent', 'Brand'],
    ['action-fill', 'Action'],
    ['highlight', 'Highlight'],
    ['good', 'Success'],
    ['warn', 'Warning'],
    ['bad', 'Error'],
  ];
  return (
    <div className="ui-gallery-grid">
      <section className="card ui-example">
        <h2>Color</h2>
        <div className="ui-swatches">
          {colors.map(([token, label]) => (
            <div key={token}>
              <span className="ui-swatch" style={{ background: `var(--${token})` }} />
              <strong>{label}</strong>
              <code>--{token}</code>
            </div>
          ))}
        </div>
        <p>
          Change the theme in the navigation to review both palettes. States use words as well as
          color.
        </p>
      </section>
      <section className="card ui-example">
        <h2>Status chips</h2>
        <div className="ui-actions">
          <span className="chip chip-success">approved</span>
          <span className="chip chip-warning">pending</span>
          <span className="chip chip-danger">rejected</span>
        </div>
        <p>Small status labels keep their text readable over the tinted fill.</p>
      </section>
      <section className="card ui-example">
        <h2>Type and spacing</h2>
        <h3>Inter · headings and body</h3>
        <p>Oswald · club mark and rankings</p>
        <p className="mono">JetBrains Mono · 2–1 · 1472</p>
        <p>Spacing: 4, 8, 12, 16, 24, 32, 48px (--s1…--s7).</p>
        <p>
          Controls are 36px tall, compact actions are 32px and touch targets are at least 44px. Use
          gold for primary actions and red for destructive actions.
        </p>
      </section>
      <section className="card ui-example">
        <h2>Copy</h2>
        <p>
          Name the task, state or consequence. Use “Confirm result”, “Awaiting TO approval” and
          “Event closed”.
        </p>
        <p>
          Keep explanations beside the decision or behind contextual help. Avoid slogans and
          repeated branding.
        </p>
        <p>
          Use player aliases, event names and station names in full. Keep forfeit, bye, pending and
          confirmed distinct.
        </p>
      </section>
    </div>
  );
}
