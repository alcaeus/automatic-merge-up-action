import * as core from '@actions/core'
import * as git from '../src/git'
import * as main from '../src/main'

const existing = {
  id: 1,
  url: 'https://github.com/o/r/pull/1',
  branchName: 'merge-1.0-into-1.1-100',
  autoMergeEnabled: false
}
const created = { id: 2, url: 'https://github.com/o/r/pull/2' }

describe('createMergeUpPullRequest', () => {
  let autoMerge = false

  beforeEach(() => {
    jest.restoreAllMocks()
    autoMerge = false

    jest.spyOn(core, 'getInput').mockImplementation(name => {
      switch (name) {
        case 'ref':
          return '1.0'
        case 'branchNamePattern':
          return '<major>.<minor>'
        default:
          return ''
      }
    })
    jest
      .spyOn(core, 'getBooleanInput')
      .mockImplementation(name => name === 'enableAutoMerge' && autoMerge)
    jest.spyOn(core, 'group').mockImplementation(async (_, fn) => fn())
    jest.spyOn(core, 'info').mockImplementation()
    jest.spyOn(core, 'debug').mockImplementation()
    jest.spyOn(core, 'setOutput').mockImplementation()
    jest.spyOn(core, 'setFailed').mockImplementation()
    jest.spyOn(core.summary, 'write').mockImplementation()

    jest.spyOn(git, 'branchExists').mockResolvedValue(true)
    jest.spyOn(git, 'hasNewCommits').mockResolvedValue(true)
    jest.spyOn(git, 'findMergeUpPullRequest').mockResolvedValue(existing)
    jest.spyOn(git, 'updateBranch').mockResolvedValue(true)
    jest.spyOn(git, 'isPullRequestOpen').mockResolvedValue(true)
    jest.spyOn(git, 'updatePullRequest').mockResolvedValue()
    jest.spyOn(git, 'closePullRequest').mockResolvedValue()
    jest.spyOn(git, 'createBranch').mockResolvedValue()
    jest.spyOn(git, 'pushBranch').mockResolvedValue()
    jest.spyOn(git, 'createPullRequest').mockResolvedValue(created)
    jest.spyOn(git, 'enableAutoMerge').mockResolvedValue()
  })

  it('creates a pull request if none is open', async () => {
    jest.mocked(git.findMergeUpPullRequest).mockResolvedValue(undefined)

    await main.createMergeUpPullRequest()

    expect(git.updateBranch).not.toHaveBeenCalled()
    expect(git.createPullRequest).toHaveBeenCalled()
    expect(git.closePullRequest).not.toHaveBeenCalled()
    expect(core.setOutput).toHaveBeenCalledWith('pullRequestUrl', created.url)
    expect(core.setFailed).not.toHaveBeenCalled()
  })

  it('updates the open pull request', async () => {
    autoMerge = true

    await main.createMergeUpPullRequest()

    expect(git.updateBranch).toHaveBeenCalledWith(
      existing.branchName,
      'Merge 1.0 into 1.1'
    )
    expect(git.updatePullRequest).toHaveBeenCalledWith(
      1,
      '1.0',
      '1.1',
      undefined
    )
    expect(git.enableAutoMerge).toHaveBeenCalledWith(1, '1.0', '1.1')
    expect(git.createBranch).not.toHaveBeenCalled()
    expect(git.createPullRequest).not.toHaveBeenCalled()
    expect(core.setOutput).toHaveBeenCalledWith('pullRequestUrl', existing.url)
    expect(core.setOutput).toHaveBeenCalledWith(
      'branchName',
      existing.branchName
    )
    expect(core.setFailed).not.toHaveBeenCalled()
  })

  it('does not enable auto-merge a second time', async () => {
    autoMerge = true
    jest
      .mocked(git.findMergeUpPullRequest)
      .mockResolvedValue({ ...existing, autoMergeEnabled: true })

    await main.createMergeUpPullRequest()

    expect(git.enableAutoMerge).not.toHaveBeenCalled()
  })

  it('replaces the pull request on merge conflicts', async () => {
    jest.mocked(git.updateBranch).mockResolvedValue(false)

    await main.createMergeUpPullRequest()

    expect(git.createPullRequest).toHaveBeenCalled()
    expect(git.closePullRequest).toHaveBeenCalledWith(
      1,
      expect.stringContaining(created.url)
    )
    expect(git.updatePullRequest).not.toHaveBeenCalled()
  })

  it('creates a pull request if the old one was closed meanwhile', async () => {
    jest.mocked(git.isPullRequestOpen).mockResolvedValue(false)

    await main.createMergeUpPullRequest()

    expect(git.createPullRequest).toHaveBeenCalled()
    expect(git.updatePullRequest).not.toHaveBeenCalled()
    expect(git.closePullRequest).not.toHaveBeenCalled()
  })
})
