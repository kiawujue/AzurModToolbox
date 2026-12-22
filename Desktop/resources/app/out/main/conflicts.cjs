'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')

// Respect 3DMigoto's index and resource selectors. Sharing a character,
// keyboard shortcut or resource file by itself does not imply a collision.
function overrides(text) {
  const rules = []
  let section
  for (const line of text.split(/\r?\n/)) {
    const value = line.split(';',1)[0].trim().toLowerCase()
    if (value.startsWith('[')) {
      const type = value.match(/^\[(textureoverride|shaderoverride)[^\]]*\]$/)?.[1]
      section = type && {type, filters:{}}
      if (section) rules.push(section)
      continue
    }
    if (!section) continue
    const pair = value.match(/^(\w+)\s*=\s*(.+)$/)
    if (!pair) continue
    const [,key,entry] = pair
    if (key === 'hash') section.hash = entry.replace(/^0x/,'')
    if (/^match_(first_index|index_count|first_vertex|vertex_count|type|format|width|height|stride)$/.test(key))
      section.filters[key] = entry
    if (key === 'allow_duplicate_hash' && entry === 'true') section.shared = true
  }
  return rules.filter(r => !r.shared && /^(?:[a-f\d]{8}|[a-f\d]{16})$/.test(r.hash))
}
function overlaps(left,right) {
  return left.hash === right.hash && left.type === right.type &&
    Object.keys(left.filters).every(k=>!right.filters[k] || left.filters[k] === right.filters[k])
}
exports.overrides = overrides
exports.overlaps = overlaps

exports.controls = (manager, scan, iniFiles, notify) => {
  let chain = Promise.resolve()
  const cache = new Map()
  const exclusive = task => {
    const next = chain.then(task)
    chain = next.catch(()=>{})
    return next
  }
  async function resources(mod) {
    const out = []
    for (const file of await iniFiles(path.join(manager.loader.modsDir,mod.id))) {
      const stat = await fs.stat(file)
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024) continue
      const key = stat.size + ':' + stat.mtimeMs
      let item = cache.get(file)
      if (item?.key !== key) {
        const bytes = await fs.readFile(file)
        const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf16le' : 'utf8'
        item = {key, rules:overrides(bytes.toString(encoding))}
        if (cache.size > 800) cache.clear()
        cache.set(file,item)
      }
      for (const rule of item.rules) out.push({...rule, id:mod.id, name:mod.name})
    }
    return out
  }
  // Scanning never writes to the loader. Compare against every active mod,
  // including those that already overlap another resource.
  let previous = ''
  async function inspect(entries, repeat = false) {
    const enabled = entries.filter(mod => mod.enabled)
    const byHash = new Map(), pairs = new Map()
    if (enabled.length > 1) for (const mod of enabled) {
      const rules = await resources(mod)
      for (const rule of rules) {
        for (const other of byHash.get(rule.hash) || []) {
          if (!overlaps(rule,other)) continue
          const key = JSON.stringify([rule.id,other.id].sort())
          if (!pairs.has(key)) pairs.set(key, '「'+other.name+'」与「'+rule.name+'」覆盖同一资源 '+rule.hash)
        }
      }
      for (const rule of rules) {
        if (!byHash.has(rule.hash)) byHash.set(rule.hash,[])
        byHash.get(rule.hash).push(rule)
      }
    }
    const message = pairs.size
      ? [...pairs.values()].join('\n')+'\n已保留所有勾选。若显示异常，可手动停用其中一个皮肤。'
      : ''
    if (message !== previous || (message && repeat)) notify(message)
    previous = message
  }

  return {
    toggle:(id,on)=>exclusive(async()=>{
      const current = await manager.currentModId(id)
      // Only the explicit user action may change the selected mod.
      const result = await manager.setEnabled(current,on)
      try { await inspect(await scan()) }
      catch (error) { notify('开关已更新，未能完成冲突检查。'+error.message) }
      return result
    }),
    status:()=>exclusive(async()=>{
      const state = await manager.status()
      await inspect(state.mods)
      return state
    }),
    check:()=>exclusive(async()=>inspect(await scan(),true))
  }
}
