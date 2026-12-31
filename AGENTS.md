# AGENTS.md

Instructions for AI agents and other contributors working on this repository.
User-facing documentation lives in [README.md](README.md).

## What this is

A JavaScript GitHub Action, written in TypeScript, that opens a pull request to
merge a release branch up into the next one. The repository ships two actions:

- **Create PR**: defined in `action.yml`, starts at `src/create-pr.ts` and is
  bundled to `dist/create-pr/index.js`.
- **Determine the target**: defined in `get-next-branch/action.yml`, starts at
  `src/get-next-branch.ts` and is bundled to `dist/get-next-branch/index.js`.

The rest of the source:

- `src/main.ts`: orchestration of both actions.
- `src/branch.ts`: `Branch` parses a ref name and picks the next branch.
- `src/git.ts`: every `git` and `gh` invocation. Keep external commands here.
- `src/inputs.ts`: reads and parses action inputs.
- `src/regex.ts`: turns a branch name pattern into a `RegExp`.

`examples/` holds workflows for users to copy. `merge-up.yml` is the basic
setup, and `merge-up-with-conflict-resolution.yml` is a variant of it that
starts `resolve-conflicts.yml`, so keep the two in sync.

## Commands

Use the Node.js version in `.node-version` for development. The actions
themselves run on the runtime set by `runs.using` in both `action.yml` files, so
don't use Node.js APIs that are newer than that.

```shell
npm ci
npm test              # Jest, with coverage
npm run lint          # ESLint
npm run format:check  # Prettier
npm run bundle        # format TypeScript and rebuild dist/
```

`npm run all` also regenerates `badges/coverage.svg`, which needs network access
to `img.shields.io`. The badge is only updated this way; CI does not do it.

## The `dist/` directory

`dist/` is committed, and it is what runs when somebody uses the action.

- After changing anything in `src/` or a production dependency, run
  `npm run bundle` and commit the result. The `Check dist/` workflow fails
  otherwise.
- Never edit files in `dist/` by hand.
- `rebuild-dist.yml` rebuilds `dist/` on Dependabot pull requests only. It needs
  the `DIST_APP_CLIENT_ID` and `DIST_APP_PRIVATE_KEY` Dependabot secrets.

## Behaviour to preserve

Users run this on every push, mostly with `@main` as shown in `README.md`, so a
change merged into `main` reaches them immediately.

- **Nothing to do is not a failure.** A ref that doesn't match the patterns, a
  missing next branch and no new commits all end the run successfully.
- **Candidate order** is next minor stable, current major dev, next major
  stable, next major dev, then `fallbackBranch`. Only the immediate successor of
  each kind is checked. Ignored names are skipped, which moves on to the
  following number.
- **The fallback branch is not checked** for existence or against
  `ignoredBranches`.
- **One open pull request per branch pair.** It is found by the name of its
  temporary branch, so keep the `merge-<from>-into-<to>-<timestamp>` format.
- **Work on a temporary branch is never overwritten.** Don't force-push it.
- **Auto-merge is only enabled on new pull requests.** Somebody, or an agent,
  may have disabled it to review a conflict resolution.
- **The temporary branch starts at the checked-out commit**, not at `ref`. The
  two are the same for a `push` workflow.
- **Remote refs are used** to find branches and commits, so the caller must
  check out with `fetch-depth: 0`.
- **`get-next-branch` never creates anything** and doesn't need a token. It
  calls `Inputs.fromActionsInput(false)`, because `core.getBooleanInput` throws
  for inputs that its `action.yml` doesn't declare.
- **Auto-merge always uses a merge commit.** Squashing or rebasing would leave
  the source commits unmerged, so they would be proposed again.
- **Commit messages stay readable**: they name the two release branches, not the
  temporary branch.
- **Conflict detection is informational.** If `git` can't tell, the run warns,
  leaves `hasConflicts` unset and still creates the pull request.
- **Conflict instructions are in two places** that need to agree: the pull
  request description in `src/git.ts`, and the prompt in
  `examples/resolve-conflicts.yml`. The automated prompt must not use the
  description, which can be edited and contains commit subjects.

## Changing inputs or outputs

Update all of these together:

1. `action.yml`, and `get-next-branch/action.yml` if it applies there too.
1. `src/inputs.ts`, including the constructor. Put inputs that only matter for
   pull requests behind `includePullRequestOptions`.
1. `__tests__/inputs.test.ts`, which asserts the number of input reads.
1. `README.md`.
1. `dist/`.

Keep new inputs optional with a default that leaves existing behaviour
unchanged.

## Testing

Tests live in `__tests__/` and mock `git.ts` and `@actions/core` with
`jest.spyOn`. `__tests__/git.test.ts` mocks `@actions/exec` instead. Large parts
of `src/git.ts` and the pull request flow in `src/main.ts` are not covered, so
check changes there with extra care. No test runs the example workflows.

`@actions/core` and `@actions/exec` are ESM-only. `jest.resolver.cjs` and the
`ts-jest` settings in `package.json` let Jest load them in CommonJS mode, and
`moduleResolution: Bundler` in `tsconfig.json` lets `ncc` bundle them.

## Linting

CI runs ESLint with `.github/linters/eslint.config.mjs`, and also
[super-linter](https://github.com/super-linter/super-linter), which checks
Markdown and YAML too. Format Markdown with Prettier:

```shell
npx prettier --write README.md AGENTS.md
```

## Dependencies

Dependabot sends weekly updates. TypeScript is held on 6.0 because
`@typescript-eslint` does not support TypeScript 7 yet.

## Commits and pull requests

- Write commit subjects and pull request titles in the imperative, without a
  `feat:` or `fix:` prefix and without a trailing period.
- Commit a `dist/` rebuild separately when it is large, such as for dependency
  updates.
- In the description, explain why, and say what was deliberately left out.

## Releasing

Releases are GitHub releases with generated notes, tagged `MAJOR.MINOR.PATCH`
without a `v` prefix (for example `1.1.0`). There are no moving major version
tags. `script/release` comes from the action template and only accepts
`v`-prefixed tags, so it doesn't match this scheme.

## Known limitations

- Ignoring both the dev branch and the `.0` branch of a major version doesn't
  lead to the following major version's stable branch. See the commented-out
  test case at the end of the data set in `__tests__/branch.test.ts`.
- Invalid JSON in `ignoredBranches` fails the run with a raw parse error.
- Conflicts are only checked when the pull request is created or updated, not
  when the target branch moves afterwards.

The action leaves conflict resolution to agents outside of it
([#178](https://github.com/alcaeus/automatic-merge-up-action/issues/178)). An
open feature idea is opening the whole chain of merge-ups at once as stacked
pull requests
([#181](https://github.com/alcaeus/automatic-merge-up-action/issues/181)).
