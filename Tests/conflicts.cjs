'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {join, resolve} = require('node:path')
const {execFileSync} = require('node:child_process')
const {controls} = require('../Desktop/resources/app/out/main/conflicts.cjs')

const base = resolve(__dirname,'..')
fs.mkdirSync(join(base,'obj'),{recursive:true})
const root = fs.mkdtempSync(join(base,'obj/conflicts-'))
function write(file, text) {
  fs.mkdirSync(join(root,file,'..'),{recursive:true})
  fs.writeFileSync(join(root,file), text)
}
async function skins() {
  const mods = ['A','B','C','D'].map(id=>({id,name:id,enabled:true}))
  const calls = [], warnings = []
  const ini = (hash,index)=>'[TextureOverrideTest]\nhash='+hash+'\nmatch_first_index='+index+'\n'
  write('A/mod.ini',ini('12345678',0))
  write('B/mod.ini',ini('12345678',0)+ini('87654321',3))
  write('C/mod.ini',ini('87654321',3))
  write('D/mod.ini',ini('12345678',7))
  const scan = async()=>mods
  const manager = {
    loader:{modsDir:root},status:async()=>({mods}),currentModId:async id=>id,
    async setEnabled(id,on) {
      calls.push([id,on])
      mods.find(m=>m.id===id).enabled=on
      return {id,enabled:on}
    }
  }
  const actions = controls(manager,scan,async dir=>[join(dir,'mod.ini')],message=>warnings.push(message))
  await actions.status(['B'])
  await actions.status()
  assert.equal(warnings.length,1)
  assert.match(warnings[0],/12345678/)
  assert.match(warnings[0],/87654321/)
  assert.doesNotMatch(warnings[0],/「D」/)
  await actions.check()
  assert.equal(calls.length,0)
  assert.ok(mods.every(m=>m.enabled))
  await actions.toggle('B',false)
  assert.equal(warnings.at(-1),'')
  await Promise.all([actions.toggle('B',true),actions.status(),actions.check()])
  assert.deepEqual(calls,[['B',false],['B',true]])
  assert.ok(mods.every(m=>m.enabled))
  console.log('PASS - overlapping skins, distinct selectors, repeat checks and manual toggles')
}
function lua() {
  const runner=join(base,'Desktop/bridge/LuaBridge.exe')
  write('settings.json',JSON.stringify({Enabled:{}}))
  write('runtime/bootstrap.lua','')
  const mod=(id,depends='')=>{
    write('mods/'+id+'/mod.ini','[mod]\napi=azlua1\nname='+id+'\nid='+id+'\nversion=1.0.0\nentry=main.lua\nenabled=false\ndepends='+depends+'\n')
    write('mods/'+id+'/main.lua','')
  }
  mod('base')
  mod('child','base')
  mod('solo')
  mod('cycle.a','cycle.b')
  mod('cycle.b','cycle.a')
  const request=(action,id,enabled)=>{
    const input=JSON.stringify({root,action,id,enabled,portable:true})+'\n'
    const result=JSON.parse(execFileSync(runner,[],{input,encoding:'utf8',windowsHide:true}))
    assert.ok(result.ok,result.error)
    return result.value
  }
  const selected=()=>request('scan').mods.filter(m=>m.Enabled).map(m=>m.Id).sort()
  request('scan')
  request('toggle','child',true)
  assert.deepEqual(selected(),['child'])
  assert.match(request('scan').messages.join(' '),/child.*base/)
  assert.match(request('launchInfo').dependencyWarning,/base/)
  request('toggle','base',true)
  request('toggle','solo',true)
  assert.equal(request('prepareLaunch').dependencyWarning,'')
  request('toggle','base',false)
  assert.deepEqual(selected(),['child','solo'])
  assert.match(request('reload','child'),/未执行重载/)
  assert.match(request('reload','solo'),/运行时未连接/)
  assert.deepEqual(request('prepareLaunch').active.sort(),['child','solo'])
  request('toggle','base',true)
  request('toggle','cycle.a',true)
  request('toggle','cycle.b',true)
  assert.match(request('prepareLaunch').dependencyWarning,/循环依赖/)
  assert.deepEqual(selected(),['base','child','cycle.a','cycle.b','solo'])
  const switches=fs.readFileSync(join(root,'enabled.ini'),'utf16le')
  assert.match(switches,/cycle\.a=1/)
  assert.match(switches,/cycle\.b=1/)
  request('toggle','cycle.a',false)
  request('toggle','cycle.b',false)
  assert.equal(request('launchInfo').dependencyWarning,'')
  console.log('PASS - missing/disabled/circular dependencies, reload, launch and persisted choices')
}
skins().then(lua).catch(error=>{console.error(error);process.exitCode=1})
