import { isBuiltin } from 'node:module'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import ts from 'typescript'
import { PLATFORM_MODULES, PRELOADED_CLIENT_EXTERNALS } from '../packages/client/web/src/platform.ts'

interface ClientDeclaration {
  readonly inject?: unknown
}

interface PackageManifest {
  readonly name?: string
  readonly dsh?: { readonly client?: ClientDeclaration }
  readonly hsc?: { readonly client?: ClientDeclaration }
}

interface BundleTarget {
  readonly id: string
  readonly packageDirectory: string
}

const ROOT = resolve(import.meta.dirname, '..')
const TARGETS: readonly BundleTarget[] = [
  { id: '@deepseek-ai/dsh-client-ui-study-stage', packageDirectory: 'packages/client/ui-study-stage' },
  { id: '@deepseek-ai/dsh-client-ui-exam-engine', packageDirectory: 'packages/client/ui-exam-engine' },
  { id: '@deepseek-ai/dsh-voice-tutor', packageDirectory: 'packages/study/voice-tutor' },
]
const IGNORED_DIRECTORIES = new Set(['.git', '.next', 'coverage', 'dist', 'lib', 'node_modules', 'out', 'target', 'tests', 'fixtures'])

/** Find workspace package metadata without walking dependencies or generated output. */
function workspaceManifests(root: string): ReadonlyMap<string, PackageManifest> {
  const manifests = new Map<string, PackageManifest>()
  const visit = (directory: string): void => {
    const manifestPath = join(directory, 'package.json')
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageManifest
      if (typeof manifest.name === 'string') manifests.set(manifest.name, manifest)
    }
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name) && !entry.name.startsWith('.')) {
        visit(join(directory, entry.name))
      }
    }
  }
  for (const workspace of ['packages', 'vendor', 'apps']) visit(join(root, workspace))
  return manifests
}

/** Collect the module-table ids reachable by a plugin's injected client graph. */
function graphModules(id: string, manifests: ReadonlyMap<string, PackageManifest>): ReadonlySet<string> {
  const modules = new Set<string>([...PLATFORM_MODULES, ...PRELOADED_CLIENT_EXTERNALS])
  const pending = [id]
  const visited = new Set<string>()
  while (pending.length > 0) {
    const current = pending.pop()!
    if (visited.has(current)) continue
    visited.add(current)
    const manifest = manifests.get(current)
    if (manifest === undefined) throw new Error(`${id} injects ${current}, but no workspace package manifest exists`)
    modules.add(current)
    const inject = (manifest.hsc?.client ?? manifest.dsh?.client)?.inject ?? []
    if (!Array.isArray(inject) || inject.some(value => typeof value !== 'string')) {
      throw new TypeError(`${current} client.inject (hsc.client or dsh.client) must be a string array`)
    }
    pending.push(...inject)
  }
  return modules
}

/** Scan the emitted factory with TypeScript's parser so strings/comments aren't mistaken for executable requires. */
function requiredModules(bundlePath: string): readonly { readonly specifier: string; readonly line: number }[] {
  const code = readFileSync(bundlePath, 'utf8')
  const source = ts.createSourceFile(bundlePath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const results: { specifier: string; line: number }[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^require(?:\$\d+)?$/u.test(node.expression.text)) {
      const argument = node.arguments[0]
      if (argument === undefined || !ts.isStringLiteralLike(argument)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
        throw new Error(`${bundlePath}:${line + 1}: non-literal ${node.expression.text}(...) cannot be resolved by the client module table`)
      }
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
      results.push({ specifier: argument.text, line: line + 1 })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return results
}

function tableHas(modules: ReadonlySet<string>, specifier: string): boolean {
  return modules.has(specifier) || (specifier.endsWith('/client') && modules.has(specifier.slice(0, -'/client'.length)))
}

/** Validate all three built plugin factories against their declared Client module graphs. */
export function inspectClientBundles(root = ROOT): readonly { readonly id: string; readonly requires: number }[] {
  const manifests = workspaceManifests(root)
  return TARGETS.map(target => {
    const bundlePath = join(root, target.packageDirectory, 'lib/client.js')
    if (!existsSync(bundlePath)) throw new Error(`${bundlePath} is missing; run the Client tsdown build first`)
    const modules = graphModules(target.id, manifests)
    const unknown: string[] = []
    const builtins: string[] = []
    const requests = requiredModules(bundlePath)
    for (const request of requests) {
      if (request.specifier.startsWith('./')) {
        const chunkPath = resolve(dirname(bundlePath), request.specifier)
        const libraryRoot = resolve(dirname(bundlePath)) + sep
        if (!chunkPath.startsWith(libraryRoot) || !existsSync(chunkPath)) {
          unknown.push(`${request.specifier} (line ${request.line}, missing package chunk)`)
        }
        continue
      }
      if (isBuiltin(request.specifier)) {
        builtins.push(`${request.specifier} (line ${request.line})`)
      } else if (!tableHas(modules, request.specifier)) {
        unknown.push(`${request.specifier} (line ${request.line})`)
      }
    }
    if (builtins.length > 0 || unknown.length > 0) {
      throw new Error([
        `${target.id} has unresolvable client bundle requires:`,
        ...builtins.map(request => `  Node built-in: ${request}`),
        ...unknown.map(request => `  Missing module-table row: ${request}`),
      ].join('\n'))
    }
    return { id: target.id, requires: requests.length }
  })
}
