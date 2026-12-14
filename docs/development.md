# Development and deployment

## Local rehearsal

Use Node.js 22.23.5+ and pnpm 10.33.0. The checked-in `.node-version` is also used by CI. With fnm, run `fnm install && fnm use`, then:

```bash
pnpm install --frozen-lockfile
pnpm dev:doctor
pnpm dev
```

`pnpm dev` runs Vite and the seeded API together and watches both sources. Open <http://127.0.0.1:5173/login>. Choose Administrator, Player (profile claim), Event player or Event organiser and submit the prefilled sample password. The API exposes enabled sign-in methods; credential UI appears only with the rehearsal harness. Normal servers offer only configured OAuth providers.

The harness applies real migrations to in-memory PGlite, pairs it with an in-memory Act runtime, and seeds tournaments and event scenarios through the real import/recompute paths. It prints account credentials and fresh event links on startup. Restarting it resets data and the journal; server source edits trigger that reset. It has no persistence option. Use PostgreSQL for work that must survive restarts. `DEV_CACHE_DIR=/absolute/path/to/.challonge-cache pnpm dev` optionally rehearses imported history; default fixtures are synthetic.

For separate terminals, use `pnpm dev:web` and `pnpm dev:harness`; the standalone harness resets only when you restart it. Use `pnpm --filter @smashclub/server dev:local` instead for a watched standalone API. Vite proxies `/api` to `127.0.0.1:3000`. Development commands default to `LOG_LEVEL=warn`, retaining warnings/errors and the harness startup summary while suppressing request logs and full Act state dumps. Use `LOG_LEVEL=info pnpm dev` for request logging or `LOG_LEVEL=trace pnpm dev` for detailed event diagnostics. Production defaults to `info`. Ports are strict so a second checkout fails clearly instead of silently moving the frontend. To use another pair of ports, run `PORT=3001 DEV_WEB_PORT=5174 pnpm dev`. These variables also configure the proxy and harness trusted origins.

To test the built frontend through the same server origin:

```bash
pnpm --filter @smashclub/web build
WEB_DIST_DIR="$PWD/apps/web/dist" pnpm dev:harness
```


### Laptop practice sandbox

For capture-card testing, see the [broadcast rehearsal checklist](broadcast-rehearsal.md). The sandbox also starts a 36-player ladder with Main stage in play. In a development checkout, `BROADCAST_REHEARSAL=1 pnpm dev` enables the same synthetic fixtures and `/api/rehearsal/` shortcuts on the development web port.

With Docker running, start the seeded practice app in one container:

```bash
docker run --rm -p 127.0.0.1:3310:3310 ghcr.io/ashleylamont/smashclub-seeding:sandbox
```

Open <http://localhost:3310/login> and choose **Event organiser** for the desk or
**Administrator** to edit the event plan. The local password is
`devpassword123`. Choose **Practice Ladder · In progress** from Event Night or
follow its desk link in the container output. The 16 entrants have played two
full rolling ladder rounds and half of round three. Finish the ladder, then draw
**Championship**, a single-elimination bracket with placement sets for
opening-round losers.

To practise from the start, follow the other practice desk link in the container
output and lock the draw. **Practice Ladder · 40 entrants** then appears in Event
Night. It has 30 rated dummy players, 10 unrated entrants, 12 stations, four
rolling ladder rounds, and eight-player finals.

The sandbox uses synthetic fixtures and an in-memory database. Stopping the
container resets the practice event. Keep the host port bound to localhost so
the sample accounts stay on your laptop. Published images support x86-64 and
ARM64. Use `sandbox-<version>` to pin the practice app to a specific Nemesis release.

To build the sandbox from a checkout:

```bash
docker build --target sandbox -f deploy/Dockerfile -t nemesis:sandbox .
docker run --rm -p 127.0.0.1:3310:3310 nemesis:sandbox
```

To run behind a reverse proxy on the Docker host, pass the browser-facing origin
to the sandbox:

```bash
docker run --rm -p 127.0.0.1:3310:3310 \
  -e SANDBOX_PUBLIC_URL=https://practice.example.com \
  -e TRUST_PROXY=true \
  ghcr.io/ashleylamont/smashclub-seeding:sandbox
```

Proxy the whole origin to `http://127.0.0.1:3310`. Preserve `Host`, set
`X-Forwarded-Proto` and `X-Forwarded-For` at the proxy, and disable buffering for
`/api/live` and `/api/live/*` so live updates stream. Sign-in and the printed
event links use `SANDBOX_PUBLIC_URL`. Give the sandbox its own hostname at the
root of the site. Keep the proxy private or require access at the proxy because
the sandbox uses shared practice passwords.


### Rehearse Crowd Picks

Run `CROWD_PICKS_PILOT=true pnpm dev`. Sign in as **Event player** and open **Nemesis · Rehearsal Night** from Event Night. Pick a winner for the featured set while it is open. In a separate browser profile, sign in as **Event organiser**, open Broadcast for the same event and start the featured pairing on Setup 2 before the first game. The player card closes picks when play begins and shows the player's result after a score is recorded.

Pick for free or turn on **Stake 1 play point**. While the set is open, choose **Change pick** to switch winners or select **Free**, **1 point** or **3 points** from the event's 30 practice points. **Save changes** replaces the original pick with a new quote that excludes your earlier choice. Other players keep their saved returns. Playing a recorded set grants three more points once. The card shows each side's current odds, anonymous pick count, and total points staked. For two spectator views, use **Event player** and **Player (profile claim)** in separate profiles. The seeded pilot links both sample accounts.

In Event setup, automatic Crowd Picks opens all confirmed upcoming singles pairings. Picks close when play starts or someone reports the match. Opening odds use the event’s captured WHR forecast for automatic picks and the published forecast for manual picks. Missing forecasts start at 50/50. Free picks move the odds slightly, with a combined shift of at most six percentage points. Stakes carry more weight. A saved pick keeps its total return, including the stake, up to five times the stake. A changed offer requires a fresh choice. The recorded set result settles the pick. Edits use decision version 15. After any edit, or if unsure whether edits were saved, use a compatible forward fix. Older builds cannot safely replay replacements. A correction updates the wallet from the new ruling, a void returns reserved points, and available points stop at zero.

The rehearsal requires an approved player profile and accepts one pick across accounts linked to that profile. It blocks both entrants from picking on their own set. Individual picks are private to the account that placed them. A score report closes picks even when there was no recorded start.

Crowd Picks is available by default. Set `CROWD_PICKS_PILOT=false` on the server to hide the controls and disable the API. The in-memory rehearsal opens a sample set only when you start it explicitly with `CROWD_PICKS_PILOT=true pnpm dev`.

## Checks

| Command | Coverage and prerequisites |
| --- | --- |
| `pnpm check` | Typecheck, lint, format, unit/server tests and build; no external services. |
| `pnpm typecheck` | App and package source, UI fixtures and E2E tests; does not build frontend assets. |
| `pnpm test:watch` | Vitest watch loop. Server tests apply migrations to PGlite. |
| `pnpm test:ui` | Isolated visual/accessibility fixtures in Chromium, no API; macOS baselines. |
| `pnpm test:e2e` | Rebuilds the frontend and starts a fresh synthetic API harness. |
| `pnpm test:postgres` | Disposable PostgreSQL 17 clusters, requiring `initdb` and `pg_ctl` on PATH. |
| `POSTGRES_TEST_CONTAINER=1 pnpm test:postgres` | Docker alternative to local PostgreSQL binaries. |
| `pnpm test:image` | Builds and probes the production image; requires a running Docker daemon. |

Install Chromium once before browser checks:

```bash
pnpm --filter @smashclub/web exec playwright install chromium
pnpm test:e2e local-sign-in.spec.ts # optional focused browser run
```

E2E always starts its own harness and ignores `DEV_CACHE_DIR`, preventing an unrelated local process or history cache from changing fixtures. Set `E2E_PORT` (default 3310) or `UI_PORT` (default 3411) when testing another checkout. E2E accepts `CHROMIUM_PATH` to use an explicitly chosen compatible browser. Failures retain screenshots and traces. See [UI review](ui-visual-review.md) and [deployment assurance](deployment-assurance.md) for review and CI requirements.

CI splits the browser suite across four runners. Each shard owns a fresh database
and API harness, runs one browser worker, and retains whole test files together.
The lists in `apps/web/e2e-shards` balance whole files using recent CI timings.
Add or move a spec in exactly one list. CI checks the lists against Playwright's
discovery before running each shard.
**All checks** requires all four shards and the combined **Browser report**. For validated version-only PRs, Publish runs those checks on the exact main commit.
The `browser-report` artifact contains the merged HTML report; failed traces and
page captures are also available in artifacts suffixed with the shard number.
Shard failures do not cancel the other shards. Retries remain disabled.

To reproduce one shard locally, build once, then run:

```bash
pnpm --filter @smashclub/web build
E2E_PORT=3311 pnpm --filter @smashclub/web test:e2e --test-list=e2e-shards/1.txt
```

For concurrent local shards, give each a different `E2E_PORT` and `--output`
directory. If collecting blob reports, also give each a different
`PLAYWRIGHT_BLOB_OUTPUT_DIR`. Tests must create their own mutable event data or
use a named seeded fixture; they must not depend on a different test file having
run first. Do not solve missing controls or slow requests by increasing timeouts
without inspecting the retained trace.

`pnpm lint:fix` applies safe Oxlint fixes; `pnpm format` writes Prettier formatting. Oxlint checks workspace import direction and cycles, correctness, React hooks, accessibility, and bounded complexity. Existing large modules have named overrides. Prettier excludes generated migration snapshots, engine fixtures, legacy Python, and prose docs. `pnpm rank-eval` evaluates WHR variants against independent baselines.

### Focus checks on changed workspaces

From the repository root, run the affected checks for your branch and working tree. Fetch `origin/main` first if your local remote-tracking branch is stale.

```bash
pnpm exec nx affected -t typecheck test
pnpm exec nx affected -t typecheck test --explain
```

Nx uses package dependencies and each task's inputs to select changed packages and consumers. The preview prints the selected tasks and the paths that selected them. For a comparison between committed trees, pass `--base=origin/main --head=HEAD`. Giving `--head` excludes uncommitted edits.

The `typecheck` targets run the existing package scripts and reuse successful results locally. Pass `--skipNxCache` when you need a fresh typecheck. The `test` targets run the five package Vitest projects in the root configuration. The server suite uses the same Vitest configuration and reads the database package's migrations. Unit tests run fresh each time. If Nx cannot build the graph or a change spans workflows, infrastructure, or another root-level input outside Nx, run `pnpm check`. It includes the root `ci` Vitest project, lint, format, and build. Run the browser, PostgreSQL, and production-image commands separately when they apply.

Nx's Projects view shows package dependencies. The Tasks view shows execution prerequisites. Typechecks and unit tests read workspace packages from source and can run in parallel. The real browser tests serve the built web app, so Nx runs the web build before the browser test target.

```bash
pnpm exec nx run @smashclub/web:test:e2e --graph
pnpm exec nx run @smashclub/web:test:e2e -- local-sign-in.spec.ts
```

If a restricted shell denies Nx's local sockets, retry with `NX_DAEMON=false NX_ISOLATE_PLUGINS=false` or use `pnpm check`.

### Troubleshooting

Run `pnpm dev:doctor` first. It reports Node/pnpm mismatches, missing dependencies, browser installation, PostgreSQL 17 binaries and Docker availability. PostgreSQL, Docker and OAuth are optional for the default rehearsal. Docker builds exclude host dependencies, build/test artifacts and local configuration through `.dockerignore`. A Node mismatch can be corrected for this checkout with `fnm install && fnm use`; changing the global fnm default is unnecessary.

Local servers and Chromium need permission to bind sockets and launch processes. An agent sandbox can reject those operations with `EPERM`, and PostgreSQL can fail to create shared memory there; run the same checks in an ordinary terminal or grant the command access outside that sandbox. These startup failures are not passing tests. If a port is occupied, stop the other rehearsal or select another port.

## PostgreSQL-backed server

Create a local database, then copy and fill in the repository-root configuration:

```bash
createdb smashclub
cp .env.example .env
pnpm dev:postgres
```

Open <http://localhost:5173/login>, matching the example auth origin. The server watches its sources, reads `.env` at startup, and applies migrations using a default path resolved from its module location. `MIGRATIONS_DIR` can override that path. `.env` is ignored by Git. Configure at least one OAuth provider and a verified bootstrap admin email for authenticated development. Native events do not require Challonge credentials. The rehearsal's sample password accounts are never enabled by this server. Use `pnpm --filter @smashclub/server dev` when only the API is needed. When using the built SPA rather than Vite, set `BETTER_AUTH_URL` to its API origin.

Native event nights use Act-PG in the `native_act` schema by default. Startup imports existing native live/completed nights and recovers pending handoffs before accepting traffic. The normal pool lock establishes ownership for a new night; there is no adoption toggle. Once locked, use the event desk for attendance, resources, scores and pause/resume. Draft SQL editing stays frozen. Publication and rating recovery run durably in the background; the desk exposes publication status, recovery and reviewed result corrections. See [the native API notes](native-live-api.md) and read the [WHR-only migration guide](whr-only-migration.md) before upgrading an existing database.

For image rollback and releases that add durable native commands, follow the
[journal compatibility and recovery procedure](deployment-assurance.md#native-journal-compatibility-and-rollback).
Switching to an older image does not by itself establish journal or SQL compatibility.

## Configuration

The source of truth is [`apps/server/src/env.ts`](../apps/server/src/env.ts). Values relevant to setup are:

| Variable | Use |
| --- | --- |
| `DATABASE_URL` | Required PostgreSQL connection string for the normal server. |
| `MIGRATIONS_DIR` | SQL migration directory; defaults to the workspace migration folder locally, with an explicit container override. |
| `PORT` | API port, default `3000`. |
| `LOG_LEVEL` | Logger verbosity; development commands default to `warn`, other server starts default to `info`. |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | Auth secret and public base URL for a real deployment. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth provider credentials. |
| `ADMIN_EMAILS` | Comma-separated verified primary emails allowed to bootstrap the first administrator. |
| `CHALLONGE_API_KEY`, `CHALLONGE_USERNAME` | External sync and seeding integration. Native events do not need them. |
| `CROWD_PICKS_PILOT` | Defaults to `true`. Set `false` to hide Crowd Picks and block its API. Organisers can enable automatic picks for upcoming matches. |
| `CHALLONGE_SCORE_WRITES` | Explicit opt-in to send organiser scores upstream; defaults to `false`. Rehearse with a disposable Challonge tournament before enabling it. |
| `WEB_DIST_DIR` | Built frontend directory when Fastify serves the SPA. |
| `TRUST_PROXY` | Set to `true` only behind a trusted proxy so per-client live-feed limits use the forwarded address. |
| `SSE_MAX_*` | Connection, per-IP, lifetime and buffered-byte limits for public live streams. |

`ADMIN_EMAILS` bootstraps the first administrator when the database has no verified admin. The address must be the account's verified primary sign-up email; an address from a later linked provider does not count. After that first promotion, the stored account role controls access. Use **Admin → Admins** to promote a signed-in, verified account or remove an administrator. Changes take effect on that account's next API request, including in an open session. The last verified admin cannot be removed until another account is promoted. Changing `ADMIN_EMAILS` after bootstrap does not add or remove admins; it can be unset once the first admin has signed in.

Users can link Discord and Google from `/me` after signing in with their original provider. Signing in separately with a new provider creates a separate account. Admin access follows the account across linked providers.

### Optional public GitHub feedback

Nemesis can open public issues on `ashleylamont/smashclub-seeding` from **Give feedback** in the app footer. Reporters review the summary, description, app version and build before posting. They can use Nemesis while signed out. Past private reports remain under **Admin → Review → Past private feedback** until their 90-day expiry.

1. Create a dedicated [GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) with repository **Issues: Read and write**, disable webhooks, and install it only on `ashleylamont/smashclub-seeding`. Generate a private key for the app.
2. Set `FEEDBACK_GITHUB_APP_ID` and `FEEDBACK_GITHUB_INSTALLATION_ID` on the server. Mount the PEM as a read-only secret and set `FEEDBACK_GITHUB_PRIVATE_KEY_FILE` to that file's absolute path. Keep all three settings out of client builds and committed manifests. The Kubernetes example uses `smashclub-secrets` for scalar settings. Add a separate read-only Secret volume for the PEM in your deployment overlay.
3. Restart the app to load credentials. Allow server egress to `api.github.com`. If the server trusts forwarded addresses, put it behind an ingress that sanitises them and prevent direct access to the pod. The app limits public posts to four per address per 15 minutes, 12 per hour across the repo, and 40 per day. These limits share the database across replicas. [GitHub App installation authentication](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)

Without the optional configuration, the dialog offers a manual GitHub draft. Automated tests use a synthetic publisher. Direct submission stores a receipt with the request fingerprint and an anonymous rate bucket. Daily cleanup clears address buckets at least 24 hours old. It keeps the receipt for duplicate protection. The issue body carries an opaque marker so Nemesis can look it up after an interrupted post. When GitHub's response is lost, retrying the same report checks its receipt or looks for the issue up to five times in the first day. Unconfirmed reports can still be checked in GitHub's issue list. Nemesis never sends a second create request for an unresolved attempt.

### Optional Jev claim review

Set `JEV_CLAIM_REVIEW_ENABLED=true` and provide `TYPESAFE_API_KEY` through the server's secret store. Review is off by default. Enable [TypeSafe's zero data retention setting](https://help.typesafe.ai/articles/5974925716) for the API organisation before using it with real claims.

When someone with a verified email opts in on the claim form, Nemesis sends their account name and email and the public player alias and company to [TypeSafe System One](https://docs.typesafe.ai/api/system-one). In advisory-only mode it can also send the optional note with consent. Nemesis stores the score summary, model, rubric version and assessment time alongside the original claim. A likely match appears first among pending claims. Inconclusive, unavailable and skipped assessments remain in the ordinary manual queue.

Auto-approval is separately opt-in with `JEV_CLAIM_AUTO_APPROVE_ENABLED=true`. Any provider-verified account email is eligible. Jev must clear both `JEV_CLAIM_AUTO_APPROVE_MIN_SCORE` (default 3.5 out of 4, allowed range 3.5–4) and `JEV_CLAIM_AUTO_APPROVE_MIN_CONFIDENCE` (default 0.80, allowed range 0.65–1). Confidence measures how concentrated the model's answer is across the rubric levels. Automatic review omits the claim note. Numbered aliases, claims with another pending or approved claimant, and claims with a prior admin decision for that account and profile stay manual. The admin queue records automatic approvals and administrators can revoke them.

Run the same synthetic cases against the live model with a locally configured TypeSafe key. The command prints case names and decisions and exits nonzero if an unambiguous case is misclassified or if a provider request fails. Borderline cases allow either decision and show the resulting scores.

```sh
pnpm --filter @smashclub/server exec node --import tsx test/calibrateJevClaims.ts
```

### Optional Jev recap ranking

Set `JEV_RECAP_RANKING_ENABLED=true` with the same `TYPESAFE_API_KEY`. On the first view of a completed recap, Nemesis can send up to twelve already-published highlight headings and details for ordering. The recap still shows at most six, and statistics, scores and placements come from the existing facts engine.

The database saves one attempt per event and exact shortlist. Later views reuse the saved order, including after a restart. If a request fails or the process stops before recording the result, the original deterministic order is used for that input. A changed shortlist can be ranked once as new input.

## Initial data

After deploying and configuring the server, import the player registry and historical tournament slugs. Put your registry at `legacy/players.yaml` (a gitignored path; see the [format example](../legacy/players.yaml.example)). Run this from the repository root so `$PWD` resolves the input paths before pnpm starts the tool in its package directory:

```bash
DATABASE_URL=postgres://... pnpm --filter @smashclub/import-registry start \
  --players "$PWD/legacy/players.yaml" \
  --tournaments "$PWD/legacy/challonge_tournaments.txt"
```

Then sign in with a verified `ADMIN_EMAILS` bootstrap account, sync tournaments under **Admin → Tournaments**, and resolve unmatched entrants under **Admin → Review**. The scheduler also refreshes registered tournaments. Ratings recompute after eligible results and identity decisions change.

## Kubernetes

The [Dockerfile](../deploy/Dockerfile) builds the web app and server into one image and sets the migration and web paths. The [deployment](../deploy/k8s/deployment.yaml) runs one replica with `Recreate` so the in-process scheduler has one owner; a PostgreSQL advisory lock is a backstop. Copy the [example secret](../deploy/k8s/secret.example.yaml) to `deploy/k8s/secret.yaml` and fill in real values. Replace the image and public `BETTER_AUTH_URL` placeholders in the deployment, then apply the manifests:

```bash
docker build -f deploy/Dockerfile -t <registry>/smashclub:<tag> .
kubectl apply -f deploy/k8s/secret.yaml
kubectl apply -f deploy/k8s/deployment.yaml
kubectl apply -f deploy/k8s/ingress.yaml
```

Keep `secret.yaml` out of version control. Schedule regular database backups; PostgreSQL holds the club's player, event and result records.

The public `/api/live` streams have global and per-IP connection caps, a maximum lifetime and a buffered-byte limit. Set `TRUST_PROXY=true` only when requests pass through the trusted ingress; leave it off for direct exposure.

## Versioned releases

Nemesis has one application version, tracked in `apps/web/package.json`, covering the web app, API and the rest of the deployed image. Each pull request adds a `@smashclub/web` Changeset with `pnpm changeset`. Choose the SemVer bump and describe the change in terms a player or organiser can understand. Use the [note format](../.changeset/README.md) for a change category and optional screenshots. The required **All checks** gate verifies that the PR adds a valid note. A release-only PR passes by consuming existing notes and updating the version and changelog.

On `main`, **Version Nemesis** opens or updates the Changesets version PR and queues it for GitHub auto-merge. Required CI checks still gate that merge. A version bump on `main` makes **Publish** run full CI, publish the verified image under the numeric version and create the matching annotated tag and GitHub Release. GitHub releases and the in-app `/changelog` open with the same short highlights. Expand the full notes to see the grouped changes, their Sydney merge dates and source builds. In-app version headings link to the tagged release.

### Enable the release bot

Install a GitHub App on this repository with repository **Contents** and **Pull requests** set to **Read and write**. Add its client ID as the Actions variable `NEMESIS_RELEASE_APP_CLIENT_ID` and its private key as the Actions secret `NEMESIS_RELEASE_APP_PRIVATE_KEY`. The workflow also accepts the Client ID as a repository secret with the same name. Enable **Allow auto-merge** in the repository's pull request settings, then run **Version Nemesis** once to process any pending notes. The job uses a short-lived installation token scoped to this repository so its PRs start normal CI.

A maintainer can also fetch `origin/main`, run `pnpm changeset version` on a branch from it and open a release-only PR. The merged version publishes through the same workflow. For a tagged rebuild, an existing or manually pushed version tag must match its main commit and app version.

### Monitor and recover a version PR

**Version Nemesis** keeps the signed version PR commit in place while its required checks run or GitHub completes auto-merge. Feature PRs can keep merging. Changesets added after the bot generates the candidate stay on `main` for the next version.

If other PRs advance `main` before the version PR merges, **Publish** verifies the signed candidate separately and uses that commit for the numbered image and annotated tag. The rolling `main` image follows verified commits on `main`. In the **Publish** run, follow **Resolve the numbered release source** to identify the release commit. If numbered publication fails, inspect and rerun that exact **Publish** run after resolving the failure.

- If the latest version PR checks fail, inspect the run for its exact head. To retry that candidate, [rerun its CI jobs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs). If `main` advanced, a new push or **Run workflow** on `main` lets **Version Nemesis** replace a confirmed failed or conflicted candidate. Rerunning an older **Version Nemesis** run uses its original source commit.
- If the step that enables auto-merge fails, inspect its error and verify the open PR still points to the signed release App commit. To resume, [enable auto-merge](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request) with the merge commit method. If GitHub already offers a merge after the required checks pass, use **Create a merge commit**. Automatic version runs leave existing PRs with auto-merge disabled alone.

## Diagnostics and private source maps

Set the public project DSNs separately at runtime. `SENTRY_DSN` enables API monitoring and `SENTRY_WEB_DSN` enables browser monitoring. Only the latter is returned by `/monitoring.json`. Never supply an auth token as a DSN. The seeded sandbox ignores both. Removing the variables and restarting disables diagnostics on subsequent loads. The database-backed health probe is `GET /healthz`.

Sentry receives filtered errors, selected operational messages and sampled timing data. Production samples half of traces and about 5% of frequent server-side event polls. There is no Session Replay or click recording. Keep the notice at `/privacy` in sync with the data sent. The browser regression test intercepts synthetic envelopes locally.

Both projects use `nemesis@<version>`. Filter errors by `build` (the full commit SHA), `runtime` and `surface`. Browser errors include viewport size class, browser-reported connectivity and tab visibility. API errors include method, failure status and the registered tRPC procedure when available. A procedure can fail with 500 inside a batch whose overall response is 207. Raw request data, arbitrary tags and error messages stay excluded.

**Publish** registers numbered GitHub releases in Sentry after the verified image and release tag exist. The job checks out the exact numbered commit with history, rebuilds the private maps and compares every script against that image. It can replace the injected debug ID only when the script then matches byte for byte. The final step links commits, uploads both sets of maps and finalizes the release. Only that step receives the repository Actions secret `SENTRY_AUTH_TOKEN` (a dedicated Sentry `org:ci` token). Keep the token and source maps out of runtime images and downloadable artifacts.

If registration fails, inspect the failed **Register release and private source maps** step and retry the failed job while the verified image artifact is available. For manual recovery use a clean Linux checkout of the tag, the pinned toolchain and an authenticated Sentry CLI. Run the same checks against the published image at its verified digest before uploading. Never serve the local release build.

GitOps can deploy later or skip a version. Once the production image and health check are verified, check for an existing deployment and record the actual rollout time once. Set `VERSION` to the running numeric version and `FINISHED` to its ISO 8601 timestamp.

```sh
sentry release deploys "ashley-lamont-u5/nemesis@$VERSION"
sentry release deploy "ashley-lamont-u5/nemesis@$VERSION" production "Nemesis $VERSION" --finished "$FINISHED" --url https://nemesis.ashl.dev/
```
