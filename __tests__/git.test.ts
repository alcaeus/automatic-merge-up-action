import * as exec from '@actions/exec'
import * as git from '../src/git'

jest.mock('@actions/exec', () => ({
  exec: jest.fn(),
  getExecOutput: jest.fn()
}))

const getExecOutput = jest.mocked(exec.getExecOutput)

function output(stdout: string, exitCode = 0, stderr = ''): exec.ExecOutput {
  return { stdout, stderr, exitCode }
}

function pullRequest(
  number: number,
  headRefName: string,
  overrides: object = {}
): object {
  return {
    number,
    url: `https://github.com/o/r/pull/${number}`,
    headRefName,
    isCrossRepository: false,
    autoMergeRequest: null,
    ...overrides
  }
}

describe('git', () => {
  beforeEach(() => {
    jest.resetAllMocks()
  })

  describe('findMergeUpPullRequest', () => {
    it('picks the newest pull request for the same branches', async () => {
      getExecOutput.mockResolvedValue(
        output(
          JSON.stringify([
            pullRequest(1, 'merge-1.0-into-1.1-100'),
            pullRequest(2, 'merge-1.0-into-1.1-300', {
              autoMergeRequest: {}
            }),
            pullRequest(3, 'merge-1.0-into-1.1-200')
          ])
        )
      )

      await expect(git.findMergeUpPullRequest('1.0', '1.1')).resolves.toEqual({
        id: 2,
        url: 'https://github.com/o/r/pull/2',
        branchName: 'merge-1.0-into-1.1-300',
        autoMergeEnabled: true
      })
      expect(getExecOutput).toHaveBeenCalledWith(
        'gh',
        expect.arrayContaining(['--state', 'open', '--base', '1.1'])
      )
    })

    it('ignores forks and other head branches', async () => {
      getExecOutput.mockResolvedValue(
        output(
          JSON.stringify([
            pullRequest(1, 'merge-1.0-into-1.1-100', {
              isCrossRepository: true
            }),
            pullRequest(2, 'merge-1x0-into-1.1-100'),
            pullRequest(3, 'merge-1.0-into-1.1-fix'),
            pullRequest(4, 'feature')
          ])
        )
      )

      await expect(
        git.findMergeUpPullRequest('1.0', '1.1')
      ).resolves.toBeUndefined()
    })
  })

  describe('updateBranch', () => {
    it('fast-forwards the branch without forcing', async () => {
      getExecOutput.mockResolvedValue(output(''))

      await expect(git.updateBranch('temp', 'msg')).resolves.toBe(true)
      expect(getExecOutput).toHaveBeenCalledTimes(1)
      expect(getExecOutput).toHaveBeenCalledWith(
        'git',
        ['push', 'origin', 'HEAD:refs/heads/temp'],
        { ignoreReturnCode: true }
      )
    })

    it('merges through the API if the branch has diverged', async () => {
      getExecOutput
        .mockResolvedValueOnce(output('', 1, 'rejected'))
        .mockResolvedValueOnce(output('abc123\n'))
        .mockResolvedValueOnce(output('{}'))

      await expect(git.updateBranch('temp', 'msg')).resolves.toBe(true)
      expect(getExecOutput).toHaveBeenLastCalledWith(
        'gh',
        [
          'api',
          'repos/{owner}/{repo}/merges',
          '-f',
          'base=temp',
          '-f',
          'head=abc123',
          '-f',
          'commit_message=msg'
        ],
        { ignoreReturnCode: true }
      )
    })

    it('reports merge conflicts', async () => {
      getExecOutput
        .mockResolvedValueOnce(output('', 1, 'rejected'))
        .mockResolvedValueOnce(output('abc123\n'))
        .mockResolvedValueOnce(output('', 1, 'gh: Merge conflict (HTTP 409)'))

      await expect(git.updateBranch('temp', 'msg')).resolves.toBe(false)
    })

    it('throws on other merge errors', async () => {
      getExecOutput
        .mockResolvedValueOnce(output('', 1, 'rejected'))
        .mockResolvedValueOnce(output('abc123\n'))
        .mockResolvedValueOnce(output('', 1, 'gh: Forbidden (HTTP 403)'))

      await expect(git.updateBranch('temp', 'msg')).rejects.toThrow('HTTP 403')
    })
  })
})
