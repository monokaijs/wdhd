import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function releaseInfo(version, repo) {
  // NSIS version fields are unsigned 16-bit integers.
  if (
    !/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(version) ||
    version.split('.').some((n) => Number(n) > 65535)
  )
    throw Error('Use a numeric X.Y.Z version (0–65535 per part)')
  if (!/^[\w-]+\/[\w.-]+$/.test(repo)) throw Error('Invalid GitHub repository')
  const root = 'https://github.com/' + repo + '/releases'
  const files = {
    'darwin-aarch64': 'WDHD-' + version + '-macOS-arm64.app.tar.gz',
    'darwin-x86_64': 'WDHD-' + version + '-macOS-x64.app.tar.gz',
    'windows-x86_64': 'WDHD-' + version + '-Windows-x64-setup.exe',
  }
  return { files, root }
}

export function desktopConfig(version, repo, key, thumbprint) {
  const { root } = releaseInfo(version, repo)
  const pubkey = key?.trim()
  if (!pubkey || !Buffer.from(pubkey, 'base64').toString().startsWith('untrusted comment:')) {
    throw Error('Set UPDATER_PUBLIC_KEY to the entire Tauri .pub file')
  }
  const config = {
    version,
    plugins: {
      updater: { pubkey, endpoints: [root + '/latest/download/latest.json'], requireSignedVersion: true },
    },
  }
  if (thumbprint) {
    if (!/^[a-f0-9]{40}$/i.test(thumbprint)) throw Error('Invalid Windows signing certificate')
    config.bundle = {
      windows: {
        certificateThumbprint: thumbprint,
        digestAlgorithm: 'sha256',
        timestampUrl: 'http://timestamp.digicert.com',
      },
    }
  }
  return config
}

export function manifest(directory, version, repo) {
  const { root, files } = releaseInfo(version, repo)
  const platforms = {}
  const expected = ['WDHD-server.zip', 'WDHD-integrations.zip', 'wdhd-worker.cjs']
  for (const [platform, name] of Object.entries(files)) {
    expected.push(name, name + '.sig')
    if (platform.startsWith('darwin')) expected.push(name.replace('.app.tar.gz', '.zip'))
    const signature = readFileSync(join(directory, name + '.sig'), 'utf8').trim()
    const comment = Buffer.from(signature, 'base64').toString().split('\n')[2]
    if (!comment?.startsWith('trusted comment:') || !comment.split('\t').includes('version:' + version))
      throw Error('Incorrect signature version for ' + name)
    platforms[platform] = { url: root + '/download/v' + version + '/' + name, signature }
  }
  const actual = readdirSync(directory).sort()
  if (JSON.stringify(actual) !== JSON.stringify(expected.sort()))
    throw Error('Unexpected release files: ' + actual.join(', '))
  for (const name of expected) {
    const info = statSync(join(directory, name))
    if (!info.isFile() || !info.size) throw Error('Missing or empty asset: ' + name)
  }
  writeFileSync(
    join(directory, 'latest.json'),
    JSON.stringify({ version, pub_date: new Date().toISOString(), platforms }, null, 2) + '\n',
  )
  const sums = [...expected, 'latest.json'].sort().map(
    (name) =>
      createHash('sha256')
        .update(readFileSync(join(directory, name)))
        .digest('hex') +
      '  ' +
      name,
  )
  writeFileSync(join(directory, 'SHA256SUMS'), sums.join('\n') + '\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {
    RELEASE_VERSION: version,
    GITHUB_REPOSITORY: repo,
    UPDATER_PUBLIC_KEY: key,
    WINDOWS_THUMBPRINT: thumbprint,
  } = process.env
  const dir = 'out/release'
  const { files } = releaseInfo(version, repo)
  switch (process.argv[2]) {
    case 'check': {
      const previous = process.env.LATEST_VERSION
      if (previous) {
        const parts = previous.replace(/^v/, '').split('.')
        const diff = version
          .split('.')
          .map((n, i) => Number(n) - Number(parts[i]))
          .find((n) => n !== 0)
        if (!(diff > 0)) throw Error('Version must be newer than ' + previous)
      }
      break
    }
    case 'configure': {
      const platform = process.argv[3]
      const target = process.platform + '-' + process.arch
      const expected = {
        'darwin-aarch64': 'darwin-arm64',
        'darwin-x86_64': 'darwin-x64',
        'windows-x86_64': 'win32-x64',
      }
      if (expected[platform] !== target) throw Error('Wrong Node architecture for ' + platform)
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        'out/release-config.json',
        JSON.stringify(desktopConfig(version, repo, key, thumbprint)),
      )
      console.log(dir + '/' + files[platform])
      break
    }
    case 'manifest':
      manifest(dir, version, repo)
      break
    default:
      throw Error('Expected check, configure or manifest')
  }
}
