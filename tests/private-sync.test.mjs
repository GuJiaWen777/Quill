// Explicit opt-in only. Use a fresh random branch, two empty profiles, synthetic data.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { session } from './library-session.mjs'

const remote = process.env.QUILL_TEST_PRIVATE_REPO
test('Quill private GitHub round trip', {skip: !remote, timeout: 280000}, async t => {
  assert.match(remote, /^[a-z0-9_-]+\/[a-z0-9_.-]+$/i)
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quill-sync-'))
  const name = 'verify-' + randomUUID()
  const ref = 'refs/heads/quill/' + name
  const url = 'https://github.com/' + remote + '.git'
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true,
    env: {...process.env, GCM_INTERACTIVE: 'never', GIT_TERMINAL_PROMPT: '0'} }).trim()
  git('init', '-q')
  const read = () => git('ls-remote', url, ref).split(/\s/)[0]
  const framework = device => [{ id:'demo', name:'Demo', path:path.join(root,device,'skills'), builtIn:false }]
  let head
  t.after(async () => {
    if (head) {
      const found = read()
      if (found) {
        assert.equal(found, head, 'Remote changed independently. Refusing to delete it.')
        git('push', '--force-with-lease=' + ref + ':' + head, url, ':' + ref)
      }
      assert.equal(read(), '')
      console.log('Removed and verified', ref)
    }
    await fs.rm(root, {recursive:true,force:true,maxRetries:20,retryDelay:200})
  })
  assert.match(git('ls-remote',url,'HEAD'),/^[0-9a-f]{40}\s+HEAD$/, 'Use an initialized private repository')
  assert.equal(read(), '')
  console.log('Fresh branch', ref)
  const md = '---\nname: synthetic\n---\nQuill integration test ' + name
  const binary = Buffer.from([0, 255, 42, 0, 99])
  const src = path.join(framework('A')[0].path,'synthetic')
  await fs.mkdir(src,{recursive:true})
  await fs.writeFile(path.join(src,'SKILL.md'), md)
  await fs.writeFile(path.join(src,'样例.bin'), binary)
  await session(path.join(root,'A'),framework('A'),async run => {
    await run('create',{name})
    const snapshot = await run('save',{keys:['demo:synthetic'],message:'Quill synthetic round trip'})
    assert.deepEqual(Object.keys(snapshot.saved), ['demo:synthetic'])
    const result = await run('connect',{remote})
    assert.ok(!result.branches.includes(name))
    head = snapshot.history[0].id
    await run('push',{remote})
    assert.equal(read(),head)
    console.log('Pushed',head)
  })
  await session(path.join(root,'B'),framework('B'),async run => {
    const connected = await run('connect',{remote})
    assert.ok(connected.branches.includes(name))
    const pulled = await run('pull',{remote,name})
    assert.equal(pulled.history[0].id,head)
    assert.deepEqual(pulled.live,{})
    const result = await run('restore',{id:head,targets:[{key:'demo:synthetic',frameworkId:'demo',expected:null}]})
    assert.deepEqual(result.result,{installed:['demo:synthetic'],failed:[]})
    const dst = path.join(framework('B')[0].path,'synthetic')
    assert.equal(await fs.readFile(path.join(dst,'SKILL.md'),'utf8'),md)
    assert.deepEqual(await fs.readFile(path.join(dst,'样例.bin')),binary)
    console.log('Pulled and restored UTF-8 and binary data')
  })
})
