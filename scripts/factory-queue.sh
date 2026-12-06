#!/usr/bin/env bash
set -euo pipefail

# GitHub returns both issues and PRs from this endpoint. Keep every open issue,
# including older tickets that predate the factory labels.
gh api --method GET --paginate \
  'repos/ashleylamont/smashclub-seeding/issues?state=open&per_page=100' |
  jq -s '[
    .[][] | select(.pull_request == null) |
    {
      number, title, url: .html_url,
      labels: [.labels[].name],
      assignees: [.assignees[].login],
      open_blockers: .issue_dependencies_summary.blocked_by
    }
  ] | sort_by(([.labels[] | select(test("^priority:P[0-3]$"))] | min // "unranked"), .number)'
