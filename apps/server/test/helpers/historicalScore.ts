import { onTestFinished, vi } from 'vitest';
import * as scores from '../../src/tournament/scores';

/**
 * Reproduce an old stream with a pending report so downstream guards and
 * replay can be exercised after removal of the player review workflow.
 * Scoped to historical fixtures only. Current reporting tests use the real API.
 */
export function historicalReports() {
  const live = scores.recordScore;
  const fixture = vi
    .spyOn(scores, 'recordScore')
    .mockImplementation((state, envelope, command, basis) => {
      const match = state.matches.find((m) => m.id === command.matchId);
      if (
        !match ||
        match.revision !== command.expectedRevision ||
        envelope.operator ||
        (match.status !== 'complete' && state.settings.scoreReportingMode !== 'to_review')
      )
        return live(state, envelope, command, basis);
      const winnerId = scores.winner(command, match);
      const complete = match.status === 'complete';
      const agrees = complete && match.score1 === command.score1 && match.score2 === command.score2;
      basis[match.id] = match.revision;
      for (const id of [match.parent1Id, match.parent2Id])
        if (id) basis[id] = state.matches.find((m) => m.id === id)!.revision;
      state.reports.push({
        id: envelope.id,
        matchId: match.id,
        actorId: envelope.actorId,
        requestId: envelope.requestId,
        submittedRevision: command.expectedRevision,
        expectedRevision: match.revision,
        score1: command.score1,
        score2: command.score2,
        winnerId,
        outcome: command.outcome,
        characterPicks: command.characterPicks,
        status: agrees ? 'approved' : 'pending',
        autoApproved: false,
        isDispute: complete && !agrees,
        createdAt: envelope.at,
      });
      return envelope.id;
    });
  onTestFinished(() => {
    fixture.mockRestore();
  });
}
