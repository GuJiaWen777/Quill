// Opt in to the manifest integration check with a local repository path.
// The original checkout is only read. Every installed path is inside the sandbox.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { session } from './library-session.mjs'

const source = process.env.QUILL_TEST_MIGRATION_ROOT
const ids = { codex: 'codex-local', agents: 'codex', claude: 'claude-code', cursor:'cursor', hermes:'hermes', openclaw:'openclaw' }

async function scratch(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quill-import-'))
  t.after(() => fs.rm(dir,{recursive:true,force:true,maxRetries:25,retryDelay:200}))
  return dir
}

test('import UI previews ordinary folders, rejects stale previews, and creates only the selected items', {timeout:90000},async t=>{
  const root=await scratch(t)
  const src=path.join(root,'ordinary')
  for (const skill of ['first','第二项']) {
    const dir=path.join(src,'skills',skill)
    await fs.mkdir(dir,{recursive:true})
    await fs.writeFile(path.join(dir,'SKILL.md'),skill)
  }
  const install=path.join(root,'install')
  await session(path.join(root,'client'),[{id:'custom',name:'Custom',path:install,builtIn:false}],async (run,page)=>{
    page.setDefaultTimeout(20000)
    await page.getByRole('button',{name:'导入仓库'}).click()
    const modal=page.getByRole('dialog',{name:'从已有仓库导入'})
    await modal.getByLabel('本地仓库目录').fill(src)
    await modal.getByRole('button',{name:'校验并预览'}).click()
    await modal.getByLabel('导入 custom:first').uncheck()
    await fs.writeFile(path.join(src,'skills','第二项','SKILL.md'),'changed')
    await modal.getByText('导入所选（1）').click()
    await modal.getByText(/仓库内容已变化/).waitFor()
    await modal.getByLabel('本地仓库目录').fill(src+path.sep)
    await modal.getByRole('button',{name:'校验并预览'}).click()
    await modal.getByLabel('导入 custom:first').uncheck()
    await modal.getByText('导入所选（1）').click()
    await page.getByText(/已向独立方案/).waitFor()
    const initial=await run('status')
    assert.equal(initial.active,'默认')
    await page.getByRole('button',{name:'切换到「导入方案」查看历史'}).click()
    await page.getByRole('button',{name:'预览恢复'}).waitFor()
    const imported=await run('status')
    assert.equal(imported.active,'导入方案')
    assert.deepEqual(Object.keys(imported.saved),['custom:第二项'])
    assert.equal(imported.auto,false)
    assert.equal(imported.remote,'')
    await assert.rejects(fs.stat(install),{code:'ENOENT'})
  })
})

async function fingerprint(dir) {
  const hash=createHash('sha256')
  const files=(await fs.readdir(dir,{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
    .map(f=>path.relative(dir,path.join(f.parentPath,f.name)).replaceAll('\\','/')).sort()
  for (const relative of files) {
    let data=await fs.readFile(path.join(dir,relative))
    if (!data.includes(0)) {
      const text=data.toString('latin1').replaceAll('\r\n','\n')
        .replaceAll(Buffer.from(os.homedir().replaceAll('\\','/')).toString('latin1'),'__SKILL_USER_HOME__')
      data=Buffer.from(text,'latin1')
    }
    hash.update(relative).update('\0').update(createHash('sha256').update(data).digest())
  }
  return hash.digest('hex')
}

test('format 2 migration and full offline recovery', {skip:!source,timeout:360000},async t=>{
  const root=await scratch(t)
  const json=async file=>JSON.parse(await fs.readFile(path.join(source,'manifests',file),'utf8'))
  const {skills}=await json('external.json')
  const auto=await fs.readdir(path.join(source,'manifests','auto')).catch(()=>[])
  for (const file of auto.filter(f=>f.endsWith('.json'))) skills[file.slice(0,-5)]=await json('auto/'+file)
  const personal=(await fs.readdir(path.join(source,'skills'),{withFileTypes:true})).filter(d=>d.isDirectory())
  const clients=Object.keys(ids)
  const frameworks=prefix=>clients.map(c=>({id:ids[c],name:c,path:path.join(root,prefix,'.'+c,'skills'),builtIn:false}))
  const expect=new Map()
  for (const [name,record] of Object.entries(skills)) {
    assert.equal(path.basename(name),name)
    assert.ok(!['.','..'].includes(name))
    for (const [client,digest] of Object.entries(record.installs)) {
      assert.ok(clients.includes(client))
      expect.set(ids[client]+':'+name,digest)
      if (record.git) {
        const installed=path.join(os.homedir(),'.'+client,'skills',name)
        const dest=path.join(root,'before','.'+client,'skills',name)
        await fs.cp(installed,dest,{recursive:true,filter:async f=>!['.git','node_modules','__pycache__'].includes(path.basename(f)) &&
          !(await fs.lstat(f)).isSymbolicLink()})
        await fs.mkdir(path.join(dest,'.git'))
      }
    }
  }
  for(const d of personal) expect.set(ids.codex+':'+d.name,await fingerprint(path.join(source,'skills',d.name)))
  const app=path.join(root,'app')
  const input={path:path.resolve(source),personal:ids.codex}
  const name='Migration'
  await session(app,frameworks('before'),async run=>{
    const {migration:m}=await run('importPreview',input)
    console.log('Preview',Object.keys(m.entries).length,'entries;',Object.values(m.entries).filter(e=>e.binding).length,'upstreams;',
      Object.values(m.entries).filter(e=>e.origin?.linkedTo).length,'links;',Object.values(m.entries).filter(e=>e.origin?.templates.length).length,'portable;',
      'groups',Object.entries(m.groups).map(([n,v])=>[n,v.length]),'warnings',m.warnings)
    assert.ok(m.warnings.every(w=>w.includes("previous")))
    assert.deepEqual(Object.keys(m.entries).sort(),[...expect.keys()].sort())
    const state=await run('importApply',{...input,name,keys:Object.keys(m.entries),token:m.token})
    assert.equal(state.active,'默认')
    assert.equal(state.history.length,0)
    assert.equal(state.remote,'')
  })
  await session(app,frameworks('after'),async run=>{
    const state=await run('switch',{name})
    assert.equal(state.remote,'')
    assert.equal(state.auto,false)
    assert.deepEqual(state.live,{})
    const targets=Object.entries(state.saved).map(([key,e])=>({key,frameworkId:e.frameworkId,expected:null}))
    const restored=await run('restore',{id:state.history[0].id,targets})
    assert.deepEqual(restored.result.failed,[])
    assert.equal(restored.result.installed.length,expect.size)
    for (const [key,digest] of expect) {
      const {frameworkId,dirName}=state.saved[key]
      const dir=path.join(frameworks('after').find(f=>f.id===frameworkId).path,dirName)
      assert.equal(await fingerprint(dir),digest,key)
    }
    console.log('Independently verified',expect.size,'restored entry fingerprints')
    for(const [k,e] of Object.entries(restored.saved)) assert.equal(restored.live[k].hash,e.hash,k)
    const saved=await run('save',{keys:[...expect.keys()],message:'After restore'})
    assert.equal(saved.history.length,1,'a clean restore must not create a spurious version')
  })
})
