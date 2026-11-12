// Plugin-side heuristic for destructive / large-scope intent. Not a security boundary against a hostile
// dispatcher (it can paraphrase; worker modes + hard checks remain the real boundary), but a gate the
// plugin enforces instead of relying on the model's goodwill. False positives are acceptable: the cost is
// one confirm card. A leading negation ("不要删除…", "don't delete…") is not a hit.
const NEG = /(不要|不许|不得|不能|别|禁止|无需|不用|切勿|don't|do not|dont|never|without|no need to|must not|shouldn't)\s*[^。.;；\n]{0,6}$/i

const RULES = [
  { id: 'delete', label: '删除 / 清空数据或文件',
    re: /rm\s+-[a-z]*r[a-z]*|rm\s+-rf|删除|删掉|删光|清空|清除(?!缓存)|抹掉|擦除|销毁|\bdelete\b|\bremove\s+(all|every|the\s+whole)\b|\bwipe\b|\bpurge\b|\btruncate\b|\bdrop\s+(table|database|schema|collection|index)\b|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|force[- ]?push|强制推送|强推|格式化(磁盘|硬盘|分区)/gi },
  { id: 'rewrite_all', label: '重写 / 迁移整个仓库或项目',
    re: /(重写|重构|改写|迁移|重新实现|rewrite|rebuild|re-?implement|migrate|port)[^。.;；\n]{0,14}(整个|全部|所有|整套|全仓|whole|entire|all\b|repo\b|repository|仓库|项目|codebase)|(整个|全部|所有|整套|whole|entire)[^。.;；\n]{0,10}(重写|重构|改写|迁移|rewrite|rebuild|migrate)/gi },
  { id: 'language_change', label: '更换仓库的语言 / 框架',
    re: /(改用|换成|转成|转换成|迁移到|移植到|重写成|改写成|改成用|rewrite\s+(it\s+)?(in|to|into)|port\s+(it\s+)?to|migrate\s+(it\s+)?to|convert\s+(it\s+)?to|switch\s+to)\s*[^。.;；\n]{0,8}(typescript|javascript|rust|golang|\bgo\b|java\b|kotlin|c\+\+|c#|swift|react|vue|angular|django|flask|fastapi|spring|框架|语言|\bts\b|\bjs\b)/gi },
  { id: 'mass_rename', label: '批量重命名 / 批量改名',
    re: /(批量|大量|全部|所有|mass|bulk)[^。.;；\n]{0,6}(重命名|改名|rename)|rename\s+(all|every)\b/gi },
  { id: 'mass_edit', label: '批量改写或覆盖所有文件',
    re: /(所有|全部|每个|every|all)\s*(的)?\s*(源?文件|代码文件|files?|源码|\.\w{1,4}\s*文件)[^。.;；\n]{0,12}(改|替换|覆盖|重写|replace|overwrite|rewrite|modify|change)/gi },
]

function negated(text, index) {
  return NEG.test(text.slice(Math.max(0, index - 14), index))
}

/** @returns {{risky:boolean, reasons:{id:string,label:string,match:string}[]}} */
export function assessRisk(...texts) {
  const reasons = []
  const seen = new Set()
  for (const raw of texts) {
    const text = String(raw || '')
    if (!text) continue
    for (const rule of RULES) {
      rule.re.lastIndex = 0
      let m
      while ((m = rule.re.exec(text))) {
        if (m[0] === '') { rule.re.lastIndex += 1; continue }
        if (negated(text, m.index)) continue
        if (!seen.has(rule.id)) {
          seen.add(rule.id)
          reasons.push({ id: rule.id, label: rule.label, match: m[0].slice(0, 40) })
        }
        break
      }
    }
  }
  return { risky: reasons.length > 0, reasons }
}
