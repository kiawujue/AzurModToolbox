'use strict'
// Only redirect an existing AzurLua 0.2.19 installation. We do not install
// an entry point, create new game files or change the user's Enabled switch.
const fs = require('node:fs')
const { join, dirname, basename, resolve, isAbsolute } = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const host = 'AzurLuaHost.0.2.2.dll'
const hashes = {
  [host]: '83d0b0f41a9e93e7f8b835fe10dbde422cbab2182e64023c508714fe5007aaf3',
  'runtime/bootstrap.lua': '4520e28a710daca12e89996acd17a62912f8c3c0a610860a618c9f8b11fbf633'
}
exports.hashes = hashes
exports.host = host
exports.parse = parse
const same = (a,b) => resolve(a).toLowerCase() === resolve(b).toLowerCase()
const backupFor = (root,game) => join(root,'backups','association',
  createHash('sha256').update(game.toLowerCase()).digest('hex').slice(0,20)+'.ini')
exports.hasBackup = (root,game) => !!game && fs.existsSync(backupFor(root,game))
function parse(bytes, game) {
  if (bytes.length > 32768 || bytes[0] !== 255 || bytes[1] !== 254)
    throw Error('无法识别已有 AzurLua 配置的编码，请使用原安装程序修复。')
  const text = bytes.toString('utf16le')
  const sections = text.match(/^\s*\[[^\]]+\]/gm) || []
  if (sections.length !== 1 || sections[0].trim() !== '[Loader]') throw Error('无法识别 AzurLua 配置。')
  const get = key => {
    const matches = Array.from(text.matchAll(new RegExp('^' + key + '=(.*)$','gm')))
    if (matches.length !== 1) throw Error('请检查 AzurLua 配置中的 ' + key)
    return matches[0][1]
  }
  const library = get('Library')
  const logs = get('LogDirectory')
  if (!same(get('Game'),game) || !isAbsolute(library) || basename(library) !== host || !isAbsolute(logs))
    throw Error('当前配置属于其他游戏或其他版本的 AzurLua，请先检查安装。')
  const enabled = get('Enabled')
  if (!['0','1'].includes(enabled)) throw Error('无法确认 AzurLua 加载开关。')
  return { text, library, logs, enabled: enabled === '1' }
}
exports.plan = (root, game, restore) => {
  if (!game || !isAbsolute(game) || !fs.existsSync(game) || !fs.existsSync(join(dirname(game),'GameAssembly.dll')))
    throw Error('请先选择并保存正确的游戏 EXE。')
  const file = join(dirname(game), 'azurlua-bootstrap.ini')
  if (!fs.existsSync(file) || !fs.existsSync(join(dirname(game),'xinput1_4.dll')))
    throw Error('未找到 AzurLua 启动入口，请在设置的「游戏与路径」中安装。')
  if (!fs.lstatSync(file).isFile()) throw Error('不支持链接形式的游戏配置。')
  const original = fs.readFileSync(file)
  const current = parse(original,game)
  const library = join(root,host)
  const logs = join(root,'logs')
  const backup = backupFor(root,game)
  if (same(current.library,library) !== restore) throw Error('关联状态已变化，请先刷新。')
  if (!restore) {
    for (const [name,hash] of Object.entries(hashes)) {
      const target = join(root,name)
      if (!fs.lstatSync(target).isFile() || createHash('sha256').update(fs.readFileSync(target)).digest('hex') !== hash)
        throw Error('便携运行库与发布版不匹配，请检查 ' + target)
    }
  }
  const saved = fs.existsSync(backup) ? fs.readFileSync(backup) : null
  const previous = saved && parse(saved,game)
  if (restore && !saved) throw Error('未找到本程序为当前游戏保存的原始配置。')
  if (!restore && saved && !same(previous.library,current.library))
    throw Error('现有配置与上次备份指向不同的运行库。请先检查备份 ' + backup)
  const next = restore ? previous : { library,logs }
  const changed = current.text.replace(/^Library=.*$/m, ()=>'Library='+next.library)
    .replace(/^LogDirectory=.*$/m, ()=>'LogDirectory='+next.logs)
  return {
    detail: '请先关闭游戏和启动器。仅切换已有 AzurLua 的运行库和日志路径，保留加载开关。\n\n当前路径\n'+current.library+
      '\n\n目标路径\n'+next.library+'\n\n原配置备份\n'+backup,
    commit() {
      if (!fs.readFileSync(file).equals(original)) throw Error('游戏配置已变化，请刷新后重试。')
      if (!restore) {
        fs.mkdirSync(logs, {recursive:true})
        fs.mkdirSync(dirname(backup), {recursive:true})
        if (!saved) fs.writeFileSync(backup,original,{flag:'wx'})
      }
      const temp = file+'.'+randomUUID()+'.tmp'
      fs.writeFileSync(temp,Buffer.from(changed,'utf16le'),{flag:'wx'})
      try { fs.renameSync(temp,file) }
      finally { if (fs.existsSync(temp)) fs.unlinkSync(temp) }
      return restore ? '已恢复原来的 AzurLua 路径。' : '已关联便携目录。下次启动游戏时生效。'
    }
  }
}

