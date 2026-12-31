# Automated Merge Up Action

[![Lint Codebase](https://github.com/alcaeus/automatic-merge-up-action/actions/workflows/linter.yml/badge.svg)](https://github.com/alcaeus/automatic-merge-up-action/actions/workflows/linter.yml)
[![CI](https://github.com/alcaeus/automatic-merge-up-action/actions/workflows/ci.yml/badge.svg)](https://github.com/alcaeus/automatic-merge-up-action/actions/workflows/ci.yml)
[![Check dist/](https://github.com/alcaeus/automatic-merge-up-action/actions/workflows/check-dist.yml/badge.svg)](https://github.com/alcaeus/automatic-merge-up-action/actions/workflows/check-dist.yml)
[![CodeQL](https://github.com/alcaeus/automatic-merge-up-action/actions/workflows/codeql-analysis.yml/badge.svg)](https://github.com/alcaeus/automatic-merge-up-action/actions/workflows/codeql-analysis.yml)
[![Coverage](./badges/coverage.svg)](./badges/coverage.svg)

This action creates a pull request to merge commits from one branch into
another. It is designed to run on every push to keep branches for newer versions
up-to-date.

## Usage

The following workflow acts on every push to a versioned branch and creates a
pull request up to the next branch. It is also available as
[examples/merge-up.yml](examples/merge-up.yml).

```yaml
name: Merge up

on:
  push:
    branches:
      # Keep this in sync with branchNamePattern
      - v*.*

permissions:
  contents: write
  pull-requests: write

env:
  # The action uses the GitHub CLI, which reads its token from this variable
  GH_TOKEN: ${{ github.token }}

jobs:
  merge-up:
    name: Create merge up pull request
    runs-on: ubuntu-latest

    steps:
      - name: Checkout
        uses: actions/checkout@v7
        with:
          # Fetch all branches and their history, not just the pushed commit
          fetch-depth: 0

      - name: Create pull request
        uses: alcaeus/automatic-merge-up-action@main
        with:
          ref: ${{ github.ref_name }}
          branchNamePattern: 'v<major>.<minor>'
          fallbackBranch: 'main'
```

`@main` always runs the latest version. To pin a version, use a
[release](https://github.com/alcaeus/automatic-merge-up-action/releases) tag,
such as `@1.1.0`.

### Requirements

- Check out the repository with `fetch-depth: 0`, and keep the pushed commit
  checked out: the pull request's branch is created or updated from it.
- Set the `GH_TOKEN` environment variable. See [Tokens](#tokens).
- The `hasConflicts` [output](#outputs) needs Git 2.38 or later, which
  GitHub-hosted runners have.

### Branch selection

The branch selection algorithm will target the branch for the next SemVer
release with its pull request. For example, assuming a commit was pushed to
`v1.3`, the branch selection will consider the following branches in order:

- `v1.4`
- `v2.0`
- The configured fallback branch (if set)

Only the immediately following version of each kind is considered. If `v1.4`
does not exist but `v1.5` does, `v1.5` is not found unless `v1.4` is listed in
[`ignoredBranches`](#ignoredbranches-optional).

If no matching branch is found, or if the pushed branch does not match the
pattern, the action succeeds without creating a pull request. The same applies
when no mergeable commits are found. Once the merge-up pull request has been
merged, the action will repeat the process until no matching branch has been
found. It can thus be used to efficiently merge changes up through several
releases, ensuring branch protection rules and CI requirements are met.

### Existing pull requests

The action keeps one merge-up pull request open for each pair of branches. When
new commits are pushed and a pull request is already open, the action updates it
instead of creating another one:

| Temporary branch                  | What the action does           |
| --------------------------------- | ------------------------------ |
| Has no other commits              | Fast-forwards the branch       |
| Has other commits, no conflicts   | Merges the new commits into it |
| Has other commits, with conflicts | Replaces the pull request      |

Other commits, such as a conflict resolution, are kept by merging into the
branch. To replace a pull request, the action opens a new one and then closes
the old one.

When a pull request is updated:

- Its description is replaced, including manual edits.
- Its title and labels are left as they are.
- With `assignApprover`, a review is also requested from the latest approver.
- Auto-merge is left as it is, even with `enableAutoMerge`. It is only enabled
  on new pull requests, so turning it off lasts.
- After re-running an older workflow run, the description can list fewer commits
  than the pull request contains. The next push fixes it.

When a pull request is replaced, the old one receives a comment linking to the
new one. Its temporary branch is kept, so you can take over any work from it,
such as by cherry-picking your commits onto the new branch.

The action recognizes its pull requests by the target branch and the name of the
temporary branch, `merge-<source>-into-<target>-<timestamp>`. Pull requests from
forks are ignored. If several match, only the newest is updated. Once a pull
request is merged or closed, the next push creates a new one.

Two runs for the same branch must not overlap, or both may open a pull request.
Use a `concurrency` group as shown in the sample workflow:

```yml
concurrency:
  group: merge-up-${{ github.ref }}
```

### Dev branches

In addition to the `branchNamePattern` you can also specify a
`devBranchNamePattern` input. This can be used if you are maintaining multiple
major versions at the same time. Considering the default value for
`branchNamePattern` (`<major>.<minor>`) and a `devBranchNamePattern` of
`<major>.x`, the candidate branches when a commit is pushed to `v1.3` looks like
this:

- `v1.4`
- `v1.x`
- `v2.0`
- `v2.x`
- The configured fallback branch (if set)

When pushing to a branch that matches the dev name pattern (e.g. `v1.x`), only
branches for the next major version are considered:

- `v2.0`
- `v2.x`
- The configured fallback branch (if set)

### Tokens

You can use the default `github.token` if you grant it these permissions:

```yml
permissions:
  contents: write
  pull-requests: write
```

The repository or organization setting "Allow GitHub Actions to create and
approve pull requests" also has to be enabled.

The default token has two limitations, which come from how GitHub treats
[events triggered by `GITHUB_TOKEN`](https://docs.github.com/en/actions/concepts/security/github_token):

- Workflows for the pull request, both when it is created and when it is
  updated, only run after somebody with write access approves them.
- A merge performed by auto-merge that was enabled with this token does not
  start `push` workflows, so the next merge-up is not triggered.

To avoid both, create a custom token with the `repo` scope (or use a GitHub App
installation token) and use it for `GH_TOKEN`. Also pass it to the `token` input
of the checkout action, so that the new branch is pushed with it.

## Resolving Conflicts

The action creates an intermediate branch as head reference for the pull
request. For example, when merging `v1.3` into `v1.4`, the action will create a
branch named `merge-v1.3-into-v1.4-<timestamp>`. If there are conflicts in this
merge, you can resolve these conflicts in this branch. There are two approaches
for this.

The action also adds commits to this branch when the source branch receives new
ones (see [Existing pull requests](#existing-pull-requests)). Pull before you
start, and again if your push is rejected.

### Using an AI agent

The description of the pull request contains instructions for AI agents. Give
your agent the URL of the pull request and ask it to resolve the conflicts.
Review the result before you merge it. If auto-merge is enabled and the target
branch doesn't require a review, the pull request merges as soon as its checks
pass.

### Starting an agent automatically

Use the `hasConflicts` output to start your own automation. The examples do this
with Claude Code:

- [examples/merge-up-with-conflict-resolution.yml](examples/merge-up-with-conflict-resolution.yml)
  creates the pull request and starts the second workflow if there are
  conflicts.
- [examples/resolve-conflicts.yml](examples/resolve-conflicts.yml) merges the
  target branch, lets the agent resolve the conflicts, pushes the result and
  disables auto-merge, so that you can review it.

The second workflow is started again after each update for as long as the pull
request has conflicts.

Copy both to `.github/workflows/`, name the first one as you like and keep the
name of the second one. Add an `ANTHROPIC_API_KEY` secret.

With the default `github.token`, the other workflows of the pull request don't
run for the pushed resolution until somebody approves them. See
[Tokens](#tokens).

Don't use the description of the pull request as the prompt for an automated
agent: it can be edited and contains commit subjects.

### Merge Base Branch

In the example above, you can merge `v1.4` into this intermediate branch and
resolve conflicts:

```shell
git merge --no-ff v1.4
```

After resolving conflicts, conclude the merge and push commits.

### Starting fresh

If you would instead like to perform the merge manually, you can start out
fresh. In the example above, this would look something like this:

```shell
git reset --hard v1.4
git merge --no-ff v1.3
```

After resolving conflicts, conclude the merge and push commits. This will
require force-pushing since the commit history of the branches will diverge. Use
`git push --force-with-lease`, so that you don't overwrite commits the action
added in the meantime.

### Ignoring changes

Some changes should not be carried over to the newer branch. To record them as
merged without applying them, use the `ours` merge strategy:

```shell
git reset --hard v1.4
git merge --strategy=ours v1.3
```

This also requires force-pushing. Later commits from `v1.3` are merged on top,
so the changes you ignored stay ignored.

Enable "Automatically delete head branches" in the repository settings if you
want the intermediate branches to be removed once they are merged.

## Configuration

The action supports the following input parameters:

### ref (required)

The `ref` input identifies the reference being pushed. Typically, this will be
`${{ github.ref_name }}`

### branchNamePattern (optional)

The `branchNamePattern` input can be used to configure the naming strategy for
versioned branches. It defaults to `<major>.<minor>`. `<major>` and `<minor>`
inside this pattern are used as placeholders and replaced accordingly. Note that
the pattern needs to contain both placeholders for the action to function
correctly. The branch name pattern is used for the following purposes:

- To check if the source ref name matches a versioned branch. For this purpose,
  the `<major>` and `<minor>` are replaced with `[0-9]+` to perform a `RegExp`
  match
- To generate new branch names. When checking for branches, the placeholders are
  replaced with the computed values according to the SemVer release.

### devBranchNamePattern (optional)

The `devBranchNamePattern` input can be used to configure the naming strategy
for development (i.e. upcoming versions) branches. By default, it is empty and
supports `<major>` as a placeholder. This pattern is used to match the branch
name if it does not match the `branchNamePattern`, and is used to generate
candidate branch names, where the `<major>` placeholder is replaced with the
computed value according to the SemVer release.

### fallbackBranch (optional)

If your branch naming pattern involves a non-versioned branch for the upcoming
version (e.g. `main`), the `fallbackBranch` option can be used to specify this
branch name. If no versioned branch was found, the pull request will target this
fallback branch instead. The "Branch Selection" chapter above explains the order
of operations. The fallback branch has to exist: unlike the versioned branches,
it is not checked before use.

### ignoredBranches (optional)

A JSON list of branches that are never used as a merge target, such as versions
that are no longer maintained. Defaults to `[]`.

```yaml
ignoredBranches: '["v1.4", "v1.x"]'
```

When a versioned branch is ignored, the following version is considered instead:
with `v1.4` ignored, a push to `v1.3` looks for `v1.5`. The fallback branch is
not affected by this list.

Ignoring both `v2.0` and `v2.x` does not make the action look for `v3.0`.

### enableAutoMerge (optional)

Set to `true` to enable auto-merge on the resulting pull request. Accepted
values are `true` and `false` (also capitalized or in upper case); anything else
fails the run. The default is `false`.

The repository has to allow auto-merge and merge commits. Automatic merges are
always done using the "merge" strategy. If the target branch has no requirements
that block merging, GitHub CLI merges the pull request right away. If enabling
auto-merge fails, the run fails, but the pull request remains open.

### labels (optional)

A comma-separated list of labels to add to the created pull request (e.g.
`merge-up` or `merge-up,automated`). The labels must already exist in the
repository. By default, no labels are added.

### assignApprover (optional)

Set to `true` to request a review on the created pull request from the user who
approved the pull request that was just merged into the source branch. It
accepts the same values as `enableAutoMerge`. If no approval is found, for
example after a direct push, the pull request is created without a review
request.

## Outputs

- `pullRequestUrl`: URL of the created or updated pull request.
- `branchName`: name of the temporary branch of that pull request.
- `targetBranch`: branch that the pull request merges into.
- `hasConflicts`: `true` if the pull request had merge conflicts when it was
  created or last updated, `false` otherwise. It is not set if Git can't tell.
  Conflicts that appear later, when the target branch moves, are not reported.

No outputs are set if no pull request was created or updated.

## Determine next branch

There is a separate action named `get-next-branch` that can be used to run the
branch detection logic and return the determined information. This is useful if
you want to run your own logic for handling merges.

```yaml
- name: 'Determine branch to merge up to'
  id: get-next-branch
  uses: alcaeus/automatic-merge-up-action/get-next-branch@main
  with:
    ref: ${{ github.ref_name }}
    branchNamePattern: 'v<major>.<minor>'
    fallbackBranch: 'master'
```

This action takes the `ref`, `branchNamePattern`, `devBranchNamePattern`,
`fallbackBranch` and `ignoredBranches` inputs described above. It needs a
checkout with `fetch-depth: 0`, but no token. It sets two outputs:

- `hasNextBranch`: `true` if the branch detection logic found a branch to merge
  up to, `false` otherwise.
- `branchName`: the name of the next branch in the merge chain. It is empty if
  `hasNextBranch` is `false`.

## Contributing

See [AGENTS.md](AGENTS.md) for how the project is laid out, built, tested and
released.
