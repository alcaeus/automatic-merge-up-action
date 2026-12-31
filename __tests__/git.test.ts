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
            pullRequest(2, 'merge-1.0-into-1.1-300'),
            pullRequest(3, 'merge-1.0-into-1.1-200')
          ])
        )
      )

      await expect(git.findMergeUpPullRequest('1.0', '1.1')).resolves.toEqual({
        id: 2,
        url: 'https://github.com/o/r/pull/2',
        branchName: 'merge-1.0-into-1.1-300'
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

  describe('hasConflicts', () => {
    it.each([
      { exitCode: 0, stdout: 'tree\n', expected: false },
      { exitCode: 1, stdout: 'tree\n', expected: true },
      { exitCode: 1, stdout: '', expected: undefined },
      { exitCode: 128, stdout: '', expected: undefined }
    ])(
      'returns $expected for exit code $exitCode and output "$stdout"',
      async ({ exitCode, stdout, expected }) => {
        getExecOutput.mockResolvedValue(output(stdout, exitCode))

        await expect(git.hasConflicts('v1.4')).resolves.toBe(expected)
      }
    )
  })

  describe('hasConflicts on a remote branch', () => {
    it('checks the fetched branch', async () => {
      getExecOutput.mockResolvedValue(output(''))

      await expect(git.hasConflicts('v1.4', 'temp')).resolves.toBe(false)
      expect(getExecOutput).toHaveBeenLastCalledWith(
        'git',
        ['merge-tree', '--write-tree', 'origin/v1.4', 'FETCH_HEAD'],
        { ignoreReturnCode: true }
      )
    })

    it('returns undefined if the branch cannot be fetched', async () => {
      getExecOutput.mockResolvedValue(output('', 128))

      await expect(git.hasConflicts('v1.4', 'temp')).resolves.toBeUndefined()
      expect(getExecOutput).toHaveBeenCalledTimes(1)
    })
  })

  describe('createPullRequest', () => {
    it('describes how an AI agent resolves conflicts', async () => {
      getExecOutput.mockImplementation(async command =>
        command === 'gh'
          ? output('https://github.com/owner/repo/pull/42\n')
          : output('')
      )

      await git.createPullRequest('v1.3', 'v1.4')

      const options = getExecOutput.mock.calls.find(
        ([command]) => command === 'gh'
      )?.[2]
      const body = options?.input?.toString()

      expect(body).toContain('Instructions for AI agents')
      expect(body).toContain('`git merge --no-ff origin/v1.4`')
      expect(body).toContain('"ours" is v1.3 and "theirs" is v1.4')
    })
  })
})
