import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { it } from 'vitest'

import { transferMessage, transferProfile } from './profile-snapshot.mjs'

const account = { id: 'a', provider: 'google', email: 'a@example.test', secret: 'account' }
const block = { source: { sourceId: 'a', id: '1' }, target: { sourceId: 'b', id: '2' }, mode: 'busy' }

it.each([
  ['accounts.json', [{ ...account, id: null }]],
  ['accounts.json', [{ ...account, provider: 'unknown' }]],
  ['accounts.json', [{ ...account, email: 7 }]],
  ['blocks.json', 123],
  ['blocks.json', [{ ...block, target: { id: '2' } }]],
  ['blocks.json', [{ ...block, mode: 'unknown' }]],
])('refuses malformed %s without publishing a profile', async (file, value) => {
  const root = mkdtempSync(path.join(tmpdir(), 'mycal-invalid-'))
  try {
    const source = path.join(root, 'old')
    mkdirSync(source)
    const db = new DatabaseSync(path.join(source, 'events.db'))
    db.exec(readFileSync(new URL('../src-tauri/src/schema.sql', import.meta.url), 'utf8'))
    db.close()
    writeFileSync(path.join(source, file), JSON.stringify(value))
    await assert.rejects(
      transferProfile(source, path.join(root, 'new'), {}, async () => 'sealed'),
      (error) => {
        assert.ok(transferMessage(error).includes(file))
        assert.doesNotMatch(transferMessage(error), /a@example.test/u)
        return true
      },
    )
    assert.deepEqual(readdirSync(root), ['old'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('transfer refuses unsent writes and keeps committed WAL data and preferences, rewraps every secret and never overwrites a profile', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'mycal-transfer-'))
  const source = path.join(root, 'old')
  const target = path.join(root, 'new')
  mkdirSync(source)
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const db = new DatabaseSync(path.join(source, 'events.db'))
  t.onTestFinished(() => db.close())
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE feeds(source_id TEXT,secret_url TEXT);
    INSERT INTO feeds VALUES ('f','link');
    CREATE TABLE block_deletes(data TEXT);
    CREATE TABLE pending_writes(key INTEGER);
    INSERT INTO pending_writes VALUES(7);
    CREATE TABLE events(id INTEGER); INSERT INTO events VALUES(1);
    CREATE TABLE calendars(id INTEGER);
    CREATE TABLE settings(name TEXT);
    CREATE TABLE block_records(name TEXT);`)
  writeFileSync(path.join(source, 'accounts.json'), JSON.stringify([account]))
  writeFileSync(path.join(source, 'google-client.json'), '{"secret":"client"}')
  const settings = { appearance: 'dark', shortcuts: { today: 'T' } }
  const prefs = { view: 'timeGridDay', settings: JSON.stringify({ ...settings, openAtLogin: true }) }
  /** @param {string} name */
  const read = (name) => readFileSync(path.join(target, name), 'utf8')
  const copy = async () => transferProfile(source, target, prefs, async (value) => 'new:' + value)
  await assert.rejects(copy(), /unsent/u)
  assert.equal(existsSync(target), false)
  db.exec(`DELETE FROM pending_writes; INSERT INTO block_deletes VALUES('{"state":"held"}')`)
  await assert.rejects(copy(), /unsent/u)
  db.exec('DELETE FROM block_deletes')
  writeFileSync(
    path.join(source, 'window-state.json'),
    JSON.stringify({ bounds: { x: 1, y: 2, width: 900, height: 700 }, maximized: false }),
  )
  await assert.rejects(
    transferProfile(source, target, prefs, () => {
      throw new Error('locked')
    }),
    (error) => {
      assert.match(transferMessage(error), /Allow Keychain access/u)
      assert.doesNotMatch(transferMessage(error), /locked/u)
      return true
    },
  )
  assert.equal(existsSync(target), false)
  await assert.rejects(
    transferProfile(source, target, prefs, async () => {
      throw Object.assign(new Error('private data'), { code: 'ENOSPC' })
    }),
    (error) => {
      assert.match(transferMessage(error), /Free up disk space/u)
      assert.doesNotMatch(transferMessage(error), /private data/u)
      return true
    },
  )
  assert.equal(existsSync(target), false)
  writeFileSync(path.join(source, 'blocks.json'), '[')
  await assert.rejects(copy())
  assert.equal(existsSync(target), false)
  writeFileSync(path.join(source, 'blocks.json'), JSON.stringify([block]))
  await assert.rejects(
    transferProfile(
      source,
      target,
      prefs,
      async () => 'sealed',
      () => {
        throw new Error('interrupted before activation')
      },
    ),
    /interrupted/u,
  )
  assert.deepEqual(readdirSync(root), ['old'])
  await copy()
  const transferred = new DatabaseSync(path.join(target, 'events.db'))
  t.onTestFinished(() => transferred.close())
  assert.equal(transferred.prepare('SELECT id FROM events').get().id, 1)
  assert.equal(/** @type {{main:{width:number}}} */ (JSON.parse(read('.window-state.json'))).main.width, 900)
  assert.equal(transferred.prepare('SELECT secret_url FROM feeds').get().secret_url, 'new:link')
  assert.equal(db.prepare('SELECT secret_url FROM feeds').get().secret_url, 'link')
  assert.deepEqual(JSON.parse(read('blocks.json')), [block])
  assert.deepEqual(JSON.parse(read('accounts.json')), [{ ...account, secret: 'new:account' }])
  assert.deepEqual(JSON.parse(read('google-client.json')), { secret: 'new:client' })
  assert.deepEqual(JSON.parse(read('window-import.json')), { ...prefs, settings: JSON.stringify(settings) })
  assert.equal(prefs.settings, JSON.stringify({ ...settings, openAtLogin: true }))
  await assert.rejects(copy(), (error) => {
    assert.match(transferMessage(error), /Next profile already exists/u)
    return true
  })
})
