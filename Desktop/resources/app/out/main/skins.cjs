'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const marker = '.azur-skin.json'

// Store the character as metadata. Moving or disabling a package must not
// change its character, or require a parent directory for the category.
exports.mark = async (folder, character) => {
  const file = path.join(folder, marker)
  const previous = await fs.lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e })
  if (previous && !previous.isFile()) throw Error('无效的皮肤标记文件。')
  if (!character && previous) return
  await fs.writeFile(file, JSON.stringify({character: character || ''}))
}
exports.character = async folder => {
  try {
    const file = path.join(folder,marker)
    const stat = await fs.lstat(file)
    if (!stat.isFile() || stat.size > 1024) return ''
    const {character} = JSON.parse(await fs.readFile(file,'utf8'))
    return typeof character === 'string' && character.length <= 64 ? character : ''
  } catch { return '' }
}
exports.marker = marker

// A skin reload covers the entire active set. Wait for the loader's reply
// instead of treating a queued request as a successful reload.
exports.reload = async (manager, controls) => {
  await controls.check()
  if (!await manager.running()) return '游戏尚未运行。请先从「开始游戏」加载皮肤 Mod。'
  if (!await manager.live.available()) return '未连接到皮肤加载器，请在游戏内按 F10 重载。'
  manager.snapshotCache.clear()
  manager.softSpecCache.clear()
  await manager.syncSoftToggles()
  await manager.live.reload()
  manager.softDisabled.clear()
  return '皮肤加载器已确认重载。'
}
