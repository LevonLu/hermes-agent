import { readFileSync } from 'node:fs'

const { packages } = JSON.parse(readFileSync(new URL('../pm/lock.json', import.meta.url), 'utf8'))
const manager = (process.env.npm_config_user_agent || '').split(' ')[0]
if (manager !== 'pnpm/' + packages.pnpm.version || process.versions.node !== packages.node.version) {
  console.error('Use Node ' + packages.node.version + ' and pnpm ' + packages.pnpm.version + '. On Windows run .\\client.ps1 install.')
  process.exitCode = 1
}
