const fs = require('fs'), path=require('path'), {join}=path,assert=require('node:assert/strict')
const {execFileSync}=require('child_process')
if (!process.versions.electron) {
  const base=path.resolve(__dirname,'..')
  fs.mkdirSync(join(base,'obj'),{recursive:true})
  const root=fs.mkdtempSync(join(base,'obj/test-'))
  console.log(root)
  const desktop=join(root,'Desktop')
  execFileSync('powershell.exe',['-NoProfile','-Command','Copy-Item -LiteralPath Desktop -Destination '+JSON.stringify(desktop.split(path.sep).join('/'))+' -Recurse'],{cwd:base,windowsHide:true})
  const main=join(desktop,'resources/app/out/main/index.cjs')
  const source=fs.readFileSync(main,'utf8')
  const live='get live(){return this.deps.live??rf}'
  assert.ok(source.includes(live))
  fs.writeFileSync(main,'require('+JSON.stringify(__filename)+');\n'+source.replace(live,'get live(){return {available:async()=>false,offlineReason:()=>null,trySoftToggle:async()=>"offline"}}').replace('a.once("ready-to-show",()=>a.show())','a.once("ready-to-show",()=>a.showInactive())'))
  function write(name,txt){const file=join(root,name); fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,txt)}
  write('data/settings/desktop.json','{"tray":false,"hotkey":""}')
  write('夏日套装/外层/里面/mod.ini','[TextureOverrideTest]\nhash = 11112222\n')
  write('皮肤/外层/子目录/mod.ini','[TextureOverridePack]\nhash = 33334444\n')
  write('皮肤/说明.txt','说明')
  write('Lua/包/mod.ini','[mod]\napi=azlua1\nid=sample.sky\nname=Sky\nentry=main.lua\nenabled=false\n')
  write('Lua/包/main.lua','')
  write('mods/lua mods/child/mod.ini','[mod]\napi=azlua1\nid=test.child\nname=Test child\nentry=main.lua\nenabled=true\ndepends=test.missing\n')
  write('mods/lua mods/child/main.lua','')
  write('mods/skin mods/.gitkeep','')
  for(const [name,folder] of [['mods/skin mods/本地皮肤.zip','皮肤'],['Lua.zip','Lua']])
    execFileSync(join(desktop,'resources/archiver/7z.exe'), ['a','-tzip',name,folder], {cwd:root,windowsHide:true})
  execFileSync(join(desktop,'AzurModToolbox.exe'),[],{cwd:desktop,env:{...process.env,AZURMOD_HOME:root,LOCALAPPDATA:root,APPDATA:root},timeout:55000,windowsHide:true,stdio:'inherit'})
  console.log(fs.readFileSync(join(root,'success.txt'),'utf8'))
} else {
  const {app}=require('electron'),root=process.env.AZURMOD_HOME
  app.setPath('appData',root)
  app.once('browser-window-created',(_,win)=>{
    const wc=win.webContents,wait=ms=>new Promise(res=>setTimeout(res,ms))
    wc.setBackgroundThrottling(false)
    wc.on('console-message',(_,d)=>{ if(d.level==='error') console.log(d.message.slice(0,260)) })
    wc.once('did-finish-load',async()=>{
      const run=code=>wc.executeJavaScript(code)
      try {
        await wait(7500)
        const report=async()=>console.log((await run('document.body.innerText')).slice(-380))
        await report()
        await run('Array.from(document.querySelectorAll(".az-library-head button")).find(b=>b.innerText==="重载皮肤").click()')
        for(let i=0;i<80;i++){await wait(200);if(/尚未运行|未连接到皮肤|确认重载/.test(await run("document.body.innerText")))break}
        await report()
        assert.match(await run('document.body.innerText'),/尚未运行|未连接到皮肤|确认重载/)
        for(const [name,category] of [['夏日套装','源千代'],['mods/skin mods/本地皮肤.zip',''],['夏日套装','']]){
          const res=await run('window.toolbox.modInstall(['+JSON.stringify(join(root,name))+'],'+JSON.stringify(category)+',[])')
          assert.ok(res.ok,JSON.stringify(res.error))
          const item=res.value.results[0]
          console.log(item)
          assert.ok(item.id && !/[\\/]/.test(item.id))
          assert.ok(fs.existsSync(join(root,'mods/skin mods',item.id,'mod.ini')))
          const mod=res.value.status.mods.find(m=>m.id===item.id || m.name===item.id)
          assert.ok(mod)
          if(category) assert.equal(mod.skinCharacter,category)
        }
        const skinRoot=join(root,'mods/skin mods')
        const bothEnabled=async()=>{
          const state=await run('window.toolbox.modStatus()')
          assert.ok(state.ok)
          assert.equal(state.value.mods.filter(m=>m.enabled).length,3)
          for (const name of ['夏日套装','夏日套装 (2)']) assert.ok(fs.existsSync(join(skinRoot,name,'mod.ini')))
          assert.ok(!fs.readdirSync(skinRoot).some(name=>/^DISABLED/i.test(name)))
        }
        await bothEnabled()
        await wait(200)
        const warning=await run('document.querySelector(".az-conflict")?.innerText')
        assert.match(warning,/皮肤冲突提示/)
        assert.match(warning,/11112222/)
        assert.doesNotMatch(warning,/已自动停用/)
        const toggle=async(id,on)=>{
          const result=await run('window.toolbox.modSetEnabled('+JSON.stringify(id)+','+on+')')
          assert.ok(result.ok,JSON.stringify(result.error))
          return result.value.id
        }
        const disabled=await toggle('夏日套装',false)
        assert.ok(fs.existsSync(join(skinRoot,'夏日套装 (2)','mod.ini')))
        await toggle(disabled,true)
        await bothEnabled()
        await run('window.toolbox.modReloadSkins()')
        await bothEnabled()
        assert.ok(!fs.existsSync(join(root,'mods/skin mods/未分类')))
        assert.ok(!fs.existsSync(join(root,'mods/skin mods/源千代')))
        const lua=await run('window.azurLua.call("import",{file:'+JSON.stringify(join(root,'Lua.zip'))+'})')
        assert.ok(!lua.error,lua.error)
        assert.ok(fs.existsSync(join(root,'mods/lua mods/sample.sky/mod.ini')))
        await wait(750)
        fs.writeFileSync(join(root,'preview.png'),(await wc.capturePage()).resize({width:1000}).toPNG())
        for(const [tab,selector] of [['Lua Mod 管理','.az-info'],['开始游戏','.az-dependency-warning']]){
          await run('document.querySelector(".nav-item[aria-label=\\"'+tab+'\\"]").click()')
          let warning = ''
          for(let i=0;i<60;i++) {
            await wait(150)
            warning = await run('document.querySelector("'+selector+'")?.innerText || ""')
            if(warning.includes('test.missing'))break
          }
          assert.match(warning,/test\.missing/)
          assert.match(fs.readFileSync(join(root,'data/AzurLua/enabled.ini'),'utf16le'),/test\.child=1/)
        }
        fs.writeFileSync(join(root,'success.txt'),'PASS: skin reload, imports, conflicts, manual toggles, Lua ZIP, dependency warnings on Lua and launch pages')
        app.exit(0)
      }catch(err){console.error(err.stack);app.exit(1)}
    })
  })
}




