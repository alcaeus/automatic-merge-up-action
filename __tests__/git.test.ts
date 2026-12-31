import * as exec from '@actions/exec'
import * as git from '../src/git'

jest.mock('@actions/exec', () => ({
  exec: jest.fn(),
  getExecOutput: jest.fn()
}))

const getExecOutputMock = jest.mocked(exec.getExecOutput)

const result = (stdout = '', exitCode = 0): exec.ExecOutput => ({
  stdout,
  stderr: '',
  exitCode
})

describe('git', () => {
  describe('hasConflicts', () => {
    it.each([
      { exitCode: 0, stdout: 'tree\n', expected: false },
      { exitCode: 1, stdout: 'tree\n', expected: true },
      { exitCode: 1, stdout: '', expected: undefined },
      { exitCode: 128, stdout: '', expected: undefined }
    ])(
      'returns $expected for exit code $exitCode and output "$stdout"',
      async ({ exitCode, stdout, expected }) => {
        getExecOutputMock.mockResolvedValue(result(stdout, exitCode))

        await expect(git.hasConflicts('v1.4')).resolves.toBe(expected)
      }
    )
  })

  describe('createPullRequest', () => {
    it('describes how an AI agent resolves conflicts', async () => {
      getExecOutputMock.mockImplementation(async command =>
        command === 'gh'
          ? result('https://github.com/owner/repo/pull/42\n')
          : result()
      )

      await git.createPullRequest('v1.3', 'v1.4')

      const options = getExecOutputMock.mock.calls.find(
        ([command]) => command === 'gh'
      )?.[2]
      const body = options?.input?.toString()

      expect(body).toContain('Instructions for AI agents')
      expect(body).toContain('`git merge --no-ff origin/v1.4`')
      expect(body).toContain('"ours" is v1.3 and "theirs" is v1.4')
    })
  })
})
