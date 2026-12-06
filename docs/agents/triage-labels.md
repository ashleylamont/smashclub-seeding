# Triage labels

Use one of these five GitHub labels for the current triage role.

| Role and GitHub label | When to use it |
| --- | --- |
| `needs-triage` | A maintainer needs to evaluate the ticket. |
| `needs-info` | The next step is a reply from the reporter. |
| `ready-for-agent` | An agent can implement the ticket from its scope and acceptance criteria. |
| `ready-for-human` | The ticket requires human implementation. |
| `wontfix` | The maintainer has decided to close the ticket without implementing it. |

## Follow the existing issue labels

Read the ticket’s current labels and comments. Use `gh label list --limit 200` for label descriptions and compare similar tickets, including closed ones. When the triage role changes, remove the previous role and preserve other applicable labels.

Reuse `bug`, `enhancement` or `documentation` when they describe the work. Use existing `priority:*`, `area:*`, `group:*`, `status:*`, `source:*` and `type:*` labels where the evidence supports them. A ticket can cover several areas. For example, [#622](https://github.com/ashleylamont/smashclub-seeding/issues/622) spans player experience and ratings.

`status:ready` means the ticket has enough scope to start refinement or implementation. Apply `ready-for-agent` only after assessing whether an agent can finish it independently. Check the maintainer’s rationale before advancing tickets marked `status:deferred` or `status:needs-design`.
