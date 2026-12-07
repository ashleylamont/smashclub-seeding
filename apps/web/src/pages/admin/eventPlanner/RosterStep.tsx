import { isSplitStructure } from '@smashclub/shared';
import { useConfirmation } from '../../../lib/confirmation';
import { Button } from '../../../components/ui/Button';
import { Textarea, Input } from '../../../components/ui/Input';
import { Select, SelectItem } from '../../../components/ui/Select';
import { useId, useState } from 'react';
import { Disclosure } from '../../../components/ui/Disclosure';
import { NativeFormatEditor } from './TournamentFormatFields';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { trpc } from '../../../lib/trpc';
import type { EventPlanEntry, EventPlanView, ReviewCandidate } from '../../../lib/apiTypes';
import { PlayerFormModal, type PlayerFormValues } from '../../../components/PlayerFormModal';
import { PlayerLookupModal } from '../../../components/PlayerLookupModal';
import { CopyBlock, IssueList } from './shared';
import { DIVISION_LABEL } from './labels';

/**
 * Step 3 of the wizard: one editable row per pasted entrant.
 *
 * The row shows what was pasted, what the club thinks it means, and how sure it
 * is — because the fix for a wrong match is the admin recognising it, and they
 * cannot recognise it from a name alone. Nothing on this screen guesses: a
 * fuzzy candidate is offered, never selected.
 */

const METHOD_LABEL: Record<string, string> = {
  alias: 'Exact alias',
  decision: 'Prior decision',
  structured: 'Short form',
  manual: 'Chosen by hand',
  new: 'New player',
  unresolved: 'Unresolved',
};

const entryUpdateKey = (planId: string) => ['eventPlanner', planId, 'updateEntry'];

export function RosterStep({
  view,
  onChanged,
}: {
  view: EventPlanView;
  onChanged: () => Promise<void>;
}) {
  const confirmAction = useConfirmation();
  const planId = view.plan.id;
  const freezeBlockersId = useId();
  const rosterId = useId();
  const [highlighted, setHighlighted] = useState<Set<string>>(new Set());
  const [addingText, setAddingText] = useState('');
  const editable = view.plan.status === 'draft';
  const split = isSplitStructure(
    view.plan.structure ?? 'dual_division',
    view.plan.structureOptions?.pipeline,
  );
  const savingEntry = useIsMutating({ mutationKey: entryUpdateKey(planId) }) > 0;

  const addRows = useMutation({
    mutationFn: () => trpc.admin.eventPlanner.addRows.mutate({ planId, text: addingText }),
    onSuccess: () => {
      setAddingText('');
      onChanged();
    },
  });

  const freeze = useMutation({
    mutationFn: () => trpc.admin.eventPlanner.freezeRoster.mutate({ planId }),
    onSuccess: onChanged,
  });

  const unfreeze = useMutation({
    mutationFn: () => trpc.admin.eventPlanner.unfreezeRoster.mutate({ planId }),
    onSuccess: onChanged,
  });

  const resolved = view.entries.filter((entry) => entry.playerId !== null).length;
  const hasBlockers = view.issues.blocking.length > 0;
  const requiredDivisionIds = new Set(
    view.issues.blocking
      .filter((issue) => issue.code === 'unranked_needs_division')
      .flatMap((issue) => issue.entryIds ?? []),
  );
  const showAffectedEntries = (ids: string[]) => {
    setHighlighted(new Set(ids));
    document.getElementById(`${rosterId}-${ids[0]}`)?.focus();
  };

  return (
    <div className="section">
      <div className="page-header">
        <h3>
          Roster{' '}
          <span className="muted">
            {resolved}/{view.entries.length} matched
          </span>
        </h3>
        <span className="row-actions">
          {editable ? (
            <Button
              variant="primary"
              type="button"
              disabled={hasBlockers || savingEntry || freeze.isPending}
              aria-describedby={hasBlockers ? freezeBlockersId : undefined}
              onClick={() => freeze.mutate()}
            >
              {freeze.isPending
                ? 'Freezing…'
                : savingEntry
                  ? 'Saving roster…'
                  : split
                    ? 'Freeze roster & split divisions'
                    : 'Freeze roster'}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={
                unfreeze.isPending ||
                Boolean(view.plan.softLockedAt) ||
                !['roster_frozen', 'pools_ready'].includes(view.plan.status) ||
                view.brackets.some((bracket) => bracket.challongeSlug !== null)
              }
              onClick={async () => {
                if (
                  await confirmAction(
                    'Reopen the roster? The ranking snapshot and every seed is discarded.',
                  )
                ) {
                  unfreeze.mutate();
                }
              }}
            >
              {unfreeze.isPending ? 'Reopening…' : 'Reopen roster'}
            </Button>
          )}
        </span>
      </div>
      {freeze.isError && <p className="error-text">{freeze.error.message}</p>}
      {unfreeze.isError && <p className="error-text">{unfreeze.error.message}</p>}
      {view.plan.softLockedAt && (
        <p className="muted">
          Pools were soft-locked by a TO. Use late arrivals and withdrawals in event control to
          preserve existing opponents.
        </p>
      )}

      {editable && (
        <IssueList
          issues={view.issues.blocking}
          kind="blocking"
          id={freezeBlockersId}
          onFocusRows={showAffectedEntries}
        />
      )}
      <IssueList issues={view.issues.warnings} kind="warning" onFocusRows={showAffectedEntries} />
      {editable && (
        <Disclosure title="Draft settings">
          {view.plan.bracketMode === 'native' && (
            <NativeFormatEditor view={view} onChanged={onChanged} />
          )}
          <DraftSettings
            key={`${planId}:${view.plan.name}:${view.plan.upperTargetSize}:${view.entries.length}`}
            view={view}
            split={split}
            onChanged={onChanged}
          />
        </Disclosure>
      )}
      {highlighted.size > 0 && (
        <p className="muted">
          Highlighting {highlighted.size} row(s).{' '}
          <Button size="small" type="button" onClick={() => setHighlighted(new Set())}>
            Clear
          </Button>
        </p>
      )}

      <div
        className={split ? 'roster-table' : 'roster-table roster-table--open'}
        role="table"
        aria-label="Roster"
      >
        <div className="roster-row roster-head" role="row">
          <span role="columnheader">Pasted</span>
          <span role="columnheader">Parsed</span>
          <span role="columnheader">Match</span>
          <span role="columnheader">Rank</span>
          {split && <span role="columnheader">Division</span>}
          <span role="columnheader">Actions</span>
        </div>
        {view.entries.map((entry) => (
          <RosterRow
            key={entry.id}
            rowId={`${rosterId}-${entry.id}`}
            planId={planId}
            entry={entry}
            editable={editable}
            showDivision={split}
            needsDivision={requiredDivisionIds.has(entry.id)}
            highlighted={highlighted.has(entry.id)}
            onChanged={onChanged}
          />
        ))}
      </div>

      {editable && (
        <div className="card section">
          <label className="form-field">
            <span className="form-label">Somebody turned up late</span>
            <Textarea
              className="planner-textarea"
              rows={3}
              placeholder="Paste more names, one per line…"
              value={addingText}
              onChange={(event) => setAddingText(event.target.value)}
            />
          </label>
          <div className="admin-form-row">
            <Button
              type="button"
              disabled={addingText.trim() === '' || addRows.isPending}
              onClick={() => addRows.mutate()}
            >
              {addRows.isPending ? 'Adding…' : 'Add to roster'}
            </Button>
            {addRows.isError && <span className="error-text">{addRows.error.message}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function RosterRow({
  rowId,
  planId,
  entry,
  editable,
  showDivision,
  needsDivision,
  highlighted,
  onChanged,
}: {
  rowId: string;
  planId: string;
  entry: EventPlanEntry;
  editable: boolean;
  showDivision: boolean;
  needsDivision: boolean;
  highlighted: boolean;
  onChanged: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const [lookingUp, setLookingUp] = useState(false);
  const [creating, setCreating] = useState(false);

  const companies = useQuery({
    queryKey: ['admin', 'companies'],
    queryFn: () => trpc.admin.companies.query(),
    enabled: creating,
  });

  const update = useMutation({
    mutationKey: entryUpdateKey(planId),
    mutationFn: (patch: {
      playerId?: string | null;
      divisionPreference?: 'auto' | 'upper' | 'lower';
      resolutionMethod?: 'manual' | 'new';
    }) => trpc.admin.eventPlanner.updateEntry.mutate({ planId, entryId: entry.id, ...patch }),
    onSuccess: () => {
      setLookingUp(false);
      return onChanged();
    },
  });

  const remove = useMutation({
    mutationFn: () => trpc.admin.eventPlanner.removeEntry.mutate({ planId, entryId: entry.id }),
    onSuccess: onChanged,
  });

  /**
   * Mint the player, then bind them to this row. Two calls, and the order
   * matters: if the bind fails the player still exists and the row can be
   * pointed at them by hand, which is recoverable. The other order would
   * silently lose the details the admin just typed.
   */
  const createPlayer = useMutation({
    mutationFn: async (values: PlayerFormValues) => {
      const { playerId } = await trpc.admin.createPlayer.mutate({
        canonicalName: values.canonicalName,
        displayName: values.displayName === '' ? null : values.displayName,
        companyCode: values.companyCode === '' ? null : values.companyCode,
        characters: values.characters,
        aliases: values.aliases,
      });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'players'] });
      await trpc.admin.eventPlanner.updateEntry.mutate({
        planId,
        entryId: entry.id,
        playerId,
        resolutionMethod: 'new',
      });
    },
    onSuccess: () => {
      setCreating(false);
      onChanged();
    },
  });

  /**
   * Teach the club this spelling for good. Deliberately a separate, explicit
   * action: a one-off typo on an attendance sheet should not become a permanent
   * club record just because somebody corrected it once.
   */
  const remember = useMutation({
    mutationFn: () =>
      trpc.admin.addAlias.mutate({
        playerId: entry.playerId!,
        alias: entry.cleanedName,
        companyCode: entry.companyCode,
      }),
    onSuccess: onChanged,
  });

  const candidates = entry.candidates as ReviewCandidate[];
  const rank = entry.snapshotRank ?? entry.currentRank;

  return (
    <div
      className={`roster-row${highlighted ? ' highlighted' : ''}${entry.playerId ? '' : ' unresolved'}`}
      role="row"
      tabIndex={-1}
      id={rowId}
    >
      <span role="cell" className="roster-raw" title={`Line ${entry.sourceLineNumber}`}>
        {entry.rawInput}
      </span>
      <span role="cell">
        {entry.cleanedName}
        {entry.companyCode && <span className="chip">{entry.companyCode}</span>}
      </span>
      <span role="cell" className="roster-match">
        {entry.playerId ? (
          <>
            <strong>{entry.playerName}</strong>
            <span className="muted"> → {entry.publicName}</span>
            <span className={`chip method-${entry.resolutionMethod}`}>
              {METHOD_LABEL[entry.resolutionMethod]}
            </span>
          </>
        ) : candidates.length > 0 ? (
          <span className="roster-candidates">
            <span className="muted">Did you mean</span>
            {candidates.slice(0, 3).map((candidate) => (
              <Button
                size="small"
                key={candidate.playerId}
                type="button"
                disabled={!editable || update.isPending}
                onClick={() =>
                  update.mutate({ playerId: candidate.playerId, resolutionMethod: 'manual' })
                }
                title={`${Math.round(candidate.score * 100)}% — ${candidate.reason}`}
              >
                {candidate.name}
              </Button>
            ))}
          </span>
        ) : (
          <span className="muted">No candidates — create the player or look them up.</span>
        )}
      </span>
      <span role="cell">
        {rank === null ? (
          <span className="muted">unranked</span>
        ) : (
          <>
            #{rank}
            {entry.snapshotRank !== null &&
              entry.currentRank !== null &&
              entry.snapshotRank !== entry.currentRank && (
                <span className="muted" title="The live board has moved since the snapshot">
                  {' '}
                  (now #{entry.currentRank})
                </span>
              )}
          </>
        )}
      </span>
      {showDivision && (
        <span role="cell">
          {editable ? (
            <Select
              className={needsDivision ? 'select-required' : undefined}
              value={entry.divisionPreference}
              disabled={update.isPending || entry.playerId === null}
              aria-label={`Division for ${entry.cleanedName}`}
              onValueChange={(selectedValue) =>
                update.mutate({ divisionPreference: selectedValue as 'auto' | 'upper' | 'lower' })
              }
            >
              <SelectItem value="auto">{needsDivision ? 'Required' : 'Auto'}</SelectItem>
              <SelectItem value="upper">Upper</SelectItem>
              <SelectItem value="lower">Lower</SelectItem>
            </Select>
          ) : (
            entry.assignedDivision && DIVISION_LABEL[entry.assignedDivision]
          )}
        </span>
      )}
      <span role="cell" className="row-actions">
        {editable && (
          <>
            <Button size="small" type="button" onClick={() => setLookingUp(true)}>
              {entry.playerId ? 'Change' : 'Choose'}
            </Button>
            {!entry.playerId && (
              <Button size="small" type="button" onClick={() => setCreating(true)}>
                Create
              </Button>
            )}
            {entry.playerId &&
              entry.resolutionMethod === 'manual' &&
              entry.cleanedName.toLowerCase() !== (entry.playerName ?? '').toLowerCase() && (
                <Button
                  size="small"
                  type="button"
                  disabled={remember.isPending}
                  title="Add this spelling as a permanent alias, so future brackets match it silently"
                  onClick={() => remember.mutate()}
                >
                  {remember.isSuccess ? 'Remembered ✓' : 'Remember spelling'}
                </Button>
              )}
            <Button
              size="small"
              type="button"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
              aria-label={`Remove ${entry.cleanedName} from the roster`}
            >
              Remove
            </Button>
          </>
        )}
      </span>

      {(update.isError || remove.isError || remember.isError) && (
        <span role="cell" className="error-text roster-error">
          {update.error?.message ?? remove.error?.message ?? remember.error?.message}
        </span>
      )}

      {lookingUp && (
        <PlayerLookupModal
          title={`Who is “${entry.cleanedName}”?`}
          candidatePlayerIds={candidates.map((candidate) => candidate.playerId)}
          busy={update.isPending}
          error={update.error?.message ?? null}
          onPick={(playerId) => update.mutate({ playerId, resolutionMethod: 'manual' })}
          onCancel={() => setLookingUp(false)}
        >
          <CopyBlock label="Pasted line" text={entry.rawInput} rows={1} />
        </PlayerLookupModal>
      )}

      {creating && (
        <PlayerFormModal
          title={`New player for “${entry.cleanedName}”`}
          submitLabel="Create and use"
          initial={{ canonicalName: entry.cleanedName, companyCode: entry.companyCode ?? '' }}
          companies={companies.data ?? []}
          showAliases
          busy={createPlayer.isPending}
          error={createPlayer.error?.message ?? null}
          onSubmit={(values) => createPlayer.mutate(values)}
          onCancel={() => setCreating(false)}
        />
      )}
    </div>
  );
}

function DraftSettings({
  view,
  split,
  onChanged,
}: {
  view: EventPlanView;
  split: boolean;
  onChanged: () => Promise<void>;
}) {
  const [name, setName] = useState(view.plan.name);
  const [prefix, setPrefix] = useState(view.plan.slugPrefix ?? '');
  const [upper, setUpper] = useState(
    view.plan.upperTargetSize ?? Math.ceil(view.entries.length / 2),
  );
  const total = view.entries.length;
  const update = useMutation({
    mutationFn: () =>
      trpc.admin.eventPlanner.updatePlan.mutate({
        planId: view.plan.id,
        name,
        slugPrefix: prefix || null,
        ...(split ? { upperTargetSize: upper } : {}),
      }),
    onSuccess: onChanged,
  });
  return (
    <form
      className="card section"
      onSubmit={(event) => {
        event.preventDefault();
        update.mutate();
      }}
    >
      <label className="form-field">
        Event name
        <Input value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="form-field">
        Bracket slug prefix
        <Input value={prefix} onChange={(event) => setPrefix(event.target.value)} />
      </label>
      {split && (
        <>
          <label className="form-field">
            Upper division size
            <Input
              type="number"
              min={3}
              max={Math.max(3, total - 3)}
              value={upper}
              onChange={(event) => setUpper(Number(event.target.value))}
            />
          </label>
          <p className="muted">
            {upper} Upper / {total - upper} Lower. Save a new split after attendance changes.
          </p>
        </>
      )}
      <Button
        variant="primary"
        type="submit"
        disabled={update.isPending || !name.trim() || (split && (upper < 3 || upper > total - 3))}
      >
        Save settings
      </Button>
      {update.isError && <p className="error-text">{update.error.message}</p>}
    </form>
  );
}
