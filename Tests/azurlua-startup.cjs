'use strict'
// Exercise the real renderer and IPC in a hidden, isolated copy of the app.
const fs = require('node:fs')
const {resolve,join} = require('node:path')
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')

if (!process.versions.electron) {
  const base = resolve(__dirname,'..')
  fs.mkdirSync(join(base,'obj'),{recursive:true})
  const root = fs.mkdtempSync(join(base,'obj/startup-'))
  console.log(root)
  const desktop = join(root,'Desktop')
  execFileSync('powershell.exe',['-NoProfile','-Command',
    'Copy-Item -LiteralPath Desktop -Destination $env:TEST_DESKTOP -Recurse -ErrorAction Stop'],
    {cwd:base,windowsHide:true,env:{...process.env,TEST_DESKTOP:desktop}})
  const main = join(desktop,'resources/app/out/main/index.cjs')
  const source = fs.readFileSync(main,'utf8')
  const show = 'a.once("ready-to-show",()=>a.show())'
  assert.ok(source.includes(show))
  fs.writeFileSync(main,'require('+JSON.stringify(__filename)+');\n'+source.replace(show,'a.once("ready-to-show",()=>{})'))
  const game = join(root,'game/AzurPromilia.exe')
  fs.mkdirSync(join(root,'game'))
  fs.writeFileSync(game,'fixture')
  fs.writeFileSync(join(root,'game/GameAssembly.dll'),'fixture')
  fs.mkdirSync(join(root,'data/settings'),{recursive:true})
  fs.writeFileSync(join(root,'data/settings/desktop.json'),JSON.stringify({tray:false,hotkey:''}))
  fs.writeFileSync(join(root,'data/settings/config.json'),JSON.stringify({
    schemaVersion:1,lang:'zh',gameExe:game,games:{[join(root,'game').toLowerCase()]:{frameSource:'none'}}
  }))
  for (const scenario of ['missing','installed']) {
    if (scenario==='installed') {
      const lua = join(root,'data/AzurLua')
      fs.writeFileSync(join(root,'game/xinput1_4.dll'),'fixture')
      fs.writeFileSync(join(root,'game/azurlua-bootstrap.ini'),
        '\ufeff[Loader]\r\nEnabled=1\r\nGame='+game+'\r\nLibrary='+join(lua,'AzurLuaHost.0.2.2.dll')+'\r\nLogDirectory='+join(lua,'logs')+'\r\n','utf16le')
    }
    execFileSync(join(desktop,'AzurModToolbox.exe'),[],{cwd:desktop,windowsHide:true,timeout:32000,
      env:{...process.env,AZURMOD_HOME:root,LOCALAPPDATA:root,APPDATA:root,LUA_SCENARIO:scenario}})
    const report = JSON.parse(fs.readFileSync(join(root,scenario+'.json'),'utf8'))
    assert.ok(!report.error,JSON.stringify(report))
    console.log(scenario,report)
  }
} else {
  const {app,dialog} = require('electron')
  const root=process.env.AZURMOD_HOME, scenario=process.env.LUA_SCENARIO
  app.setPath('appData',root)
  const save = info => fs.writeFileSync(join(root,scenario+'.json'),JSON.stringify(info))
  dialog.showErrorBox=(title,detail)=>{save({error:title+' '+detail});app.exit(0)}
  app.once('browser-window-created',(_,win)=>{
    const wc=win.webContents, wait=ms=>new Promise(done=>setTimeout(done,ms))
    wc.setBackgroundThrottling(false)
    wc.session.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*']},(_,done)=>done({cancel:true}))
    wc.once('did-finish-load',async()=>{
      try {
        const read=()=>wc.executeJavaScript(`(()=>{
          const card=document.querySelector('.az-install-notice')
          const button=card?.querySelector('button.primary')
          return {settings:!!document.querySelector('.az-settings'),notice:card?.innerText,
             action:button?.innerText,visible:!!button && button.getBoundingClientRect().bottom<=innerHeight,
             overflow:card && card.scrollWidth>card.clientWidth,body:document.body.innerText.slice(0,270)}
        })()`)
        await wait(3200)
        let result=await read()
        if(scenario==='missing'){
          for(let i=0;i<55 && !result.action;i++){await wait(125);result=await read()}
          assert.ok(result.settings && result.visible && !result.overflow,JSON.stringify(result))
          assert.equal(result.action,'安装 AzurLua')
          assert.ok(!fs.existsSync(join(root,'game/azurlua-bootstrap.ini')))
          await wc.executeJavaScript("document.querySelector('.az-install-notice .flat').click()")
          await wait(200)
          assert.equal((await read()).action,'安装 AzurLua')
        }else{
          assert.ok(result.body && !result.settings && !result.notice,JSON.stringify(result))
        }
        const png = await wc.capturePage()
        fs.writeFileSync(join(root,scenario+'.png'),png.toPNG())
        delete result.body
        save(result)
      }catch(error){save({error:error.message})}
      app.exit(0)
    })
  })
}
