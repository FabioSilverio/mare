// Publish a new version: bump "version" in package.json, commit, then `npm run release`.
// Builds locally, then uploads with the GitHub CLI. (electron-builder's own publisher races its
// NSIS and portable targets against each other and leaves duplicate, half-uploaded drafts.)
import { execFileSync, execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'

const run = (cmd) => execSync(cmd, { stdio: 'inherit' })
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const tag = `v${version}`
const setup = `Mare-Setup-${version}.exe`
const files = [setup, `${setup}.blockmap`, `Mare-Portatil-${version}.exe`, 'latest.yml'].map((f) => `dist/${f}`)

run('git push origin HEAD')
run('npx electron-vite build')
run('npx electron-builder --win --x64 --publish never')

// The manifest electron-updater reads to find and verify the new installer.
const bytes = readFileSync(`dist/${setup}`)
const sha512 = createHash('sha512').update(bytes).digest('base64')
const size = statSync(`dist/${setup}`).size
writeFileSync(
  'dist/latest.yml',
  `version: ${version}\nfiles:\n  - url: ${setup}\n    sha512: ${sha512}\n    size: ${size}\npath: ${setup}\nsha512: ${sha512}\nreleaseDate: '${new Date().toISOString()}'\n`
)

const notes = process.env.NOTES || `Maré ${version}`
execFileSync('gh', ['release', 'create', tag, ...files, '--draft', '--target', 'main', '--title', version, '--notes', notes], {
  stdio: 'inherit'
})
run(`gh release edit ${tag} --draft=false --latest`)
console.log(`\nMaré ${version} publicado. Os apps instalados vão oferecer a atualização.`)
