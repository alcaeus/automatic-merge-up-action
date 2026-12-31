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

export type OpenPullRequest = PullRequestResult & {
  branchName: string
  autoMergeEnabled: boolean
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

/**
 * Finds the newest open merge-up pull request from branchName into baseName
 */
export async function findMergeUpPullRequest(
  branchName: string,
  baseName: string
): Promise<OpenPullRequest | undefined> {
  const output: ExecOutput = await exec.getExecOutput('gh', [
    'pr',
    'list',
    '--state',
    'open',
    '--base',
    baseName,
    '--limit',
    '1000',
    '--json',
    'number,url,headRefName,isCrossRepository,autoMergeRequest'
  ])

  const pullRequests = JSON.parse(output.stdout) as {
    number: number
    url: string
    headRefName: string
    isCrossRepository: boolean
    autoMergeRequest: object | null
  }[]

  // The temporary branch name ends in the timestamp of its creation
  const prefix = `merge-${branchName}-into-${baseName}-`
  const headRegex = new RegExp(`^${escapeRegex(prefix)}[0-9]+$`)
  const createdAt = (headRefName: string): number =>
    Number(headRefName.slice(prefix.length))

  const [newest] = pullRequests
    .filter(pr => !pr.isCrossRepository && headRegex.test(pr.headRefName))
    .sort((a, b) => createdAt(b.headRefName) - createdAt(a.headRefName))

  return (
    newest && {
      id: newest.number,
      url: newest.url,
      branchName: newest.headRefName,
      autoMergeEnabled: newest.autoMergeRequest !== null
    }
  )
}

/**
 * Brings the checked-out commit into an existing remote branch. The branch is
 * fast-forwarded if possible, and receives a merge commit otherwise.
 *
 * @returns false if the merge has conflicts
 */
export async function updateBranch(
  branchName: string,
  mergeMessage: string
): Promise<boolean> {
  // Without --force, Git rejects the push if the branch has other commits
  const push: ExecOutput = await exec.getExecOutput(
    'git',
    ['push', 'origin', `HEAD:refs/heads/${branchName}`],
    { ignoreReturnCode: true }
  )
  if (push.exitCode === 0) {
    return true
  }

  const head: ExecOutput = await exec.getExecOutput('git', [
    'rev-parse',
    'HEAD'
  ])
  const merge: ExecOutput = await exec.getExecOutput(
    'gh',
    [
      'api',
      'repos/{owner}/{repo}/merges',
      '-f',
      `base=${branchName}`,
      '-f',
      `head=${head.stdout.trim()}`,
      '-f',
      `commit_message=${mergeMessage}`
    ],
    { ignoreReturnCode: true }
  )
  if (merge.exitCode === 0) {
    return true
  }
  if (merge.stderr.includes('Merge conflict')) {
    return false
  }

  throw new Error(
    `Could not merge into branch "${branchName}": ${merge.stderr.trim()}`
  )
}

export async function isPullRequestOpen(
  pullRequestId: number
): Promise<boolean> {
  const output: ExecOutput = await exec.getExecOutput('gh', [
    'pr',
    'view',
    pullRequestId.toString(),
    '--json',
    'state',
    '--jq',
    '.state'
  ])

  return output.stdout.trim() === 'OPEN'
}

export async function updatePullRequest(
  pullRequestId: number,
  branchName: string,
  baseName: string,
  reviewer?: string
): Promise<void> {
  const args = ['pr', 'edit', pullRequestId.toString(), '--body-file', '-']
  if (reviewer) {
    args.push('--add-reviewer', reviewer)
  }

  await exec.getExecOutput('gh', args, {
    input: Buffer.from(await buildPullRequestBody(branchName, baseName))
  })
}

export async function closePullRequest(
  pullRequestId: number,
  comment: string
): Promise<void> {
  await exec.getExecOutput('gh', [
    'pr',
    'close',
    pullRequestId.toString(),
    '--comment',
    comment
  ])
}

async function buildPullRequestBody(
  branchName: string,
  baseName: string
): Promise<string> {
  const formattedCommitList: string = formatCommits(
    await getCommitList(branchName, baseName)
  )

  return `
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
</details>`
}

export async function createPullRequest(
  branchName: string,
  baseName: string,
  labels: string[] = [],
  reviewer?: string
): Promise<PullRequestResult> {
  const title = `Merge ${branchName} into ${baseName}`
  const bodyText = await buildPullRequestBody(branchName, baseName)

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
