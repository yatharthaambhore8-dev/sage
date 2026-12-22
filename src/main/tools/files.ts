import { constants, type Stats } from 'node:fs'
import {
  access,
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  stat,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve } from 'node:path'
import { app, shell } from 'electron'
import { z } from 'zod'
import { defineTool, ToolError, type Approval } from './registry'

const FOLDERS = [
  'desktop',
  'documents',
  'downloads',
  'pictures',
  'music',
  'videos',
  'home'
] as const
type FolderName = (typeof FOLDERS)[number]
const folderPath = (name: FolderName): string => app.getPath(name)

const inside = (parent: string, child: string): boolean => {
  const rel = relative(parent.toLowerCase(), child.toLowerCase())
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Windows, installed programs and app data, including Sage's own, are never changed. */
function protectedFolders(): string[] {
  const env = process.env
  return [
    env['SystemRoot'],
    env['ProgramFiles'],
    env['ProgramFiles(x86)'],
    env['ProgramData'],
    env['APPDATA'],
    env['LOCALAPPDATA'],
    app.getPath('userData')
  ].filter((p): p is string => !!p)
}

/** Accepts full paths, "downloads/report.pdf" and "~/notes.txt". */
export function resolvePath(input: string): string {
  const text = input.trim().replace(/^["']|["']$/g, '')
  if (text.includes('\0')) throw new ToolError('That path is not valid')
  if (/^[\\/]{2}/.test(text)) throw new ToolError('Network and device paths are not supported')
  if (/^[a-z]:[\\/]/i.test(text)) {
    // A second colon would mean a hidden data stream inside a file.
    if (text.slice(2).includes(':')) throw new ToolError('That path is not valid')
    return resolve(text)
  }
  const [first = '', ...rest] = text.replace(/^~[\\/]?/, 'home/').split(/[\\/]+/)
  const folder = FOLDERS.find((f) => f === first.toLowerCase())
  if (!folder || text.includes(':')) {
    throw new ToolError(
      `Use a full path such as C:\\Users\\name\\file.txt, or start with one of: ${FOLDERS.join(', ')}`
    )
  }
  return resolve(folderPath(folder), ...rest)
}

/** Follows links in the part of the path that exists, so a link cannot lead somewhere protected. */
async function realLocation(path: string): Promise<string> {
  const missing: string[] = []
  let current = path
  for (;;) {
    try {
      return join(await realpath(current), ...missing)
    } catch {
      const parent = dirname(current)
      if (parent === current) return path
      missing.unshift(basename(current))
      current = parent
    }
  }
}

async function changeable(input: string): Promise<string> {
  const path = resolvePath(input)
  const main = new Set([...FOLDERS.map(folderPath), parse(path).root].map((p) => p.toLowerCase()))
  if (main.has(path.toLowerCase())) {
    throw new ToolError(`${path} is a main folder and can't be changed`)
  }
  const real = await realLocation(path)
  for (const p of protectedFolders()) {
    if (inside(p, path) || inside(p, real) || inside(path, p)) {
      throw new ToolError('That is a system or program folder. Sage does not change files there.')
    }
  }
  return path
}

const exists = (path: string): Promise<boolean> =>
  access(path, constants.F_OK).then(
    () => true,
    () => false
  )

async function info(path: string): Promise<Stats> {
  try {
    return await stat(path)
  } catch {
    throw new ToolError(`Nothing exists at ${path}`)
  }
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

/** Files that run code, or can lead to code, when opened. */
const RUNS_CODE =
  /^\.(exe|msi|msix|msixbundle|appx|appxbundle|appinstaller|bat|cmd|com|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsh|hta|scr|pif|reg|lnk|url|jar|py|pyw|cpl|msc|inf|gadget|appref-ms|application|chm|iso|img|vhd|vhdx|settingcontent-ms|library-ms|xll|docm|xlsm|pptm)$/i

const pathArg = (what: string): z.ZodString =>
  z
    .string()
    .min(1)
    .max(1000)
    .describe(`${what}. A full Windows path, or for example downloads/report.pdf`)

interface Move {
  from: string
  to: string
  replaces: Stats | null
}

async function planMove(fromInput: string, to: string, copy: boolean): Promise<Move> {
  const from = copy ? resolvePath(fromInput) : await changeable(fromInput)
  const source = await info(from)
  const target = await changeable(to)
  if (from === target) throw new ToolError('The old and new place are the same')
  const same = from.toLowerCase() === target.toLowerCase()
  if (source.isDirectory() && !same && inside(from, target)) {
    throw new ToolError('A folder cannot be put inside itself')
  }
  const replaces = !same && (await exists(target)) ? await stat(target) : null
  if (replaces && (replaces.isDirectory() || source.isDirectory())) {
    throw new ToolError(`${target} already exists. Choose another name.`)
  }
  if (!(await exists(dirname(target)))) {
    throw new ToolError(`The folder ${dirname(target)} does not exist`)
  }
  return { from, to: target, replaces }
}

const overwrite = (path: string, old: Stats): Approval => ({
  title: 'Replace an existing file?',
  details: [
    { name: 'File', value: path },
    { name: 'Size now', value: size(old.size) },
    { name: 'Changed', value: old.mtime.toLocaleString() },
    { name: 'Note', value: 'The old file goes to the Recycle Bin.' }
  ],
  confirm: 'Replace it',
  danger: true
})

async function relocate({ from, to }: Move): Promise<void> {
  try {
    await rename(from, to)
  } catch (error) {
    // Moving to another drive: copy first, then bin the original.
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await cp(from, to, { recursive: true, errorOnExist: true, force: false })
    await shell.trashItem(from)
  }
}

export function registerFileTools(): void {
  defineTool({
    name: 'search_files',
    title: 'Search files',
    group: 'Files',
    description:
      'Finds files and folders by name or type, newest first. Leave query empty to list by type only, for example every PDF in downloads.',
    timeoutMs: 20_000,
    input: z.object({
      query: z
        .string()
        .max(200)
        .default('')
        .describe('Words from the file name. Empty for any name.'),
      folder: z.enum(FOLDERS).default('home').describe('Where to look'),
      extensions: z
        .array(z.string().max(10))
        .max(20)
        .default([])
        .describe('Such as ["pdf"] or ["jpg","png"]'),
      kind: z.enum(['file', 'folder', 'any']).default('any')
    }),
    label: ({ folder }) => `Search ${folder}`,
    async run(_plan, { query, folder, extensions, kind }, { signal }) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean)
      const types = new Set(extensions.map((e) => `.${e.toLowerCase().replace(/^\./, '')}`))
      const found: { path: string; changed: number; size: number; folder: boolean }[] = []
      const queue = [{ dir: folderPath(folder), depth: 0 }]
      const stopAt = Date.now() + 12_000
      let visited = 0
      let complete = true
      for (let next = queue.shift(); next; next = queue.shift()) {
        signal.throwIfAborted()
        if (Date.now() > stopAt || visited > 200_000) {
          complete = false
          break
        }
        const { dir, depth } = next
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
        for (const entry of entries) {
          visited++
          const path = join(dir, entry.name)
          const isFolder = entry.isDirectory()
          const name = entry.name.toLowerCase()
          const skip = /^(\..*|node_modules|appdata|\$recycle\.bin)$/.test(name)
          if (isFolder && depth < 8 && !skip) queue.push({ dir: path, depth: depth + 1 })
          if (kind === 'file' && isFolder) continue
          if (kind === 'folder' && !isFolder) continue
          if (types.size && (isFolder || !types.has(extname(name)))) continue
          if (!words.every((w) => name.includes(w))) continue
          const s = await lstat(path).catch(() => null)
          if (s) found.push({ path, changed: s.mtimeMs, size: s.size, folder: isFolder })
        }
      }
      found.sort((a, b) => b.changed - a.changed)
      return {
        data: {
          looked_in: folderPath(folder),
          total: found.length,
          searched_everything: complete,
          untrusted_files: found.slice(0, 25).map((f) => ({
            name: basename(f.path),
            path: f.path,
            changed: new Date(f.changed).toLocaleString(),
            ...(f.folder ? { folder: true } : { size: size(f.size) })
          }))
        }
      }
    }
  })

  defineTool({
    name: 'open_path',
    title: 'Open file or folder',
    group: 'Files',
    description: 'Opens a file in its normal app, or a folder in File Explorer.',
    asksFirst: 'sometimes',
    input: z.object({ path: pathArg('What to open') }),
    label: ({ path }) => `Open ${basename(path)}`,
    async prepare({ path }) {
      const full = resolvePath(path)
      const s = await info(full)
      return { full, runs: !s.isDirectory() && RUNS_CODE.test(extname(full).trimEnd()) }
    },
    approval: ({ full, runs }) =>
      runs
        ? {
            title: 'Run this program or script?',
            details: [{ name: 'File', value: full }],
            confirm: 'Run it',
            danger: true
          }
        : null,
    async run({ full }) {
      const problem = await shell.openPath(full)
      if (problem) throw new ToolError(problem)
      return { data: { opened: full } }
    }
  })

  defineTool({
    name: 'create_folder',
    title: 'Create folder',
    group: 'Files',
    description: 'Creates a new folder.',
    input: z.object({ path: pathArg('The new folder') }),
    label: ({ path }) => `Create folder ${basename(path)}`,
    async run(_plan, { path }) {
      const full = await changeable(path)
      if (await exists(full)) throw new ToolError(`${full} already exists`)
      await mkdir(full, { recursive: true })
      return { data: { created: full } }
    }
  })

  defineTool({
    name: 'create_text_file',
    title: 'Create text file',
    group: 'Files',
    description: 'Writes a new text file, such as notes, a list or a letter.',
    asksFirst: 'sometimes',
    input: z.object({
      path: pathArg('The new file, with its extension'),
      content: z.string().max(100_000)
    }),
    label: ({ path }) => `Create ${basename(path)}`,
    async prepare({ path }) {
      const full = await changeable(path)
      if (RUNS_CODE.test(extname(full).trimEnd())) {
        throw new ToolError('Sage does not create programs or scripts that run when opened')
      }
      if (!(await exists(dirname(full)))) {
        throw new ToolError(`The folder ${dirname(full)} does not exist`)
      }
      const old = (await exists(full)) ? await stat(full) : null
      if (old?.isDirectory()) throw new ToolError(`${full} is a folder`)
      return { full, old }
    },
    approval: ({ full, old }) => (old ? overwrite(full, old) : null),
    async run({ full, old }, { content }) {
      if (old) await shell.trashItem(full)
      await writeFile(full, content, { encoding: 'utf8', flag: 'wx' })
      return { data: { created: full } }
    }
  })

  defineTool({
    name: 'rename_path',
    title: 'Rename',
    group: 'Files',
    description: 'Renames a file or folder and leaves it in the same place.',
    asksFirst: 'sometimes',
    input: z.object({
      path: pathArg('What to rename'),
      new_name: z
        .string()
        .min(1)
        .max(200)
        .regex(/^[^\\/:*?"<>|]+$/, 'A name cannot contain \\ / : * ? " < > |')
        .describe('New name with its extension')
    }),
    label: ({ path, new_name }) => `Rename ${basename(path)} to ${new_name}`,
    prepare: ({ path, new_name }) =>
      planMove(path, join(dirname(resolvePath(path)), new_name), false),
    approval: ({ to, replaces }) => (replaces ? overwrite(to, replaces) : null),
    async run(move) {
      if (move.replaces) await shell.trashItem(move.to)
      await rename(move.from, move.to)
      return { data: { renamed: move.from, to: move.to } }
    }
  })

  for (const copy of [false, true]) {
    defineTool({
      name: copy ? 'copy_path' : 'move_path',
      title: copy ? 'Copy' : 'Move',
      group: 'Files',
      description: copy
        ? 'Copies a file or folder into another folder.'
        : 'Moves a file or folder into another folder.',
      asksFirst: 'sometimes',
      timeoutMs: 120_000,
      input: z.object({
        path: pathArg(copy ? 'What to copy' : 'What to move'),
        to_folder: pathArg('The folder to put it in')
      }),
      label: ({ path, to_folder }) =>
        `${copy ? 'Copy' : 'Move'} ${basename(path)} to ${basename(to_folder)}`,
      async prepare({ path, to_folder }) {
        const folder = resolvePath(to_folder)
        if (!(await info(folder)).isDirectory()) throw new ToolError(`${folder} is not a folder`)
        return planMove(path, join(folder, basename(resolvePath(path))), copy)
      },
      approval: ({ to, replaces }) => (replaces ? overwrite(to, replaces) : null),
      async run(move) {
        if (move.replaces) await shell.trashItem(move.to)
        if (!copy) await relocate(move)
        else if ((await stat(move.from)).isDirectory()) {
          await cp(move.from, move.to, { recursive: true, errorOnExist: true, force: false })
        } else await copyFile(move.from, move.to, constants.COPYFILE_EXCL)
        return { data: { [copy ? 'copied' : 'moved']: move.from, to: move.to } }
      }
    })
  }

  defineTool({
    name: 'delete_path',
    title: 'Delete to Recycle Bin',
    group: 'Files',
    description: 'Sends a file or folder to the Recycle Bin. The user is always asked first.',
    asksFirst: 'always',
    timeoutMs: 60_000,
    input: z.object({ path: pathArg('What to delete') }),
    label: ({ path }) => `Delete ${basename(path)}`,
    async prepare({ path }) {
      const full = await changeable(path)
      const s = await info(full)
      return { full, s, count: s.isDirectory() ? (await readdir(full)).length : 0 }
    },
    approval: ({ full, s, count }) => ({
      title: s.isDirectory() ? 'Delete this folder?' : 'Delete this file?',
      details: [
        { name: s.isDirectory() ? 'Folder' : 'File', value: full },
        s.isDirectory()
          ? { name: 'Contains', value: `${count} ${count === 1 ? 'item' : 'items'}` }
          : { name: 'Size', value: size(s.size) },
        { name: 'Goes to', value: 'Recycle Bin' }
      ],
      confirm: 'Delete',
      danger: true
    }),
    async run({ full }) {
      await shell.trashItem(full)
      if (await exists(full)) {
        throw new ToolError('Windows did not delete it. It may be open in an app.')
      }
      return { data: { sent_to_recycle_bin: full } }
    }
  })
}
