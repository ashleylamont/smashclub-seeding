# Run the Nemesis issue queue

Say **“Run the issue queue”** or give Codex a filtered queue, such as **“Run the queue for `area:ratings`.”** Codex is the orchestrator for that run. It reads the queue, triages tickets, claims work, coordinates implementation and review, and returns linked draft PRs for a maintainer to merge. **“Preview the issue queue”** produces a read-only report of candidates, existing work and blockers.

By default, take one ticket at a time and hand back up to three draft PRs per invocation. Honour a narrower scope, a different limit or a request to work through the whole queue. Capture the issue numbers in scope at the start so new arrivals go into the next run.

## 1. Read the queue

From the repository root with `jq` and an authenticated GitHub CLI, run:

```sh
pnpm factory:queue
```

The command lists open issues, including older ones with no triage role. It sorts them by `priority:P0` through `priority:P3`, then unprioritised issues, with the oldest issue number first within each group. For a filtered GitHub URL, honour its filters and intersect those results with the inventory. Keep the run within the requested repository.

Check assignees, open dependencies, and existing branches or linked PRs before allocating work. Read the ticket body and comments for earlier decisions and any written `Blocked by:` dependencies. Verify blockers individually if the inventory reports an unknown count. Reconcile previous work from the issue and PR on every run. Follow up on an existing factory PR when it needs action. Leave another contributor’s active work with them.

## 2. Triage and claim

Pick the highest-priority actionable issue in scope. For a ticket with `needs-triage` or no triage role, check the report against the code, establish the outcome and identify how to verify it. Promote well-specified work to `ready-for-agent` yourself. Keep existing labels according to the [triage guide](triage-labels.md). In particular, `status:ready` is a candidate for assessment. Respect `status:deferred`, unresolved design decisions and open blockers. Revisit `needs-info` when the missing evidence arrives. Skip `ready-for-human` and `wontfix`. On an epic, look for actionable child tickets in scope.

If a ticket needs product judgment, reporter evidence or human implementation, record the specific question or next action in the run report and move on to the next candidate. In preview mode, report the proposed role and owner and finish before making changes.

For a runnable ticket, re-read its current state immediately before claiming it:

```sh
gh issue view "$issue" --json state,labels,assignees,closedByPullRequestsReferences
```

Use the selected issue number for `$issue`. Claim an unassigned ticket with `gh issue edit "$issue" --add-assignee @me`. Use a predictable branch, `codex/issue-<number>`. Check local worktrees and the remote branch before creating one. Resume the existing work when it belongs to this run. If ownership is ambiguous, skip the ticket and report it. Use one orchestrator per queue scope at a time because two runs can share the same GitHub identity.

## 3. Implement and review

Work from current `origin/main` in an isolated worktree for the ticket. Give the implementer the issue URL, acceptance criteria, relevant glossary terms and ADRs. Reproduce the reported behaviour when applicable, make the scoped change, add the Changeset and run the relevant checks. Follow [repository guidance](../../AGENTS.md) for UI evidence. If suitable workers are available, delegate implementation and give a different reviewer the diff and ticket. Otherwise implement directly and identify who still needs to review it.

Open or update one draft PR with `Closes #<issue>`, the verification results and any remaining uncertainty. Address actionable review or CI findings and rerun the affected checks. After two unsuccessful repair attempts for the same problem, report the evidence and the decision needed. Continue with independent tickets. A maintainer makes the merge decision after review and required CI. GitHub closes the linked issue on merge.

## 4. Hand back the run

Stop at the requested limit or when every remaining ticket is accounted for. Return the issue and PR links, what was verified, current CI or review state, and any blocked or skipped work with its reason. Group questions that need the maintainer into one short list. On the next invocation, use the GitHub state and these links to resume.
