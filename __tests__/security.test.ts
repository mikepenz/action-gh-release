import {mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync} from 'fs'
import {tmpdir} from 'os'
import * as pathLib from 'path'
import {describe, expect, it} from 'vitest'
import {isWithinDirectory, parseConfig, paths, releaseBody, sensitiveFileWarning, type Config} from '../src/util'

const baseConfig = (over: Partial<Config> = {}): Config => ({
  github_token: '',
  github_ref: '',
  github_repository: '',
  input_make_latest: undefined,
  input_concurrency: 4,
  input_on_tag_conflict: 'update',
  input_draft_during_upload: true,
  ...over
})

describe('restrict_to_workspace', () => {
  const root = realpathSync(mkdtempSync(pathLib.join(tmpdir(), 'ghr-')))
  const workspace = pathLib.join(root, 'ws')
  const outside = pathLib.join(root, 'outside')
  mkdirSync(workspace)
  mkdirSync(outside)
  writeFileSync(pathLib.join(workspace, 'in.txt'), 'a')
  writeFileSync(pathLib.join(outside, 'secret.txt'), 'b')
  symlinkSync(pathLib.join(outside, 'secret.txt'), pathLib.join(workspace, 'link.txt'))

  it('parses the input and workspace', () => {
    const cfg = parseConfig({INPUT_RESTRICT_TO_WORKSPACE: 'true', GITHUB_WORKSPACE: '/w'})
    expect(cfg.input_restrict_to_workspace).toBe(true)
    expect(cfg.github_workspace).toBe('/w')
    expect(parseConfig({}).input_restrict_to_workspace).toBe(false)
  })

  it('allows files inside the workspace', () => {
    expect(paths(['in.txt'], workspace, {restrictToWorkspace: true, workspace})).toEqual([
      pathLib.join(workspace, 'in.txt')
    ])
  })

  it('rejects absolute paths outside the workspace', () => {
    const target = pathLib.join(outside, 'secret.txt')
    expect(() => paths([target], undefined, {restrictToWorkspace: true, workspace})).toThrow(/outside the workspace/)
  })

  it('rejects symlinks escaping the workspace', () => {
    expect(() => paths(['link.txt'], workspace, {restrictToWorkspace: true, workspace})).toThrow(
      /outside the workspace/
    )
  })

  it('does not restrict by default', () => {
    const target = pathLib.join(outside, 'secret.txt')
    expect(paths([target])).toEqual([target])
  })

  it('fails closed without a workspace', () => {
    expect(() => paths(['in.txt'], workspace, {restrictToWorkspace: true})).toThrow(/GITHUB_WORKSPACE/)
  })

  it('isWithinDirectory handles sibling prefixes', () => {
    expect(isWithinDirectory('/a/bc/x', '/a/b')).toBe(false)
    expect(isWithinDirectory('/a/b/x', '/a/b')).toBe(true)
  })
})

describe('sensitiveFileWarning', () => {
  it('flags .git contents and .env files', () => {
    expect(sensitiveFileWarning('repo/.git/config')).toMatch(/\.git/)
    expect(sensitiveFileWarning('.git/HEAD')).toMatch(/\.git/)
    expect(sensitiveFileWarning('a/.env')).toMatch(/\.env/)
  })
  it('ignores ordinary files', () => {
    expect(sensitiveFileWarning('a/b.txt')).toBeUndefined()
    expect(sensitiveFileWarning('a/.environment')).toBeUndefined()
    expect(sensitiveFileWarning('a/.github/x.txt')).toBeUndefined()
  })
})

describe('releaseBody body_path failure', () => {
  const missing = '__tests__/does-not-exist.txt'
  it('falls back to body by default', () => {
    expect(releaseBody(baseConfig({input_body: 'fb', input_body_path: missing}))).toBe('fb')
  })
  it('throws when fail_on_unmatched_files is set', () => {
    expect(() =>
      releaseBody(baseConfig({input_body: 'fb', input_body_path: missing, input_fail_on_unmatched_files: true}))
    ).toThrow(/Failed to read body_path/)
  })
})
