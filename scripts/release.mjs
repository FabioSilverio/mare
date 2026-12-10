// Publish a new version: bump "version" in package.json, commit, then `npm run release`.
// Builds, uploads everything to a draft GitHub release, then publishes it (creating the tag).
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const run = (cmd, env = {}) => execSync(cmd, { stdio: 'inherit', env: { ...process.env, ...env } })
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const token = process.env.GH_TOKEN || execSync('gh auth token').toString().trim()

run('git push origin HEAD')
run('npx electron-vite build')
run('npx electron-builder --win --x64 --publish always', { GH_TOKEN: token })
run(`gh release edit v${version} --draft=false --latest --target main`)
console.log(`\nMaré ${version} publicado. Os apps instalados vão oferecer a atualização.`)
