'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { join } = path
const { host, hashes } = require('./association.cjs')
const { createHash, randomUUID } = require('node:crypto')
const priorHost = '06577aa4fa1dd8532352fb01897fa3ab19a311acd772705d41b1cad46a746c1b'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Upgrade only our previous portable runtime. A running game can lock the DLL.
function upgradeHost(target, template, notify) {
  const info = fs.lstatSync(target, {throwIfNoEntry:false})
  if (!info?.isFile() || info.size !== 699904) return
  const tmp = target + '.' + randomUUID() + '.tmp'
  try {
    if (digest(fs.readFileSync(target)) !== priorHost) return
    const update = fs.readFileSync(join(template,host))
    if (digest(update) !== hashes[host]) throw Error('运行库校验失败')
    fs.writeFileSync(tmp, update, {flag:'wx'})
    if (digest(fs.readFileSync(target)) === priorHost) fs.renameSync(tmp,target)
  } catch (error) {
    notify('暂未更新 AzurLua 运行库，请退出游戏后重新打开工具箱。' + error.message)
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
  }
}
exports.upgradeHost = upgradeHost

// The public folders are ordinary directories. Only the engines' internal,
// fixed-name directories are junctions.
function ensureFolder(dir) {
  fs.mkdirSync(dir, {recursive:true})
  const stat = fs.lstatSync(dir)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('请选择普通本地文件夹 ' + dir)
}
// A runtime can recreate its fixed-name folder before the first toolbox
// start. Recover whole packages only, never merge files inside a mod.
function recoverFolder(alias, target, notify) {
  for (const entry of fs.readdirSync(alias, {withFileTypes:true})) {
    const destination = join(target, entry.name)
    if (entry.isSymbolicLink() || fs.lstatSync(destination, {throwIfNoEntry:false})) continue
    fs.renameSync(join(alias, entry.name), destination)
  }
  if (!fs.readdirSync(alias).length) {
    fs.rmdirSync(alias) // Non-recursive: fails safely if the runtime writes again.
    return
  }
  const backup = alias + '.saved-' + require('node:crypto').randomUUID()
  fs.renameSync(alias, backup)
  notify('已保留目标目录中的文件。同名项目或目录链接已另存到：\n' + backup)
}
function bind(engine, name, target, notify) {
  ensureFolder(engine)
  ensureFolder(target)
  const alias = join(engine, name)
  const marker = join(engine, name.toLowerCase() === 'mods' ? '.toolbox-mod-path' : '.toolbox-'+name+'-path')
  const found = fs.lstatSync(alias, {throwIfNoEntry:false})
  if (found?.isSymbolicLink()) {
    const previous = path.resolve(fs.readlinkSync(alias))
    if (previous.toLowerCase() === target.toLowerCase()) return
    if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8') !== previous)
      throw Error('内部目录连接已被更改，请检查 ' + alias)
    // Only remove the junction we created, never its target.
    fs.unlinkSync(alias)
  } else if (found) {
    if (!found.isDirectory()) throw Error('以下路径被普通文件占用，请移走该文件后重试：\n' + alias)
    recoverFolder(alias, target, notify)
  }
  fs.symlinkSync(target, alias, 'junction')
  fs.writeFileSync(marker, target)
}

exports.layout = home => ({
  home, lua: join(home, 'data', 'AzurLua'), loader: join(home, 'data', 'xxmi'),
  logs: join(home, 'logs'), config: join(home, 'config'),
  skinConfig: join(home,'config','skin mods'), skinLogs: join(home,'logs','skin mods'),
  scripts: join(home, 'mods', 'lua mods'), skins: join(home, 'mods', 'skin mods')
})
exports.initialize = (layout, template, game, launcher, notify = console.warn) => {
  ensureFolder(join(layout.home,'mods'))
  ensureFolder(join(layout.home,'data'))
  for (const dir of [layout.logs, layout.config, layout.skinLogs, layout.skinConfig,
    join(layout.logs,'toolbox')]) ensureFolder(dir)
  bind(layout.lua, 'mods', layout.scripts, notify)
  bind(layout.loader, 'Mods', layout.skins, notify)
  bind(layout.lua, 'config', join(layout.config,'lua mods'), notify)
  bind(layout.lua, 'logs', join(layout.logs,'lua mods'), notify)
  // AzurLua checks every path component of backup destinations for links.
  for (const name of ['state','backups']) ensureFolder(join(layout.lua,name))
  upgradeHost(join(layout.lua,host), template, notify)
  for (const file of ['runtime/bootstrap.lua', host, 'LICENSE', 'licenses/Lua.txt', 'licenses/MinHook.txt']) {
    const target = join(layout.lua, file)
    if (fs.existsSync(target)) continue
    ensureFolder(path.dirname(target))
    fs.copyFileSync(join(template,file), target, fs.constants.COPYFILE_EXCL)
  }
  const settings = join(layout.lua, 'settings.json')
  if (!fs.existsSync(settings)) fs.writeFileSync(settings, JSON.stringify({
    Game: game || '', Launcher: launcher || '', RuntimeLibrary: 'AzurLuaHost.0.2.2.dll', Enabled:{}
  }), {flag:'wx'})
  const switches = join(layout.lua,'enabled.ini')
  if (!fs.existsSync(switches)) fs.writeFileSync(switches, '\ufeff[mods]\r\n', {encoding:'utf16le',flag:'wx'})
}

// The native skin loader and individual packages sometimes write alongside
// their own files. Keep the originals there, and collect their logs by path.
const isLog = name => /(?:\.log(?:\.\d+)?|(?:^|[_-])log\.txt)$/i.test(name)
exports.collect = layout => {
  const handles = [], timers = new Map()
  let closed = false
  function mirror(root, relative, target) {
    if (closed || !relative || path.isAbsolute(relative)) return
    const parts = relative.split(/[\\/]/)
    if (parts.some(p=>!p || p === '..' || p === '.' || p.includes(':'))) return
    const name = parts.at(-1)
    if (root === layout.loader && parts.length === 1 && name.toLowerCase() === 'd3dx_user.ini')
      target = layout.skinConfig
    else if (!isLog(name)) return
    const source = join(root,relative)
    const file = join(target,relative)
    clearTimeout(timers.get(source))
    timers.set(source, setTimeout(async () => {
      timers.delete(source)
      try {
        let from = root, to = target
        for (const part of parts.slice(0,-1)) {
          from = join(from,part)
          if (!(await fs.promises.lstat(from)).isDirectory()) return
          to = join(to,part)
          ensureFolder(to)
        }
        const info = await fs.promises.lstat(source)
        if (!info.isFile()) return
        const previous = fs.lstatSync(file,{throwIfNoEntry:false})
        if (previous && (!previous.isFile() || (previous.size === info.size && previous.mtimeMs >= info.mtimeMs))) return
        const temp = file+'.'+process.pid+'.tmp'
        await fs.promises.copyFile(source,temp,fs.constants.COPYFILE_EXCL)
        try { await fs.promises.rename(temp,file) }
        finally { await fs.promises.unlink(temp).catch(()=>{}) }
      } catch (err) {
        if (err.code !== 'ENOENT') console.warn('日志归档失败', source, err.message)
      }
    }, 600))
  }
  for (const [root,target] of [
    [layout.loader,layout.skinLogs],
    [layout.skins,join(layout.skinLogs,'packages')],
    [layout.scripts,join(layout.logs,'lua mods','packages')]
  ]) {
    ensureFolder(target)
    async function scan(relative = '') {
      if (closed) return
      const entries = await fs.promises.readdir(join(root,relative),{withFileTypes:true}).catch(()=>[])
      for (const entry of entries) {
        if (closed || entry.isSymbolicLink()) continue
        const item = join(relative,entry.name)
        if (entry.isDirectory()) await scan(item)
        else if (entry.isFile()) mirror(root,item,target)
      }
    }
    void scan()
    try {
      const handle = fs.watch(root,{recursive:true},(_,file)=>{ if (file) mirror(root,file,target) })
      handle.on('error',()=>handle.close())
      handles.push(handle)
    } catch (error) { console.warn(error.message) }
  }
  return () => {
    closed = true
    for (const handle of handles) handle.close()
    for (const timer of timers.values()) clearTimeout(timer)
  }
}

