import * as exec from '@actions/exec'
import type { ExecOptions, ExecOutput } from '@actions/exec'
import { escapeRegex } from './regex'

export type Commit = {
  hash: string
  subject: string
}

export type CommitList = Commit[]

export type PullRequestResult = {
  id: number
  url: string
}

export async function branchExists(branchName: string): Promise<boolean> {
  const output: ExecOutput = await exec.getExecOutput('git', [
    'branch',
    '--list',
    '-r',
    `origin/${branchName}`
  ])

  return output.stdout.includes(branchName)
}

export async function createBranch(branchName: string): Promise<void> {
  await exec.getExecOutput('git', ['checkout', '-b', branchName])
}

export async function pushBranch(branchName: string): Promise<void> {
  await exec.getExecOutput('git', ['push', 'origin', branchName])
}

export async function createPullRequest(
  branchName: string,
  baseName: string,
  labels: string[] = [],
  reviewer?: string
): Promise<PullRequestResult> {
  const title = `Merge ${branchName} into ${baseName}`
  const formattedCommitList: string = formatCommits(
    await getCommitList(branchName, baseName)
  )

  const bodyText = `
Merge new changes from ${branchName} into ${baseName}.

<h2>Commits</h2>
${formattedCommitList}

<details>
  <summary><h2>Resolving conflicts</h2></summary>
  To resolve any conflicts, check out the temporary branch and run the following command:

    git merge ${baseName} -m "Resolve conflicts in ${baseName}"
</details>

<details>
  <summary><h2>Ignoring changes</h2></summary>
  To ignore from the remote branch, first reset the temporary branch to ${baseName} and manually merge using the \`ours\` merge strategy:

    git reset --hard ${baseName}
    git merge --strategy=ours ${branchName} -m "Ignore changes from ${branchName}"

  Then, push the temporary branch to update the pull request.
</details>

<details>
  <summary><h2>Instructions for AI agents</h2></summary>

Follow these steps when asked to resolve conflicts in this pull request.

1. Check out the head branch of this pull request and run \`git fetch origin\`.
2. Run \`git merge --no-ff origin/${baseName}\`. In a conflict, "ours" is ${branchName} and "theirs" is ${baseName}.
3. Follow the repository's own instructions for merging up, for example in \`AGENTS.md\`, if there are any.
4. Resolve each conflict hunk by hunk, keeping what both sides intended. Don't take a whole file from one side unless the other side's changes are obsolete.
5. Stage the files by name, make sure no conflict markers are left, and commit the merge.
6. Push without rebasing or force-pushing.
7. Comment on this pull request to explain each resolution, and say what you are unsure about.

Don't merge this pull request, and don't enable auto-merge.
</details>`

  const options: ExecOptions = {
    input: Buffer.from(bodyText)
  }

  const args = [
    'pr',
    'create',
    '--base',
    baseName,
    '--title',
    title,
    '--body-file',
    '-'
  ]
  for (const label of labels) {
    args.push('--label', label)
  }
  if (reviewer) {
    args.push('--reviewer', reviewer)
  }

  const output: ExecOutput = await exec.getExecOutput('gh', args, options)

  const matches = output.stdout.match(
    /(https:\/\/github\.com\/.+\/pull\/(\d+))$/m
  )
  if (!matches) {
    throw new Error(
      'Pull request created, but could not match pull request URL'
    )
  }

  return {
    id: Number(matches[2]),
    url: matches[1]
  }
}

export async function getMergedPullRequestApprover(
  sha: string
): Promise<string | undefined> {
  // Find the pull request that was merged by the pushed commit
  const prOutput: ExecOutput = await exec.getExecOutput('gh', [
    'api',
    `repos/{owner}/{repo}/commits/${sha}/pulls`,
    '--jq',
    '[.[] | select(.merged_at != null)] | first | .number // empty'
  ])
  const pullRequestNumber = prOutput.stdout.trim()
  if (!pullRequestNumber) {
    return undefined
  }

  // Resolve the login of the last user who approved that pull request
  const reviewOutput: ExecOutput = await exec.getExecOutput('gh', [
    'api',
    `repos/{owner}/{repo}/pulls/${pullRequestNumber}/reviews`,
    '--jq',
    '[.[] | select(.state == "APPROVED")] | last | .user.login // empty'
  ])
  const approver = reviewOutput.stdout.trim()

  return approver || undefined
}

export async function hasNewCommits(
  branchName: string,
  baseName: string
): Promise<boolean> {
  const output: ExecOutput = await exec.getExecOutput('git', [
    'branch',
    '-r',
    '--merged',
    `origin/${baseName}`
  ])

  const escapedRegex = escapeRegex(`origin/${branchName}`)
  const regex = new RegExp(`${escapedRegex}$`, 'm')

  return !regex.test(output.stdout)
}

// Returns undefined if git can't tell whether the branches conflict
export async function hasConflicts(
  baseName: string
): Promise<boolean | undefined> {
  // merge-tree merges without touching the working tree. It exits with 0 for a
  // clean merge and with 1 for conflicts. It also exits with 1 for a ref that
  // doesn't exist, but prints nothing in that case.
  const output: ExecOutput = await exec.getExecOutput(
    'git',
    ['merge-tree', '--write-tree', `origin/${baseName}`, 'HEAD'],
    { ignoreReturnCode: true }
  )

  if (output.exitCode > 1 || (output.exitCode === 1 && !output.stdout)) {
    return undefined
  }

  return output.exitCode === 1
}

export async function enableAutoMerge(
  pullRequestId: number,
  branchName: string,
  baseName: string
): Promise<void> {
  await exec.exec('gh', [
    'pr',
    'merge',
    pullRequestId.toString(),
    '--subject',
    `Merge ${branchName} into ${baseName} (#${pullRequestId})`,
    '--auto', // Enable auto-merge
    '--merge' // Use merge commit strategy
  ])
}

async function getCommitList(
  branchName: string,
  baseName: string
): Promise<CommitList> {
  const output: ExecOutput = await exec.getExecOutput('git', [
    'log',
    '--format="%h %s"',
    `origin/${baseName}..origin/${branchName}`
  ])

  const outputLines = output.stdout.split('\n')

  const results: CommitList = []
  for (const outputLine of outputLines) {
    const matches = outputLine.match(/^"?([^ ]+) (.*?)"?$/)
    if (!matches) {
      continue
    }

    results.push({
      hash: matches[1],
      subject: matches[2]
    })
  }

  return results
}

function formatCommits(commits: CommitList): string {
  if (!commits.length) {
    return ''
  }

  const commitList = commits
    .map((commit: Commit) => `<li>${commit.subject}: ${commit.hash}</li>`)
    .join('\n')

  return `<ul>${commitList}</ul>`
}
