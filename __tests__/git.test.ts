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
