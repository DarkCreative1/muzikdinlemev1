import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { access, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(scriptDirectory, '..')
const sqlitePackagePath = path.join(projectRoot, 'server', 'node_modules', 'better-sqlite3', 'package.json')
const ffmpegArchiveUrl = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-28-13-45/ffmpeg-n9.1-6-gb2efecda3d-win64-lgpl-shared-9.1.zip'
const ffmpegArchiveSha256 = '6f49b60e721ad45d90c850c38319a57b1ba3559472074bf95278a35b18ed688a'
const ffmpegSourceCommit = 'b2efecda3dee39d2c66c6600ee2852961a103761'
const ffmpegBuildTag = 'autobuild-2026-11-28-13-45'
const resourceDirectory = path.join(projectRoot, 'desktop-resources', 'ffmpeg')

function run(command, args, { cwd = projectRoot } = {}) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} failed with exit code ${result.status ?? 'unknown'}.`)
}

async function download(url, destination) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}): ${url}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination))
}

async function sha256(filePath) {
  const hash = createHash('sha256')
  const { createReadStream } = await import('node:fs')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

async function findFile(directory, filename) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name)
    if (entry.isFile() && entry.name.toLowerCase() === filename.toLowerCase()) return entryPath
    if (entry.isDirectory()) {
      const found = await findFile(entryPath, filename)
      if (found) return found
    }
  }
  return null
}

function archiveGitSource(repositoryUrl, revision, destination, temporaryPath) {
  run('git.exe', ['init', temporaryPath])
  run('git.exe', ['-C', temporaryPath, 'remote', 'add', 'origin', repositoryUrl])
  run('git.exe', ['-C', temporaryPath, 'fetch', '--depth', '1', 'origin', revision])
  run('git.exe', ['-C', temporaryPath, 'archive', '--format=tar.gz', `--output=${destination}`, 'FETCH_HEAD'])
}

function quotePowerShell(value) {
  return `'${value.replaceAll("'", "''")}'`
}

async function prepareFfmpeg(tempDirectory) {
  const archiveName = 'ffmpeg-n9.1-6-gb2efecda3d-win64-lgpl-shared-9.1.zip'
  const cacheDirectory = path.join(projectRoot, 'desktop-resources', 'cache')
  const archivePath = path.join(cacheDirectory, archiveName)
  const extractionPath = path.join(tempDirectory, 'ffmpeg-extracted')
  await mkdir(cacheDirectory, { recursive: true })
  await mkdir(extractionPath, { recursive: true })
  let actualHash = ''
  try { actualHash = await sha256(archivePath) } catch {}
  if (actualHash !== ffmpegArchiveSha256) {
    await download(ffmpegArchiveUrl, archivePath)
    actualHash = await sha256(archivePath)
  }
  if (actualHash !== ffmpegArchiveSha256) {
    throw new Error(`FFmpeg checksum mismatch. Expected ${ffmpegArchiveSha256}, received ${actualHash}.`)
  }

  const extractionCommand = `Expand-Archive -LiteralPath ${quotePowerShell(archivePath)} -DestinationPath ${quotePowerShell(extractionPath)} -Force`
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', extractionCommand])

  const ffmpegExecutable = await findFile(extractionPath, 'ffmpeg.exe')
  if (!ffmpegExecutable) throw new Error('FFmpeg archive did not contain ffmpeg.exe.')
  const sourceBin = path.dirname(ffmpegExecutable)
  const targetBin = path.join(resourceDirectory, 'bin')
  const targetLicense = path.join(resourceDirectory, 'LICENSE.txt')
  const licenseFile = await findFile(extractionPath, 'LICENSE.txt')
  if (!licenseFile) throw new Error('FFmpeg archive did not contain its license notice.')

  const workspaceRoot = `${projectRoot}${path.sep}`
  const resolvedTarget = path.resolve(resourceDirectory)
  if (!resolvedTarget.startsWith(workspaceRoot) || path.basename(resolvedTarget) !== 'ffmpeg') {
    throw new Error(`Refusing to replace unexpected resource directory: ${resolvedTarget}`)
  }
  await rm(resourceDirectory, { recursive: true, force: true })
  await mkdir(targetBin, { recursive: true })
  await cp(sourceBin, targetBin, { recursive: true })
  await copyFile(licenseFile, targetLicense)

  const sourceDirectory = path.join(resourceDirectory, 'source')
  await mkdir(sourceDirectory, { recursive: true })
  const ffmpegSourceCache = path.join(cacheDirectory, 'ffmpeg-source.tar.gz')
  const buildSourceCache = path.join(cacheDirectory, 'ffmpeg-build-scripts.tar.gz')
  for (const [cachePath, repository, revision, temporaryPath] of [
    [ffmpegSourceCache, 'https://github.com/FFmpeg/FFmpeg.git', ffmpegSourceCommit, path.join(tempDirectory, 'ffmpeg-source-repo')],
    [buildSourceCache, 'https://github.com/FFmpeg-Builds/FFmpeg-Builds.git', ffmpegBuildTag, path.join(tempDirectory, 'ffmpeg-build-repo')],
  ]) {
    try { await access(cachePath) } catch { archiveGitSource(repository, revision, cachePath, temporaryPath) }
  }
  await copyFile(ffmpegSourceCache, path.join(sourceDirectory, 'ffmpeg-source.tar.gz'))
  await copyFile(buildSourceCache, path.join(sourceDirectory, 'ffmpeg-build-scripts.tar.gz'))
  await writeFile(path.join(resourceDirectory, 'archive.sha256'), `${ffmpegArchiveSha256}  ${archiveName}\n`)

  const buildInfo = spawnSync(path.join(targetBin, 'ffmpeg.exe'), ['-buildconf'], {
    cwd: targetBin,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
  })
  if (buildInfo.error) throw buildInfo.error
  if (buildInfo.status !== 0) throw new Error('Bundled FFmpeg could not report its build configuration.')
  await writeFile(path.join(resourceDirectory, 'buildconf.txt'), `${buildInfo.stdout || ''}${buildInfo.stderr || ''}`)
  await writeFile(path.join(resourceDirectory, 'SOURCE.md'), [
    '# Bundled FFmpeg',
    '',
    '- Variant: Windows x64 LGPL shared build, FFmpeg 9.1-6 (`b2efecda3dee39d2c66c6600ee2852961a103761`).',
    '- Binary release: [FFmpeg-Builds release](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-28-13-45).',
    '- FFmpeg source archive: `source/ffmpeg-source.tar.gz`.',
    '- Build scripts source archive: `source/ffmpeg-build-scripts.tar.gz`.',
    '- Upstream licensing information: https://ffmpeg.org/legal.html.',
    '- Archive SHA-256: `' + ffmpegArchiveSha256 + '`.',
    '',
    'The matching binary, upstream source, build scripts, and build configuration are shipped as resources with Wavebox.',
    '',
  ].join('\n'))

  const probe = spawnSync(path.join(targetBin, 'ffmpeg.exe'), ['-version'], {
    cwd: targetBin,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
  })
  if (probe.error) throw probe.error
  if (probe.status !== 0) throw new Error('Bundled FFmpeg did not start successfully.')
  process.stdout.write(`${(probe.stdout || '').split(/\r?\n/u)[0]}\n`)
}

await access(path.join(projectRoot, 'dist', 'index.html'))
await access(path.join(projectRoot, 'server', 'src', 'server.js'))
await access(path.join(projectRoot, 'ytdlm-rust', 'bin', 'ytdlm.js'))
const sqliteVersion = JSON.parse(await readFile(sqlitePackagePath, 'utf8')).version
if (Number(sqliteVersion.split('.')[0]) < 13) {
  throw new Error(`better-sqlite3 ${sqliteVersion} lacks the Node-API build needed to run without a C++ rebuild. Install better-sqlite3 13 or later in server/.`)
}

const tempDirectory = await mkdtemp(path.join(os.tmpdir(), 'wavebox-desktop-'))
try {
  await prepareFfmpeg(tempDirectory)
} finally {
  const tempRoot = `${path.resolve(os.tmpdir())}${path.sep}`
  const resolvedTemporaryDirectory = path.resolve(tempDirectory)
  if (!resolvedTemporaryDirectory.startsWith(tempRoot) || !path.basename(resolvedTemporaryDirectory).startsWith('wavebox-desktop-')) {
    throw new Error(`Refusing to remove unexpected temporary directory: ${resolvedTemporaryDirectory}`)
  }
  await rm(resolvedTemporaryDirectory, { recursive: true, force: true })
}

process.stdout.write('Desktop resources are ready.\n')
