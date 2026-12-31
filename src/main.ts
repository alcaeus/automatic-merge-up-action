import * as core from '@actions/core'
import * as git from './git'
import { Inputs } from './inputs'
import { Branch } from './branch'

/**
 * The main function for the action.
 * @returns {Promise<void>} Resolves when the action is complete.
 */
export async function createMergeUpPullRequest(): Promise<void> {
  try {
    const inputs = Inputs.fromActionsInput()
    let nextBranchName: string

    // Determine the next branch to merge up to
    try {
      nextBranchName = await getNextBranchName(inputs)
    } catch (error) {
      const message = (error as Error).message
      core.info(message)
      core.summary.addRaw(`:no-entry: ${message}`, true)

      return
    }

    if (
      !(await core.group(
        'Check whether branch requires merge up',
        async () =>
          await git.hasNewCommits(inputs.currentBranch, nextBranchName)
      ))
    ) {
      const message = `No new commits in "${inputs.currentBranch}" to merge up`
      core.info(message)
      core.summary.addRaw(`:no-entry: ${message}`, true)
      return
    }

    const { currentBranch } = inputs
    const existing = await core.group(
      'Find open pull request',
      async () =>
        await git.findMergeUpPullRequest(currentBranch, nextBranchName)
    )

    // Determine the reviewer (the approver of the merged pull request) if requested
    let reviewer: string | undefined
    if (inputs.assignApprover) {
      reviewer = await core.group('Determine approver', async () => {
        try {
          return await git.getMergedPullRequestApprover(
            process.env.GITHUB_SHA ?? ''
          )
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          core.info(`Could not determine the approver: ${message}`)
          return undefined
        }
      })
      if (!reviewer) {
        core.info(
          'No approver found for the merged pull request; creating the pull request without requesting a review'
        )
      }
    }

    let pullRequest: git.PullRequestResult
    let branchName: string
    let replaced: git.OpenPullRequest | undefined
    let updated = false

    if (existing) {
      const merged = await core.group(
        `Update branch of pull request #${existing.id}`,
        async () =>
          await git.updateBranch(
            existing.branchName,
            `Merge ${currentBranch} into ${nextBranchName}`
          )
      )
      // The pull request may have been merged or closed in the meantime
      const isOpen = await git.isPullRequestOpen(existing.id)
      updated = merged && isOpen
      if (!merged && isOpen) {
        replaced = existing
      }
    }

    if (existing && updated) {
      await core.group(
        'Update pull request',
        async () =>
          await git.updatePullRequest(
            existing.id,
            currentBranch,
            nextBranchName,
            reviewer
          )
      )
      pullRequest = existing
      branchName = existing.branchName
    } else {
      const result = await openPullRequest(inputs, nextBranchName, reviewer)
      if (!result) {
        return
      }
      ;({ pullRequest, branchName } = result)
    }

    // After creating a branch it is checked out. An updated branch may have a
    // merge commit that only exists on the remote
    const hasConflicts = await core.group('Check for conflicts', async () =>
      git.hasConflicts(nextBranchName, updated ? branchName : undefined)
    )
    if (hasConflicts === undefined) {
      core.warning(
        `Could not determine whether "${currentBranch}" conflicts with "${nextBranchName}"`
      )
    }

    // Close the old pull request only once its replacement exists
    if (replaced) {
      const { id } = replaced
      await core.group(
        `Close pull request #${id}`,
        async () =>
          await git.closePullRequest(
            id,
            `Merging \`${currentBranch}\` into this branch results in conflicts. Replaced by ${pullRequest.url}. The branch is kept, so any work on it can be recovered.`
          )
      )
    }

    // An updated pull request may have had auto-merge disabled on purpose, for
    // example to review a conflict resolution
    if (inputs.enableAutoMerge && !updated) {
      await core.group('Enable auto-merge', async () =>
        git.enableAutoMerge(pullRequest.id, currentBranch, nextBranchName)
      )
    }

    core.setOutput('pullRequestUrl', pullRequest.url)
    core.setOutput('branchName', branchName)
    core.setOutput('targetBranch', nextBranchName)
    if (hasConflicts !== undefined) {
      core.setOutput('hasConflicts', hasConflicts)
    }

    // Set summary
    core.summary
      .addRaw(
        `:rocket: ${updated ? 'Updated' : 'Created new'} merge-up pull request: `
      )
      .addLink(`#${pullRequest.id}`, pullRequest.url)
      .addEOL()
    if (hasConflicts) {
      core.summary.addRaw(
        ':warning: The pull request has merge conflicts.',
        true
      )
    }
  } catch (error) {
    // Fail the workflow run if an error occurs
    if (error instanceof Error) {
      await core.summary.clear()
      core.setFailed(error.message)
    }
  }

  try {
    await core.summary.write()
  } catch (_) {
    // Ignore errors when writing summary
  }
}

async function openPullRequest(
  inputs: Inputs,
  nextBranchName: string,
  reviewer?: string
): Promise<
  { pullRequest: git.PullRequestResult; branchName: string } | undefined
> {
  // Generate a new branch-name upmerge-branch: "merge-<current-branch>-into-<next-branch>-<unique-token>:
  const newBranchName = `merge-${inputs.currentBranch}-into-${nextBranchName}-${Date.now()}`
  try {
    await core.group(
      'Create new branch',
      async () => await git.createBranch(newBranchName)
    )
  } catch (error) {
    let message = `Could not create new branch "${newBranchName}"`
    if (error instanceof Error) {
      message += `: ${error.message}`
    }

    core.setFailed(message)
    core.summary.addRaw(`:x: ${message}`, true)
    return
  }

  try {
    await core.group('Push branch', async () => git.pushBranch(newBranchName))
  } catch (error) {
    let message = `Could not push new branch "${newBranchName}"`
    if (error instanceof Error) {
      message += `: ${error.message}`
    }

    core.setFailed(message)
    core.summary.addRaw(`:x: ${message}`, true)
    return
  }

  const pullRequest = await core.group('Create pull request', async () =>
    git.createPullRequest(
      inputs.currentBranch,
      nextBranchName,
      inputs.labels,
      reviewer
    )
  )
  if (!pullRequest) {
    const message = 'Could not create new pull request'
    core.setFailed(message)
    core.summary.addRaw(`:x: ${message}`, true)
    return
  }

  return { pullRequest, branchName: newBranchName }
}

export async function getNextBranch(): Promise<void> {
  const inputs = Inputs.fromActionsInput(false)
  let nextBranchName: string

  // Determine the next branch to merge up to
  try {
    nextBranchName = await getNextBranchName(inputs)
  } catch (_) {
    core.setOutput('hasNextBranch', false)
    core.setOutput('branchName', null)

    return
  }

  core.setOutput('hasNextBranch', true)
  core.setOutput('branchName', nextBranchName)
}

async function getNextBranchName(inputs: Inputs): Promise<string> {
  const branch = new Branch(
    inputs.currentBranch,
    inputs.stableBranchNamePattern,
    inputs.devBranchNamePattern,
    inputs.ignoredBranches
  )

  core.debug(
    `Matched the following versions in branch name "${branch.name}" with patterns "${branch.stableBranchNamePattern}", "${branch.devBranchNamePattern}":`
  )
  core.debug(`Major version: ${branch.majorVersion}`)
  core.debug(`Minor version: ${branch.minorVersion}`)
  core.debug(`Stable: ${branch.isStable}`)

  return branch.getNextBranchName(inputs.fallbackBranch)
}
