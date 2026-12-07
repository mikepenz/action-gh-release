import {globSync} from 'glob'
import {statSync, readFileSync, realpathSync} from 'fs'
import {homedir} from 'os'
import * as pathLib from 'path'

export const DEFAULT_UPLOAD_CONCURRENCY = 4

export interface Config {
  github_token: string
  github_ref: string
  github_repository: string
  github_workspace?: string
  // user provided
  input_name?: string
  input_tag_name?: string
  input_repository?: string
  input_body?: string
  input_body_path?: string
  input_files?: string[]
  input_working_directory?: string
  input_overwrite_files?: boolean
  input_draft?: boolean
  input_preserve_order?: boolean
  input_prerelease?: boolean
  input_fail_on_unmatched_files?: boolean
  input_fail_on_asset_upload_issue?: boolean
  input_restrict_to_workspace?: boolean
  input_target_commitish?: string
  input_discussion_category_name?: string
  input_generate_release_notes?: boolean
  input_previous_tag?: string
  input_append_body?: boolean
  input_make_latest: 'true' | 'false' | 'legacy' | undefined
  input_concurrency: number
  input_on_tag_conflict: 'fail' | 'update'
  input_draft_during_upload: boolean
}

export const errorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message
  }
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  if (error === null || error === undefined) {
    return 'Unknown error'
  }
  return String(error)
}

export const uploadUrl = (url: string): string => {
  const templateMarkerPos = url.indexOf('{')
  if (templateMarkerPos > -1) {
    return url.substring(0, templateMarkerPos)
  }
  return url
}

export const releaseBody = (config: Config): string | undefined => {
  if (config.input_body_path) {
    try {
      return readFileSync(config.input_body_path, 'utf8')
    } catch (err: any) {
      if (config.input_fail_on_unmatched_files) {
        throw new Error(`Failed to read body_path "${config.input_body_path}" (${err?.code ?? 'ERR'}).`)
      }
      console.warn(
        `⚠️ Failed to read body_path "${config.input_body_path}" (${err?.code ?? 'ERR'}). Falling back to 'body' input.`
      )
    }
  }
  return config.input_body
}

type Env = {[key: string]: string | undefined}

const smartSplit = (input: string): string[] => {
  const result: string[] = []
  let current = ''
  let braceDepth = 0

  for (const ch of input) {
    if (ch === '{') {
      braceDepth++
    }
    if (ch === '}') {
      braceDepth--
    }
    if (ch === ',' && braceDepth === 0) {
      if (current.trim()) {
        result.push(current.trim())
      }
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim()) {
    result.push(current.trim())
  }
  return result
}

export const parseInputFiles = (files: string): string[] => {
  return files
    .split(/\r?\n/)
    .flatMap(line => smartSplit(line))
    .filter(pat => pat.trim() !== '')
}

const parseMakeLatest = (value: string | undefined): 'true' | 'false' | 'legacy' | undefined => {
  if (value === 'true' || value === 'false' || value === 'legacy') {
    return value
  }
  return undefined
}

const parseOnTagConflict = (value: string | undefined): 'fail' | 'update' => {
  return value?.trim() === 'fail' ? 'fail' : 'update'
}

const parseToken = (env: Env): string => {
  const inputToken = env.INPUT_TOKEN?.trim()
  if (inputToken) {
    return inputToken
  }
  return env.GITHUB_TOKEN?.trim() || ''
}

const parseConcurrency = (raw: string | undefined): number => {
  if (!raw) {
    return DEFAULT_UPLOAD_CONCURRENCY
  }
  const trimmed = raw.trim()
  if (trimmed === '') {
    return DEFAULT_UPLOAD_CONCURRENCY
  }
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed < 1) {
    console.warn(`⚠️ Invalid concurrency "${raw}", falling back to default (${DEFAULT_UPLOAD_CONCURRENCY}).`)
    return DEFAULT_UPLOAD_CONCURRENCY
  }
  return Math.floor(parsed)
}

export const parseConfig = (env: Env): Config => {
  return {
    github_token: parseToken(env),
    github_ref: env.GITHUB_REF || '',
    github_repository: env.INPUT_REPOSITORY || env.GITHUB_REPOSITORY || '',
    github_workspace: env.GITHUB_WORKSPACE || undefined,
    input_name: env.INPUT_NAME,
    input_tag_name: normalizeTagName(env.INPUT_TAG_NAME?.trim()),
    input_body: env.INPUT_BODY,
    input_body_path: env.INPUT_BODY_PATH,
    input_files: parseInputFiles(env.INPUT_FILES || ''),
    input_working_directory: env.INPUT_WORKING_DIRECTORY || undefined,
    input_overwrite_files: env.INPUT_OVERWRITE_FILES ? env.INPUT_OVERWRITE_FILES === 'true' : undefined,
    input_draft: env.INPUT_DRAFT ? env.INPUT_DRAFT === 'true' : undefined,
    input_preserve_order: env.INPUT_PRESERVE_ORDER ? env.INPUT_PRESERVE_ORDER === 'true' : undefined,
    input_prerelease: env.INPUT_PRERELEASE ? env.INPUT_PRERELEASE === 'true' : undefined,
    input_fail_on_unmatched_files: env.INPUT_FAIL_ON_UNMATCHED_FILES === 'true',
    input_fail_on_asset_upload_issue: env.INPUT_FAIL_ON_ASSET_UPLOAD_ISSUE === 'true',
    input_restrict_to_workspace: env.INPUT_RESTRICT_TO_WORKSPACE === 'true',
    input_target_commitish: env.INPUT_TARGET_COMMITISH || undefined,
    input_discussion_category_name: env.INPUT_DISCUSSION_CATEGORY_NAME || undefined,
    input_generate_release_notes: env.INPUT_GENERATE_RELEASE_NOTES === 'true',
    input_previous_tag: env.INPUT_PREVIOUS_TAG?.trim() || undefined,
    input_append_body: env.INPUT_APPEND_BODY === 'true',
    input_make_latest: parseMakeLatest(env.INPUT_MAKE_LATEST),
    input_concurrency: parseConcurrency(env.INPUT_CONCURRENCY),
    input_on_tag_conflict: parseOnTagConflict(env.INPUT_ON_TAG_CONFLICT),
    input_draft_during_upload: env.INPUT_DRAFT_DURING_UPLOAD?.trim() !== 'false'
  }
}

export const normalizeGlobPattern = (pattern: string, platform: NodeJS.Platform = process.platform): string => {
  if (platform === 'win32') {
    return pattern.replace(/\\/g, '/')
  }
  return pattern
}

export const expandHomePattern = (pattern: string, homeDirectory: string = homedir()): string => {
  if (pattern === '~') {
    return homeDirectory
  }
  if (pattern.startsWith('~/') || pattern.startsWith('~\\')) {
    return pathLib.join(homeDirectory, pattern.slice(2))
  }
  return pattern
}

export const normalizeFilePattern = (
  pattern: string,
  platform: NodeJS.Platform = process.platform,
  homeDirectory: string = homedir()
): string => {
  return normalizeGlobPattern(expandHomePattern(pattern, homeDirectory), platform)
}

export interface PathsOptions {
  /** When true, files whose realpath is outside `workspace` are rejected with an error. */
  restrictToWorkspace?: boolean
  /** Workspace root, normally GITHUB_WORKSPACE. */
  workspace?: string
}

export const isWithinDirectory = (file: string, directory: string): boolean => {
  const rel = pathLib.relative(directory, file)
  return rel === '' || (!rel.startsWith('..') && !pathLib.isAbsolute(rel))
}

export const assertWithinWorkspace = (file: string, workspace: string | undefined): void => {
  if (!workspace) {
    throw new Error('restrict_to_workspace is enabled but GITHUB_WORKSPACE is not set')
  }
  const realFile = realpathSync(file)
  const realWorkspace = realpathSync(workspace)
  if (!isWithinDirectory(realFile, realWorkspace)) {
    throw new Error(`File '${file}' resolves to '${realFile}', which is outside the workspace '${realWorkspace}'`)
  }
}

/** Returns a warning message when the file is likely to contain repository internals or secrets. */
export const sensitiveFileWarning = (file: string): string | undefined => {
  const segments = file.split(/[\\/]+/)
  if (segments.slice(0, -1).includes('.git')) {
    return `Uploading '${file}', which is inside a .git directory. This may expose repository internals or credentials.`
  }
  if (segments[segments.length - 1] === '.env') {
    return `Uploading '${file}', a .env file. This may expose secrets.`
  }
  return undefined
}

export const paths = (patterns: string[], cwd?: string, options: PathsOptions = {}): string[] => {
  return patterns.reduce((acc: string[], pattern: string): string[] => {
    const matches = globSync(normalizeFilePattern(pattern), {cwd, dot: true, absolute: false})
    const resolved = matches
      .map(p => (cwd && !pathLib.isAbsolute(p) ? pathLib.join(cwd, p) : p))
      .filter(p => {
        try {
          return statSync(p).isFile()
        } catch {
          return false
        }
      })
    if (options.restrictToWorkspace) {
      resolved.forEach(p => assertWithinWorkspace(p, options.workspace))
    }
    return acc.concat(resolved)
  }, [])
}

export const unmatchedPatterns = (patterns: string[], cwd?: string): string[] => {
  return patterns.reduce((acc: string[], pattern: string): string[] => {
    const matches = globSync(normalizeFilePattern(pattern), {cwd, dot: true, absolute: false})
    const files = matches.filter(p => {
      try {
        const full = cwd && !pathLib.isAbsolute(p) ? pathLib.join(cwd, p) : p
        return statSync(full).isFile()
      } catch {
        return false
      }
    })
    return acc.concat(files.length === 0 ? [pattern] : [])
  }, [])
}

export const isTag = (ref: string): boolean => {
  return ref.startsWith('refs/tags/')
}

export const normalizeTagName = (tag: string | undefined): string | undefined => {
  if (!tag) {
    return tag
  }
  return isTag(tag) ? tag.replace('refs/tags/', '') : tag
}

export const alignAssetName = (assetName: string): string => {
  return assetName.replace(/ /g, '.')
}
