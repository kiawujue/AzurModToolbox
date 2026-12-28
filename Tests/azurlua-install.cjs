'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const {join,resolve} = require('node:path')
const bin = resolve(__dirname,'../Desktop')
const main = join(bin,'resources/app/out/main')
const setup = require(join(main,'azurlua-install.cjs'))
const portable = require(join(main,'portable.cjs'))
const {host,hashes} = require(join(main,'association.cjs'))
const template = join(bin,'bridge/runtime-template')

function fixture() {
  const obj = resolve(__dirname,'../obj')
  fs.mkdirSync(obj,{recursive:true})
  const home = fs.mkdtempSync(join(obj,'lua-setup-'))
  const root = join(home,'data/AzurLua')
  const folder = join(home,'client')
  const game = join(folder,'AzurPromilia.exe')
  fs.mkdirSync(folder)
  fs.writeFileSync(game,'fixture')
  fs.writeFileSync(join(folder,'GameAssembly.dll'),'fixture')
  const ini = join(folder,'azurlua-bootstrap.ini')
  const entry = join(folder,'xinput1_4.dll')
  fs.mkdirSync(join(root,'runtime'),{recursive:true})
  for (const f of Object.keys(hashes)) fs.copyFileSync(join(template,f),join(root,f))
  fs.writeFileSync(join(root,'settings.json'), JSON.stringify({Game:game}))
  const inspect = () => setup.inspect(game,root)
  function installed(enabled=1,dir=root) {
    fs.writeFileSync(entry,'fixture')
    fs.writeFileSync(ini,'\ufeff[Loader]\r\nEnabled='+enabled+'\r\nGame='+game+'\r\nLibrary='+join(dir,host)+'\r\nLogDirectory='+join(dir,'logs')+'\r\n','utf16le')
  }
  return {root,game,bin,entry,ini,inspect,installed,idle:async()=>{},confirm:async()=>true,
    run:async()=>{throw Error('unexpected installation')}}
}

test('new portable directory does not count as an installed client',()=>{
  const f = fixture()
  assert.equal(setup.inspect('',f.root).state,'choose')
  assert.equal(f.inspect().state,'missing')
  assert.equal(f.inspect().guide,true)
  assert.equal(f.inspect().canInstall,true)
  assert.ok(fs.existsSync(setup.verifySetup(bin,f.root)))
  f.installed()
  assert.equal(f.inspect().state,'ready')
  fs.writeFileSync(join(f.root,'status.json'),'{"runtime":"failed"}')
  assert.equal(f.inspect().guide,false)
  f.installed(0)
  assert.equal(f.inspect().state,'disabled')
  assert.equal(f.inspect().guide,false)
  assert.equal(setup.inspect(f.game,join(f.root,'other')).state,'external')
})

test('no replacement of foreign files or damaged configuration',async()=>{
  const f = fixture()
  fs.writeFileSync(f.entry,'foreign')
  assert.equal(f.inspect().state,'conflict')
  await assert.rejects(setup.install(f),/保留/)
  fs.writeFileSync(f.ini,'broken')
  assert.equal(f.inspect().canInstall,false)
  assert.equal(fs.readFileSync(f.entry,'utf8'),'foreign')
  f.installed()
  fs.unlinkSync(f.entry)
  assert.equal(f.inspect().state,'repair')
  fs.writeFileSync(join(f.root,host),'custom')
  portable.upgradeHost(join(f.root,host),template,assert.fail)
  assert.equal(fs.readFileSync(join(f.root,host),'utf8'),'custom')
  await assert.rejects(setup.install(f),/不同版本/)
})

test('cancellation, busy game and changes during confirmation prevent setup',async()=>{
  const f = fixture()
  assert.equal(await setup.install({...f,confirm:async()=>false}),false)
  await assert.rejects(setup.install({...f,idle:async()=>{throw Error('busy')}}),/busy/)
  await assert.rejects(setup.install({...f,confirm:async()=>{f.installed();return true}}),/已安装/)
})

test('post-install check requires the selected game and expected runtime',async()=>{
  const f = fixture()
  await assert.rejects(setup.install({...f,run:async()=>1}),/未完成/)
  await assert.rejects(setup.install({...f,run:async()=>0}),/复查未通过/)
  let checks=0
  const installed=await setup.install({...f,idle:async()=>{checks++},run:async(file,args)=>{
    assert.equal(file,setup.verifySetup(bin,f.root))
    assert.deepEqual(args,['--game-exe',f.game,'--install-root',f.root,'--no-shortcut','--no-launch'])
    f.installed()
    return 0
  }})
  assert.equal(installed,true)
  assert.equal(checks,2)
  assert.equal(f.inspect().guide,false)
})
