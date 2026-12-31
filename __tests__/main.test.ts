import * as core from '@actions/core'
import * as git from '../src/git'
import * as main from '../src/main'

describe('main', () => {
  describe('createMergeUpPullRequest', () => {
    it.each([
      { hasConflicts: true, expected: [['hasConflicts', true]] },
      { hasConflicts: false, expected: [['hasConflicts', false]] },
      { hasConflicts: undefined, expected: [] }
    ])(
      'sets the outputs when hasConflicts is $hasConflicts',
      async ({ hasConflicts, expected }) => {
        jest.spyOn(core, 'getInput').mockImplementation(name => {
          switch (name) {
            case 'ref':
              return 'v1.3'
            case 'branchNamePattern':
              return 'v<major>.<minor>'
            default:
              return ''
          }
        })
        jest.spyOn(core, 'getBooleanInput').mockReturnValue(false)
        jest.spyOn(core, 'debug').mockImplementation()
        jest.spyOn(core, 'warning').mockImplementation()
        jest.spyOn(core, 'group').mockImplementation(async (_name, fn) => fn())
        jest.spyOn(core.summary, 'write').mockResolvedValue(core.summary)
        jest.spyOn(git, 'branchExists').mockResolvedValue(true)
        jest.spyOn(git, 'hasNewCommits').mockResolvedValue(true)
        jest.spyOn(git, 'findMergeUpPullRequest').mockResolvedValue(undefined)
        jest.spyOn(git, 'createBranch').mockResolvedValue()
        jest.spyOn(git, 'pushBranch').mockResolvedValue()
        jest.spyOn(git, 'hasConflicts').mockResolvedValue(hasConflicts)
        jest.spyOn(git, 'createPullRequest').mockResolvedValue({
          id: 42,
          url: 'https://github.com/owner/repo/pull/42'
        })
        const setOutputMock = jest.spyOn(core, 'setOutput').mockImplementation()

        await main.createMergeUpPullRequest()

        expect(setOutputMock.mock.calls).toEqual([
          ['pullRequestUrl', 'https://github.com/owner/repo/pull/42'],
          ['branchName', expect.stringMatching(/^merge-v1\.3-into-v1\.4-\d+$/)],
          ['targetBranch', 'v1.4'],
          ...expected
        ])
      }
    )
  })

  describe('getNextBranch', () => {
    const dataSet = [
      {
        currentBranch: 'main',
        branchNamePattern: 'v<major>.<minor>',
        fallbackBranch: '',
        existingBranches: ['main'],
        hasNextBranchOutput: false,
        branchNameOutput: null
      },
      {
        currentBranch: 'v1.19',
        branchNamePattern: 'v<major>.<minor>',
        fallbackBranch: '',
        existingBranches: ['main', 'v1.19'],
        hasNextBranchOutput: false,
        branchNameOutput: null
      },
      {
        currentBranch: 'v1.19',
        branchNamePattern: 'v<major>.<minor>',
        fallbackBranch: 'main',
        existingBranches: ['main', 'v1.19'],
        hasNextBranchOutput: true,
        branchNameOutput: 'main'
      },
      {
        currentBranch: 'v1.19',
        branchNamePattern: 'v<major>.<minor>',
        fallbackBranch: 'main',
        existingBranches: ['main', 'v1.19', 'v1.20'],
        hasNextBranchOutput: true,
        branchNameOutput: 'v1.20'
      },
      {
        currentBranch: 'v1.19',
        branchNamePattern: 'v<major>.<minor>',
        fallbackBranch: 'main',
        existingBranches: ['main', 'v1.19', 'v2.0'],
        hasNextBranchOutput: true,
        branchNameOutput: 'v2.0'
      }
    ]

    beforeEach(() => {
      jest.clearAllMocks()

      jest.spyOn(core, 'debug').mockImplementation()
    })

    it.each(dataSet)(
      'sets the correct outputs',
      async ({
        currentBranch,
        branchNamePattern,
        fallbackBranch,
        existingBranches,
        hasNextBranchOutput,
        branchNameOutput
      }) => {
        jest.spyOn(core, 'getInput').mockImplementation(name => {
          switch (name) {
            case 'ref':
              return currentBranch
            case 'branchNamePattern':
              return branchNamePattern
            case 'fallbackBranch':
              return fallbackBranch
            default:
              return ''
          }
        })

        const getBooleanInputMock = jest
          .spyOn(core, 'getBooleanInput')
          .mockImplementation()

        jest
          .spyOn(git, 'branchExists')
          .mockImplementation(async branchName =>
            existingBranches.includes(branchName)
          )

        const setOutputMock = jest.spyOn(core, 'setOutput').mockImplementation()

        await main.getNextBranch()

        expect(getBooleanInputMock).toHaveBeenCalledTimes(0)

        expect(setOutputMock).toHaveBeenNthCalledWith(
          1,
          'hasNextBranch',
          hasNextBranchOutput
        )

        expect(setOutputMock).toHaveBeenNthCalledWith(
          2,
          'branchName',
          branchNameOutput
        )
      }
    )
  })
})
