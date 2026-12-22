import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const reportPathFlag = process.argv.indexOf('--report')
const reportPath = reportPathFlag >= 0 ? resolve(root, process.argv[reportPathFlag + 1] ?? '') : ''
const featuresPath = resolve(root, 'features.json')

function fail(message) {
  console.error(`features.json validation failed: ${message}`)
  process.exit(1)
}

let featureFile
try {
  featureFile = JSON.parse(readFileSync(featuresPath, 'utf8'))
} catch (error) {
  fail(`unable to read or parse features.json (${error.message})`)
}

if (featureFile.schemaVersion !== 1) fail('schemaVersion must be 1')
if (featureFile.module !== 'DTS') fail('module must be DTS')
if (!Array.isArray(featureFile.features) || featureFile.features.length === 0) fail('features must be a non-empty array')

const seenIds = new Set()
const referenced = []
for (const feature of featureFile.features) {
  if (typeof feature.id !== 'string' || !/^FE-DTS-[A-Z]+-\d{3}$/.test(feature.id)) fail(`invalid feature id: ${feature.id}`)
  if (seenIds.has(feature.id)) fail(`duplicate feature id: ${feature.id}`)
  seenIds.add(feature.id)
  if (!['P0', 'P1', 'P2'].includes(feature.priority)) fail(`${feature.id} has an invalid priority`)
  if (!Array.isArray(feature.tests) || feature.tests.length === 0) fail(`${feature.id} has no tests`)

  for (const reference of feature.tests) {
    if (typeof reference.file !== 'string' || typeof reference.case !== 'string') {
      fail(`${feature.id} has a malformed test reference`)
    }
    const filePath = resolve(root, reference.file)
    if (!existsSync(filePath)) fail(`${feature.id} references missing file: ${reference.file}`)
    const source = readFileSync(filePath, 'utf8')
    if (!source.includes(reference.case)) {
      fail(`${feature.id} references missing case in ${reference.file}: ${reference.case}`)
    }
    referenced.push({ feature: feature.id, ...reference })
  }
}

let report
if (reportPath) {
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'))
  } catch (error) {
    fail(`unable to read Playwright report (${error.message})`)
  }
  if (report.stats?.expected <= 0) fail('Playwright report contains zero expected tests')
  if (report.stats?.unexpected > 0) fail('Playwright report contains unexpected failures')
  if (report.stats?.skipped > 0) fail('Playwright report contains skipped tests')

  const executedTitles = new Set()
  for (const suite of report.suites ?? []) {
    for (const spec of suite.specs ?? []) {
      const passed = spec.tests?.every(test => test.results?.some(result => result.status === 'passed')) ?? false
      if (passed) executedTitles.add(spec.title)
    }
  }
  for (const reference of referenced.filter(item => item.file.startsWith('tests/') && item.file.endsWith('.spec.ts'))) {
    if (!executedTitles.has(reference.case)) {
      fail(`Playwright report has no passing test for ${reference.feature}: ${reference.case}`)
    }
  }
}

console.log(JSON.stringify({
  featureCount: featureFile.features.length,
  referencedTests: referenced.length,
  uniqueFiles: new Set(referenced.map(item => item.file)).size,
  reportValidated: Boolean(reportPath),
}, null, 2))
