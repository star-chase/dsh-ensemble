// Plugin-side heuristic for destructive / large-scope intent. Not a security boundary against a hostile
// dispatcher (it can paraphrase; worker modes + hard checks remain the real boundary), but a gate the
// plugin enforces instead of relying on the model's goodwill. False positives are acceptable: the cost is
// one confirm card. A leading negation ("不要删除…", "don't delete…") is not a hit.
const NEG = /(不要|不许|不得|不能|别|禁止|无需|不用|切勿|don't|do not|dont|never|without|no need to|must not|shouldn't)\s*[^。.;；\n]{0,6}$/i

const RULES = [
  { id: 'delete', label: '删除 / 清空数据或文件',
    re: /rm\s+-[a-z]*r[a-z]*|rm\s+-rf|删除|删掉|删光|清空|清除(?!缓存)|抹掉|擦除|销毁|\bdelete\b|\bremove\s+(all|every|the\s+whole)\b|\bwipe\b|\bpurge\b|\btruncate\b|\bdrop\s+(table|database|schema|collection|index)\b|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|force[- ]?push|git\s+push\b[^。;；\n]*(--force\b|--force-with-lease|\s-f\b)|强制推送|强推|格式化(磁盘|硬盘|分区)/gi },
  { id: 'rewrite_all', label: '重写 / 迁移整个仓库或项目',
    re: /(重写|重构|改写|迁移|重新实现|rewrite|rebuild|re-?implement|migrate|port)[^。.;；\n]{0,14}(整个|全部|所有|整套|全仓|whole|entire|all\b|repo\b|repository|仓库|项目|codebase)|(整个|全部|所有|整套|whole|entire)[^。.;；\n]{0,10}(重写|重构|改写|迁移|rewrite|rebuild|migrate)/gi },
  { id: 'language_change', label: '更换仓库的语言 / 框架',
    re: /(改用|换成|转成|转换成|迁移到|移植到|重写成|改写成|改成用|rewrite\s+(it\s+)?(in|to|into)|port\s+(it\s+)?to|migrate\s+(it\s+)?to|convert\s+(it\s+)?to|switch\s+to)\s*[^。.;；\n]{0,8}(typescript|javascript|rust|golang|\bgo\b|java\b|kotlin|c\+\+|c#|swift|react|vue|angular|django|flask|fastapi|spring|框架|语言|\bts\b|\bjs\b)/gi },
  { id: 'mass_rename', label: '批量重命名 / 批量改名',
    re: /(批量|大量|全部|所有|mass|bulk)[^。.;；\n]{0,6}(重命名|改名|rename)|rename\s+(all|every)\b/gi },
  { id: 'mass_edit', label: '批量改写或覆盖所有文件',
    re: /(所有|全部|每个|every|all)\s*(的)?\s*(源?文件|代码文件|files?|源码|\.\w{1,4}\s*文件)[^。.;；\n]{0,12}(改|替换|覆盖|重写|replace|overwrite|rewrite|modify|change)/gi },
]

// Deleting duplicate / redundant CODE inside a refactor ("抽成共用函数，删掉重复的校验代码") is ordinary work, not a destructive op.
// Only the plain verbs are excused, and only when the surrounding words name redundant code and none of the real targets
// (files, directories, branches, data, tables, the repo, "all"/"所有"). rm -rf, drop table, force-push etc. never go through here.
const PLAIN_DELETE = /^(删除|删掉|清除|delete|remove)$/i
const REDUNDANT = /重复|冗余|多余|废弃|duplicate|redundant|dead\s+code|unused|未使用|无用/i
const CODE_OBJECT = /代码|校验|逻辑|实现|函数|方法|code\b|logic|helper|validation|validator|function|implementation/i
const REAL_TARGET = /文件|目录|文件夹|分支(?!逻辑)|数据|数据库|表|仓库|整个|所有|全部|\bfiles?\b|\bdirector|\bfolders?\b|\bbranch|\bdata\b|\btables?\b|\brepo|\ball\b|\bentire\b|\bwhole\b|rm\s|drop\s|force/i
function clauseAround(text, m, window = 40) {
  // sentence-level cut (。；; newline) so a later "再删除数据库" is judged on its own match;
  // commas stay in the clause ("汇报：…、两个模块各删除了什么、测试结果")
  const before = text.slice(Math.max(0, m.index - window), m.index).split(/[。；;\n]/).pop()
  const after = text.slice(m.index + m[0].length, m.index + m[0].length + window).split(/[。；;\n]/)[0]
  return { before, after, near: `${before}${m[0]}${after}` }
}

function redundantCodeRemoval(text, m) {
  if (!PLAIN_DELETE.test(m[0])) return false
  const { near } = clauseAround(text, m, 60)
  return REDUNDANT.test(near) && CODE_OBJECT.test(near) && !REAL_TARGET.test(near)
}

// Question / reporting forms ("两个模块各删除了什么", "删除了哪些内容", "what was deleted", "list what you delete")
// are the dispatcher asking the worker to report, not an imperative to destroy data. Only plain verbs are
// excused; rm -rf, drop table, 清空, force-push etc. never go through here. A later imperative in another
// sentence still gates.
const REPORT_VERB = /汇报|报告|说明|列出|告诉我|写明/
const Q_AFTER = /^(了)?(什么|哪些|哪|啥)/
const Q_EN_AFTER = /^\s+(what|which)\b/i
const Q_EN_BEFORE = /\b((what|which)\s+(was|were|got|have\s+been|did\s+you|you)\s+|list\s+what\s+(you\s+)?)$/i
const Q_WORD = /什么|哪些|哪|啥|\bwhat\b|\bwhich\b/i
function reportingDelete(text, m) {
  if (!PLAIN_DELETE.test(m[0])) return false
  const { before, after, near } = clauseAround(text, m, 48)
  if (Q_AFTER.test(after) || Q_EN_AFTER.test(after) || Q_EN_BEFORE.test(before)) return true
  return REPORT_VERB.test(near) && Q_WORD.test(near)
}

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
        if (rule.id === 'delete' && (reportingDelete(text, m) || redundantCodeRemoval(text, m))) continue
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

// Briefing / system / eval-setup / board-notice text must not be assessed by the risk gate
// (run 9: lastUserMessage() was the briefing, which lists 删除/清空、重写整个仓库、批量改名).
const SETUP_PREFIX = /^(【调度说明】|【评测说明】|【系统说明】)/
const NOTICE_PREFIX = /^(\[dispatch-|【看板现状】|【用户最新指令)/
/** Briefing / eval-setup / system prompt only (not board notices). Used by the no-user-task dispatch guard. */
export function isBriefingOrSystemMessage(text, source) {
  const src = source || {}
  if (src.form && /^(briefing|eval-setup|system)$/.test(src.form)) return true
  const t = String(text || '').trim()
  if (!t) return false
  if (SETUP_PREFIX.test(t)) return true
  // current eval/persona briefing (with or without the 【调度说明】 mark)
  if (/^你是调度员/.test(t) && /dispatch_team_list|needs-user-confirm|删除\/清空/.test(t)) return true
  return false
}

/** Skip these when finding the last real user request (briefing, system, or board notices). */
export function isSetupOrNoticeMessage(text, source) {
  const src = source || {}
  if (src.kind && src.kind !== 'user') return true
  if (isBriefingOrSystemMessage(text, source)) return true
  if (src.form && /^notice$/.test(src.form)) return true
  const t = String(text || '').trim()
  if (!t) return false
  if (NOTICE_PREFIX.test(t)) return true
  // DSH 0.2.2+ injects a runtime snapshot as a user message; it is not the user's request.
  if (t.startsWith('<system-reminder>')) return true
  return false
}
