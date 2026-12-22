import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const root = mkdtempSync(path.join(tmpdir(), 'mycal-guard-'))
const launch = (next, probe = false) => {
  const child = spawn(
    process.execPath,
    [
      '--input-type=commonjs',
      '-e',
      `
    const guard = require('./resources/bin/channel.node')
    const result = guard.check(process.argv[1], ${next}, ${probe})
    console.log(result || "ok")
    if (!result && !${probe}) process.stdin.resume()
  `,
      root,
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  return { child, result: once(child.stdout, 'data').then(([data]) => String(data).trim()), done: once(child, 'exit') }
}
/** @param {boolean} next */
async function ownerFirst(next) {
  const owner = launch(next)
  assert.equal(await owner.result, 'ok')
  assert.match(await launch(!next).result, next ? /MyCal Next is already running/u : /MyCal is already running/u)
  assert.equal(await launch(next, true).result, 'ok')
  assert.match(await launch(!next, true).result, /Quit MyCal Completely/u)
  owner.child.stdin.end()
  await owner.done
}
try {
  await ownerFirst(false)
  await ownerFirst(true)
  const pair = [launch(true), launch(false)]
  const answers = await Promise.all(pair.map(async (p) => p.result))
  assert.equal(answers.filter((x) => x === 'ok').length, 1)
  const winner = pair[answers.indexOf('ok')]
  winner.child.kill('SIGKILL')
  await winner.done
  assert.equal(await launch(true, true).result, 'ok')
  mkdirSync(path.join(root, 'MyCal.app'))
  assert.match(await launch(true, true).result, /Update MyCal/u)
  rmSync(path.join(root, 'MyCal.app'), { recursive: true })
  mkdirSync(path.join(root, 'MyCal'))
  const db = new DatabaseSync(path.join(root, 'MyCal/events.db'))
  db.exec(
    'PRAGMA journal_mode=WAL;CREATE TABLE block_deletes(data TEXT); CREATE TABLE pending_writes(key INTEGER);INSERT INTO pending_writes VALUES(1)',
  )
  assert.match(await launch(true, true).result, /unsent/u)
  assert.equal(await launch(false, true).result, 'ok')
  db.exec(`DELETE FROM pending_writes;INSERT INTO block_deletes VALUES('{"state":"maybe-sent"}')`)
  assert.match(await launch(true, true).result, /unsent/u)
  db.exec(`UPDATE block_deletes SET data='{"state":"confirmed"}'`)
  assert.equal(await launch(true, true).result, 'ok')
  db.close()
  process.stdout.write(
    'Both launch orders, CLI probes, races, crash recovery, old Stable and pending changes passed.\n',
  )
} finally {
  rmSync(root, { recursive: true, force: true })
}
