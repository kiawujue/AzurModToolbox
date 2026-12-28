'use strict'
const { app, dialog, ipcMain, shell, screen, Menu, Tray, globalShortcut, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { spawn, execFile } = require('node:child_process')
const { createInterface } = require('node:readline')
const { join } = path
const bin = path.dirname(app.getPath('exe'))
const portable = require('./portable.cjs')
const association = require('./association.cjs')
const luaInstall = require('./azurlua-install.cjs')
const layout = process.env.AZURMOD_HOME ? portable.layout(path.resolve(process.env.AZURMOD_HOME)) : null
const fileIn = (dir, file) => !!dir && fs.existsSync(join(dir, file))
const read = (file, fallback = {}) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) ?? fallback }
  catch { return fallback }
}
function save(file, obj) {
  const tmp = file + '.' + process.pid + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2))
  fs.renameSync(tmp, file)
}
function findBeside(name) {
  for (let root = process.env.AZURMOD_HOME || bin; path.dirname(root) !== root; root = path.dirname(root)) {
    if (fileIn(root, name)) return join(root, name)
  }
  return ''
}
exports.moduleDirectory = () => join(process.env.LOCALAPPDATA || data, 'AzurModToolbox/modules')
exports.toolboxLogs = () => join(layout?.logs || data, layout ? 'toolbox' : 'logs')
exports.skinOptions = () => join(layout?.skinConfig || data, 'mods.json')
exports.skinDirectory = root => layout && root === layout.loader ? layout.skins : join(root, 'Mods')
exports.isAppearance = mod => mod?.kind === '3dmigoto' &&
  !/^(功能|功能模组|功能\s*Mod|lua|functions?)$/i.test(mod.characterName?.trim()) &&
  !/^(功能|Lua)\s*[-—·:：]/i.test(mod.name)

exports.pickSkin = async (win, category, manager, status) => {
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', title: '导入皮肤 Mod', message: '导入到皮肤 Mod 根目录', detail:category ? '角色标记为「'+category+'」，不创建角色子目录。' : '每个皮肤使用一个独立的模组文件夹。',
    buttons: ['选择文件夹', '选择压缩包', '取消'], defaultId: 0, cancelId: 2
  })
  if (response === 2) return null
  const pick = await dialog.showOpenDialog(win, response === 0 ? {
    title: '选择皮肤文件夹', properties: ['openDirectory']
  } : {
    title: '选择皮肤包', properties: ['openFile'],
    filters: [{ name: 'ZIP / 7Z / RAR / 模序自解压包', extensions: ['zip', '7z', 'rar', 'exe'] }]
  })
  if (pick.canceled) return null
  const [item] = await manager.install([{ source: pick.filePaths[0], category }], [])
  if (item.error) throw Error(item.error.zh)
  return status([item.id])
}
const isRuntime = dir => fileIn(dir, 'settings.json') && fileIn(dir, 'runtime/bootstrap.lua')
let pref, prefFile, data, tray, quitting = false, registered = '', hotkeyError = ''
const luaMods = () => layout && pref.root === layout.lua ? layout.scripts : pref.root && join(pref.root, 'mods')
const state = () => ({ ...pref, registered, hotkeyError, modsPath: luaMods(), localRoot: layout?.lua })
let luaWatcher, changeTimer, installingLua = false
function syncLua(win, notify) {
  if (win.isDestroyed()) return
  if (pending || installingLua) {
    clearTimeout(changeTimer)
    changeTimer = setTimeout(() => syncLua(win, notify), 400)
    return
  }
  const changed = () => {
    if (notify && !win.isDestroyed()) win.webContents.send('azur:navigate', 'local-mods')
  }
  if (!layout || pref.root !== layout.lua) return changed()
  // Seed the runtime INI even if the user launches from the skin tab.
  const task = bridge({ action:'sync', root:pref.root, portable:true })
  pending.done = task.catch(error => console.warn(error.message)).then(changed)
}
function watchLua(win) {
  luaWatcher?.close()
  clearTimeout(changeTimer)
  const folder = luaMods()
  if (!folder || !fs.existsSync(folder)) return
  try {
    const observer = fs.watch(folder, { recursive:true }, (event,file) => {
      if (event !== 'rename' && file && !/\.(ini|lua|zip|json)$/i.test(file)) return
      clearTimeout(changeTimer)
      changeTimer = setTimeout(() => syncLua(win, true), 450)
    })
    observer.on('error', () => { observer.close(); if (observer === luaWatcher) luaWatcher = null })
    luaWatcher = observer
  } catch { luaWatcher = null }
}
exports.skinArchives = async dir => (await fs.promises.readdir(dir, {withFileTypes:true}).catch(()=>[]))
  .filter(e=>e.isFile() && /\.(zip|rar|7z|exe)$/i.test(e.name)).map(e=>join(dir,e.name))
exports.prepare = () => {
  data = layout ? join(layout.home, 'data/settings') : join(app.getPath('appData'), 'AzurModToolbox')
  fs.mkdirSync(data, { recursive: true })
  app.setPath('userData', data)
  const cache = layout ? join(process.env.LOCALAPPDATA, 'AzurModToolbox', 'browser',
    require('node:crypto').createHash('sha256').update(layout.home.toLowerCase()).digest('hex').slice(0,16)) : data
  fs.mkdirSync(cache, { recursive:true })
  app.setPath('sessionData', cache)
}
exports.windowSize = () => {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  return {
    width: Math.min(width, 1280), height: Math.min(height, 800),
    minWidth: Math.min(width, 1040), minHeight: Math.min(height, 650)
  }
}
exports.initialize = () => {
  const frameData = join(app.getPath('appData'), 'AzurFrameToolbox')
  const local = read(join(process.env.LOCALAPPDATA || data, 'AzurModToolbox/settings.json'))
  const frame = findBeside('AzurFrameToolbox')
  const lua = findBeside('AzurLuaModLoader')
  prefFile = join(data, 'desktop.json')
  pref = { tray: true, hotkey: 'Insert', ...read(prefFile) }
  if (layout) {
    const original = lua ? read(join(lua, 'settings.json')) : {}
    const configFile = join(data, 'config.json')
    const config = read(configFile, read(join(frameData, 'config.json')))
    try {
      portable.initialize(layout, join(bin, 'bridge/runtime-template'), config.gameExe || original.Game,
        config.games?.[path.dirname(config.gameExe || '').toLowerCase()]?.launcherExe || original.Launcher,
        detail => dialog.showMessageBoxSync({ type:'warning', message:'请检查工具箱运行目录', detail }))
    } catch (ex) {
      const hint = ex.code === 'EBUSY' ? '\n请先退出游戏和其他管理器后重试。' :
        ['EPERM','EACCES','ENOTSUP'].includes(ex.code) ? '\n请检查目录写入权限，并使用支持目录联接的本地 NTFS 磁盘。' : ''
      dialog.showErrorBox('无法初始化 Mod 文件夹', ex.message + hint)
      app.exit(1)
      throw ex
    }
    if (!pref.externalLua || !isRuntime(pref.root)) pref.root = layout.lua
    if (fileIn(data, 'config.json') && (!pref.loader || config.modLoaderDir === pref.loader)) {
      config.modLoaderDir = layout.loader
      save(configFile, config)
    }
    pref.loader = layout.loader
    save(prefFile, pref)
  }
  const installed = lua && read(join(lua, 'install-manifest.json')).install_root
  if (!pref.root || !isRuntime(pref.root)) {
    pref.root = [local.LuaRuntimeDirectory, installed, lua].find(isRuntime) || pref.root || ''
    save(prefFile, pref)
  }
  if (!fileIn(data, 'config.json')) {
    const config = read(join(frameData, 'config.json'))
    const standalone = pref.root ? read(join(pref.root, 'settings.json')) : {}
    const legacySkins = local.SkinModsDirectory
    const loader = [
      legacySkins && path.basename(legacySkins).toLowerCase() === 'mods' && path.dirname(legacySkins),
      config.modLoaderDir,
      frame && join(frame, 'xxmi')
    ].find(dir => fileIn(dir, 'Mods'))
    config.modLoaderDir = layout?.loader || loader || join(process.env.LOCALAPPDATA || data, 'AzurModToolbox/xxmi')
    config.schemaVersion = 1
    config.games ||= {}
    config.lang = 'zh'
    config.gameExe = [local.GameDirectory && join(local.GameDirectory, 'AzurPromilia.exe'),
      config.gameExe, standalone.Game].find(file => file && fs.existsSync(file))
    save(join(data, 'config.json'), config)
    for (const name of ['workshop-cache.json', 'workshop-likes.json', 'workshop-seen.json']) {
      if (fileIn(frameData, name) && !fileIn(data, name)) fs.copyFileSync(join(frameData, name), join(data, name))
    }
    const options = read(join(frameData, 'mods.json')).launch3
    if (options && !fs.existsSync(exports.skinOptions()))
      save(exports.skinOptions(), { launch3: { ...options, kinds: 'all', firstPerson: false } })
  }
}

// Only one request can be outstanding. Reads for the live monitor never queue
// behind a save or a stop receipt.
let child, pending
function bridge(payload) {
  if (pending) throw Error('请先完成当前的 Lua 操作。')
  if (!child) {
    const process = spawn(join(bin, 'bridge/LuaBridge.exe'), [], {
      cwd: join(bin, 'bridge'), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
    })
    child = process
    function failed(error) {
      if (child !== process) return
      child = null
      pending?.reject(error instanceof Error ? error : Error('Lua 服务已关闭，请刷新。'))
      pending = null
    }
    process.once('error', failed)
    process.once('exit', failed)
    process.stdin.on('error', failed)
    createInterface({ input: process.stdout }).on('line', line => {
      if (!pending || child !== process) return
      const task = pending
      pending = null
      try {
        const reply = JSON.parse(line)
        if (reply.ok) task.resolve(reply.value)
        else task.reject(Error(reply.error))
      } catch (error) { task.reject(error) }
    })
  }
  return new Promise((resolve, reject) => {
    pending = { resolve, reject, action: payload.action }
    child.stdin.write(JSON.stringify(payload) + '\n')
  })
}

// The generic 3DMigoto installer accepts an arbitrary INI. Inspect the
// staged content before moving it into any character folder.
exports.checkSkin = async function checkSkin(folder) {
  const entries = await fs.promises.readdir(folder, { withFileTypes: true })
  for (const item of entries) {
    const file = join(folder, item.name)
    if (item.isSymbolicLink()) throw Error('皮肤包中不能包含链接。')
    if (item.isDirectory()) await checkSkin(file)
    if (/\.lua$/i.test(item.name)) throw Error('请将 Lua 模组导入「Lua Mod 管理」。')
    if (/^mod\.ini$/i.test(item.name)) {
      const stream = await fs.promises.open(file, 'r')
      try {
        const buffer = Buffer.alloc(16384)
        await stream.read(buffer)
        if (/^\s*api\s*=\s*azlua1/im.test(buffer.toString()))
          throw Error('请将 Lua 模组导入「Lua Mod 管理」。')
      } finally { await stream.close() }
    }
  }
}

function show(win, target) {
  if (win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.moveTop()
  win.focus()
  if (target) win.webContents.send('azur:navigate', target)
}
function shortcut(win, next) {
  if (next && !/^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Insert|Delete|Home|End|PageUp|PageDown|Space|Tab|Left|Up|Right|Down)$/.test(next))
    throw Error('请按下字母、数字、功能键或导航键。')
  if (registered && registered === next) return
  if (next && !globalShortcut.register(next, () => show(win, 'lua')))
    throw Error(next + ' 已被占用，请退出原管理器托盘或更换快捷键。')
  if (registered) globalShortcut.unregister(registered)
  registered = next
  hotkeyError = ''
}
function configureTray(win) {
  if (tray) { tray.destroy(); tray = null }
  if (!pref.tray) return
  const icon = nativeImage.createFromPath(join(process.resourcesPath, 'icon.png')).resize({ width: 24 })
  tray = new Tray(icon)
  tray.setToolTip('蓝色星原 Mod 管理器')
  tray.on('double-click', () => show(win))
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开管理器', click: () => show(win) },
    { label: 'Lua Mod 管理', click: () => show(win, 'lua') },
    { label: '窗口快捷键', click: () => show(win, 'hotkey') },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() }
  ]))
}
async function tool(win, action) {
  const uninstall = action === 'uninstall'
  const exe = join(pref.root, uninstall ? 'Uninstall.exe' : 'AzurLuaLauncherSetup.exe')
  const manifest = read(join(pref.root, 'install-manifest.json'))
  if (manifest.product !== 'AzurLua.ModManager' || !fs.existsSync(exe)) throw Error('请先选择含安装清单及相应工具的完整 AzurLua 安装目录。')
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning', title: 'AzurLua', buttons: ['取消', '继续'], defaultId: 0, cancelId: 0,
    message: uninstall ? '打开 AzurLua 卸载程序并退出管理器？' : '打开 AzurLua 启动器接入向导？',
    detail: exe + '\n请先退出游戏和官方启动器，确认安装路径及文件来源。'
  })
  if (response !== 1) return
  await new Promise((resolve, reject) => {
    const proc = spawn(exe, uninstall ? [] : ['--configure', pref.root], {
      detached: true, stdio: 'ignore', windowsHide: false, cwd: pref.root
    })
    proc.once('error', reject)
    proc.once('spawn', () => { proc.unref(); resolve() })
  })
  if (uninstall) app.quit()
  return '已打开启动器接入向导。'
}
// The loader's own bridge validates the EXE and installation root before
// accessing the global switch, even when a copied installation is selected.
function globalSwitch(root, enabled) {
  const args = enabled === undefined ? ['state'] : ['global', enabled ? 'on' : 'off']
  return new Promise((resolve, reject) => {
    execFile(join(bin, 'bridge/AzurLuaLauncherBridge.exe'), [root, ...args],
      { windowsHide: true, timeout: 10000, cwd: join(bin, 'bridge') }, (err, output) => {
        try {
          const reply = JSON.parse(output)
          if (!reply.ok) throw Error(reply.error)
          resolve(reply.loadEnabled)
        } catch (error) { reject(output ? error : err || error) }
      })
  })
}
const setupRoot = () => layout?.lua || join(data,'AzurLua')
async function installLua(win, game) {
  const root = setupRoot()
  const idle = async () => {
    const config = read(join(data,'config.json'))
    const selected = config.gameExe || read(join(root,'settings.json')).Game
    if (!luaInstall.same(game,selected)) throw Error('游戏路径已变化，请重新选择游戏后再安装。')
    const launcher = config.games?.[path.dirname(game).toLowerCase()]?.launcherExe || read(join(root,'settings.json')).Launcher
    const names = new Set([path.basename(game).toLowerCase(),path.basename(launcher || 'launcher.exe').toLowerCase()])
    const tasklist = join(process.env.SystemRoot,'System32','tasklist.exe')
    const {stdout} = await require('node:util').promisify(execFile)(tasklist, ['/fo','csv','/nh'],
      {windowsHide:true, timeout:10000, maxBuffer:4*1024*1024})
    if (stdout.split(/\r?\n/).some(row => names.has(row.split('"')[1]?.toLowerCase())))
      throw Error('请先退出游戏和官方启动器，再点击安装。')
  }
  const done = await luaInstall.install({
    bin,root,game,idle,
    confirm: async () => (await dialog.showMessageBox(win, {
      type:'question',title:'安装 AzurLua',buttons:['取消','确认安装'],cancelId:0,defaultId:0,
      message:'为当前游戏安装 AzurLua 0.2.19？',
      detail:'将使用工具箱内置安装程序，在所选游戏目录添加启动入口和配置，并使用下方 Lua 目录。安装会保留已有模组，不修改官方启动器。\n\n游戏\n'+game+'\n\nLua 目录\n'+root
    })).response === 1,
    run: (exe,argv) => new Promise((resolve,reject) => {
      const child = spawn(exe,argv,{cwd:path.dirname(exe),stdio:'ignore'})
      child.once('error',reject)
      child.once('exit',resolve)
    })
  })
  if (done) {
    pref.root = root
    pref.externalLua = false
    save(prefFile,pref)
    watchLua(win)
  }
  return done
}
async function handle(win, action, args) {
  if (action === 'preferences') return state()
  if (action === 'luaInstallation') return luaInstall.inspect(args.game, setupRoot())
  if (installingLua) throw Error('正在安装 AzurLua，请等待安装完成。')
  if (action === 'shortcut') {
    shortcut(win, args.key)
    pref.hotkey = args.key
    pref.tray = !!args.tray
    save(prefFile, pref)
    configureTray(win)
    return state()
  }
  if (pending?.done && action !== 'live') await pending.done
  if (pending) throw Error('正在执行 Lua 操作，请稍候。')
  if (action === 'installLua') {
    installingLua = true
    try { return await installLua(win,args.game) }
    finally { installingLua = false }
  }
  if (action === 'selectRoot') {
    let root = layout?.lua
    if (!args.local || !root) {
      const pick = await dialog.showOpenDialog(win, { title: '选择独立 AzurLuaModLoader 目录', properties: ['openDirectory'] })
      if (pick.canceled) return
      root = pick.filePaths[0]
    }
    if (!isRuntime(root)) throw Error('所选文件夹缺少 settings.json 或 runtime/bootstrap.lua。')
    await bridge({ action: 'scan', root })
    pref.root = root
    pref.externalLua = layout && root !== layout.lua
    save(prefFile, pref)
    watchLua(win)
    return state()
  }
  if (action === 'pickExe') {
    const pick = await dialog.showOpenDialog(win, { filters: [{ name: '应用程序', extensions: ['exe'] }], properties: ['openFile'] })
    return pick.filePaths[0]
  }
  if (!isRuntime(pref.root)) throw Error('未找到 AzurLua，请在上方选择独立加载器目录。')
  if (action === 'setup' || action === 'uninstall') return tool(win, action)
  if (action === 'mods' || action === 'logs' || action === 'config') {
    const folder = action === 'mods' ? luaMods() : layout && pref.root === layout.lua ? layout[action] : join(pref.root, action)
    fs.mkdirSync(folder, { recursive: true })
    const message = await shell.openPath(folder)
    if (message) throw Error(message)
    return
  }
  const request = { action, root: pref.root, id: args.id, enabled: args.enabled === true,
    portable: !!layout && pref.root === layout.lua }
  switch (action) {
    case 'associate': case 'restoreAssociation': {
      if (!layout || request.root !== layout.lua) throw Error('请切换到便携目录。')
      const restore = action === 'restoreAssociation'
      const idle = () => bridge({action:'idle',root:request.root})
      const game = await idle()
      const plan = association.plan(request.root,game,restore)
      const { response } = await dialog.showMessageBox(win, {
        type:'warning', title:'AzurLua', buttons:['取消',restore ? '恢复原路径' : '关联游戏'],
        defaultId:0, cancelId:0, message:restore ? '恢复原来的 AzurLua 路径？' : '将游戏关联到便携目录？',
        detail:plan.detail
      })
      if (response !== 1) return
      if (pref.root !== request.root || await idle() !== game) throw Error('游戏路径已变化，请刷新后重试。')
      return plan.commit()
    }
    case 'scan': {
      const info = await bridge(request)
      if (!luaWatcher) watchLua(win)
      info.loadEnabled = await globalSwitch(request.root).catch(() => null)
      info.portable = !!layout && request.root === layout.lua
      info.installation = luaInstall.inspect(info.game,request.root)
      info.canRestore = info.portable && ['ready','disabled'].includes(info.installation.state)
        && association.hasBackup(request.root,info.game)
      if (info.portable && info.loadEnabled === null)
        info.warning = info.installation.detail
      if (info.loadEnabled === false) info.warning = '外部启动入口已关闭。管理器内的「开始游戏」仍会加载已勾选的模组。'
      info.externalWarning = info.warning
      info.warning = ''
      if (hotkeyError) info.messages.push(hotkeyError)
      return info
    }
    case 'global':
      return await globalSwitch(pref.root, request.enabled) ? '已开启外部启动入口。' : '已关闭外部启动入口。'
    case 'import': {
      if (!args.file) {
        const pick = await dialog.showOpenDialog(win, { title: '导入 Lua 模组', filters: [{ name: 'Lua 模组', extensions: ['zip'] }], properties: ['openFile'] })
        if (pick.canceled) return
        args.file = pick.filePaths[0]
      }
      return bridge({ ...request, file: args.file })
    }
    case 'organize': {
      const {response} = await dialog.showMessageBox(win, {
        type:'question',title:'整理 Lua 模组',buttons:['取消','移到顶层'],defaultId:0,cancelId:0,
        message:'把这个模组移到 Lua 目录顶层，供加载器识别？',
        detail:args.file+'\n\n目标目录\n'+luaMods()+'\n已有同名模组会保留。'
      })
      if (response === 1 && pref.root === request.root)
        return bridge({...request,file:args.file})
      return
    }
    case 'saveOptions':
      return bridge({ ...request, values: args.values, command: args.command, version: args.version })
    case 'paths': return bridge({ ...request, game: args.game, launcher: args.launcher })
    case 'catalog': case 'refreshCatalog': case 'download': case 'update': case 'readme':
    case 'readOptions': case 'launchInfo': case 'live': {
      const result = bridge(request)
      pending.done = result.catch(() => {})
      return result
    }
    case 'check': case 'reload': case 'toggle':
      return bridge(request)
    default: throw Error('未知操作。')
  }
}

// Frame's combined profile must use the same root and switch file as the
// manager. Never ask its separate catalog which user scripts are enabled.
exports.prepareMods = async runtime => {
  if (installingLua) throw Error('请先完成 AzurLua 安装。')
  if (pending?.done) await pending.done
  if (!isRuntime(pref.root)) throw Error('请在设置中选择有效的 Lua 目录。')
  const root = pref.root
  const { active } = await bridge({ action:'prepareLaunch', root })
  if (!active.length) { runtime.sessionRoot = undefined; return false }
  if (!await runtime.available()) throw Error('联合启动缺少 Lua 运行组件，请检查安装文件。')
  // Leave unrelated files in a user-selected installation untouched.
  const files = await runtime.store.entries('azurlua')
  for (const name of ['AzurLuaHost.dll','AzurLuaBootstrap.dll']) {
    const existing = join(root,name)
    const stat = fs.lstatSync(existing, {throwIfNoEntry:false})
    if (!stat) continue
    const expected = files.find(item=>item.name===name)
    if (!stat.isFile() || stat.size > 8*1024*1024 ||
        require('node:crypto').createHash('sha256').update(fs.readFileSync(existing)).digest('hex') !== expected?.sha256)
      throw Error('Lua 目录已有不同版本的 '+name+'，未覆盖。请检查加载器目录。')
  }
  if (pref.root !== root) throw Error('Lua 目录已切换，请重新启动。')
  runtime.sessionRoot = root
  return true
}

exports.attach = win => {
  const stopCollecting = layout ? portable.collect(layout) : null
  ipcMain.handle('azur:lua', async (event, action, args = {}) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw Error('非法请求')
    try { return { value: await handle(win, action, args) } }
    catch (ex) { return { error: ex.message } }
  })
  configureTray(win)
  watchLua(win)
  syncLua(win, false)
  try { shortcut(win, pref.hotkey) } catch (ex) { hotkeyError = ex.message }
  win.on('close', event => {
    if (!quitting && tray) { event.preventDefault(); win.hide() }
  })
  app.on('before-quit', event => {
    if (installingLua || (pending && !['live', 'scan'].includes(pending.action))) {
      event.preventDefault()
      show(win)
      return
    }
    quitting = true
  })
  app.on('will-quit', () => {
    stopCollecting?.()
    clearTimeout(changeTimer)
    luaWatcher?.close()
    globalShortcut.unregisterAll()
    tray?.destroy()
    child?.stdin.end()
  })
}

