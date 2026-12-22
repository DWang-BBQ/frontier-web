import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const local = resolve('.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const python = existsSync(local) ? local : 'python'
const suite = process.argv.includes('--all')
  ? ['discover', '-s', 'tests', '-p', 'test_*.py']
  : ['tests.test_dt', 'tests.test_dt_evidence', 'tests.test_dts']
const result = spawnSync(python, ['-B', '-m', 'unittest', ...suite], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
