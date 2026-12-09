<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

`node_modules/convex/docs/index.md` lists every page.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->

## Pull request verification

Before opening or updating a pull request, run `pnpm run verify:pr`. This
regenerates the Convex application files and fails if the committed generated
output is stale, verifies the pinned Convex Auth package and its patches
(`auth:native:verify-package`), and then runs the TypeScript checks. If
generation changes files, review and commit those files before rerunning the
command.

Workspace setup also runs `pnpm run verify:generated`, and the
`Verify generated files` GitHub Actions workflow runs it on every pull request,
so stale generated runtime code cannot merge silently. The workflow uses a
throwaway anonymous local Convex backend with no secrets. Convex codegen pushes
functions to a deployment, so never run this check in the Cloudflare build,
where it would target the preview or production deployment. The same workflow
runs `pnpm run test:scripts`, the `node:test` suites for `scripts/` (vitest
excludes `scripts/**/*.test.mjs`).

Convex AI guidance and installed skills (`.agents/skills/`, `.claude/skills/`,
`skills-lock.json`, `convex/native/_generated/ai/`) are tooling documentation,
not application runtime output, so `verify:generated` ignores them. The Convex
CLI refreshes them to the latest version whenever it sets up a new local
deployment, which happens on a worktree's first `pnpm dev`. When that leaves
them changed, commit them in the feature's pull request as their own
"Update Convex AI files" commit rather than leaving them uncommitted. If two
branches conflict on these files, take the newer version. Do not add
`npx convex ai-files update` to setup or verification scripts.

## GitHub integration & gateway

When working on anything involving GitHub auth (login), the Kino Relay GitHub
App (org/repo sync), webhooks, or `workers/gateway/`, **read
`docs/github-environments.md` first**. It documents the Auth/Relay/Gateway
naming scheme, the per-tier architecture, and a set of invariants (better-auth
gateway pinning, the load-bearing redirect rewrite, bundler traps, Convex
schema-vs-prod-data validation) where violations pass local tests but break
deployed OAuth flows.

## Analytics / PostHog

When adding or changing user-facing product flows, consider whether the change
should emit a PostHog event. Do not add analytics by default. Track only events
that help understand activation, conversion, retention, important feature usage,
or user-visible failures.

Before adding or changing analytics events, read `docs/analytics.md` for naming,
privacy, and event-shape rules.

## Internationalization

When adding or changing customer-facing UI, transactional emails, notifications,
validation, or errors, **read `docs/internationalization.md` first**. New features
must ship with complete `en-US`, `es-419`, and `zh-Hans` messages in the same PR.
Do not translate user-generated content, internal developer errors, admin/UI-lab
copy, or a deliberately deferred placeholder surface.

When changing gateway auth, matching package files
is not deployment verification. The app release does not deploy the standalone
OAuth gateways. Follow the rollout order in `docs/github-environments.md`, check
the deployed gateway's `/health` auth version, and verify a complete OAuth return
callback and authenticated page before reporting login as validated.
