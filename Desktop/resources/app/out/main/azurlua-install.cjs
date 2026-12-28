'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { parse, host, hashes } = require('./association.cjs')
const setupName = 'AzurLua-0.2.19-Setup.exe'
const setupHash = 'ad036f9fc6800f60e7ddf7d98ce22d52936866f5c9e9721e8648094ff26b85d2'
const same = (a,b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
const stat = file => fs.lstatSync(file,{throwIfNoEntry:false})
const regular = file => stat(file)?.isFile()
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const result = (state, detail, canInstall = false) => ({
  state, detail, canInstall, guide: !['ready','disabled','external'].includes(state)
})

// The toolbox creates its data directory even on a clean machine. Check
// the selected game's installation independently of status.json and live PIDs.
function inspect(game, root) {
  try {
    if (!game || !path.isAbsolute(game) || !/^AzurPromilia(?:JP)?\.exe$/i.test(path.basename(game))
        || !regular(game) || !regular(path.join(path.dirname(game),'GameAssembly.dll')))
      return result('choose','请先选择游戏客户端，选好后会自动检查 AzurLua。')
    const folder = path.dirname(game)
    const ini = path.join(folder,'azurlua-bootstrap.ini')
    const entry = path.join(folder,'xinput1_4.dll')
    const config = stat(ini), dll = stat(entry)
    if (!config && !dll)
      return result('missing','当前游戏尚未安装 AzurLua。请退出游戏和启动器，再使用内置安装程序。',true)
    if (!config?.isFile() || config.size > 32768 || (dll && !dll.isFile()))
      return result('conflict','游戏目录中已有无法确认归属的启动文件。请先检查已有安装，工具箱会保留这些文件。')
    const current = parse(fs.readFileSync(ini),game)
    const local = same(current.library,path.join(root,host))
    const dir = path.dirname(current.library)
    if (!dll?.size || !regular(current.library) || !stat(current.library)?.size
        || !regular(path.join(dir,'runtime','bootstrap.lua')) || !regular(path.join(dir,'settings.json'))) {
      return local && !dll
        ? result('repair','检测到本工具箱的安装记录，缺少游戏启动入口。请关闭游戏和启动器后修复。',true)
        : result('incomplete','已有 AzurLua 安装不完整。请检查运行库路径或使用原安装程序修复。')
    }
    if (!local) return result('external','已安装 AzurLua，当前游戏关联了另一份运行库。')
    if (!current.enabled) return result('disabled','已安装 AzurLua。外部启动时加载 Lua 的开关已关闭。')
    return result('ready','已安装 AzurLua，当前游戏已关联此运行库。')
  } catch (error) {
    return result('conflict','无法核实 AzurLua 安装，已保留现有文件。' + error.message)
  }
}

function verifySetup(bin, root) {
  const file = path.join(bin,'bridge',setupName)
  if (!regular(file) || sha(file) !== setupHash)
    throw Error('内置 AzurLua 安装程序缺失或校验失败，请重新解压工具箱。')
  for (const [name, expected] of Object.entries(hashes)) {
    const target = path.join(root,name)
    const info = stat(target)
    if (info && (!info.isFile() || sha(target) !== expected))
      throw Error('当前 Lua 目录有不同版本的运行库，已停止安装。请检查 ' + target)
  }
  return file
}

async function install({bin, root, game, confirm, idle, run}) {
  const check = () => {
    const info = inspect(game,root)
    if (!info.canInstall) throw Error(info.detail)
    return verifySetup(bin,root)
  }
  const exe = check()
  await idle()
  if (!await confirm()) return false
  await idle()
  check()
  const code = await run(exe,['--game-exe',game,'--install-root',root,'--no-shortcut','--no-launch'])
  if (code !== 0) throw Error('安装未完成，请查看安装程序的提示。')
  const after = inspect(game,root)
  if (!['ready','disabled'].includes(after.state))
    throw Error('安装后复查未通过。' + after.detail)
  for (const [name, expected] of Object.entries(hashes)) {
    if (sha(path.join(root,name)) !== expected) throw Error('安装后运行库校验未通过。')
  }
  return true
}
module.exports = {inspect, install, verifySetup, same}
