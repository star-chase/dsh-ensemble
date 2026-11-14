// Chat-intent heuristics that must stay pure (unit-tested without DSH).

// Explicit cancel / reassign / interrupt words in a user message.
export const INTERRUPT_RE = /(取消|终止|停止|停掉|别做了|不要做了|算了|改派|换(个|成)?.{0,4}(人|成员|worker)|重新派|先停|暂停|\/cancel|\/reassign|\babort\b|\bstop\b)/gi

// A negator right before the match ("别换人", "不要取消", "先别停止") turns it into the opposite instruction.
const NEGATED_BEFORE = /(别|不要|不用|不必|无需|不需要|不许|不准|不能|不可以|不想|没必要|莫|勿|千万别|不要再|别再)\s*(再|要|去)?\s*$/
const NEGATED_AFTER_EN = /(?:\bdon'?t\b|\bdo not\b|\bnever\b)\s*$/i

/**
 * True when the text asks to cancel/reassign/interrupt. A match that is negated ("就用 writer，别换人",
 * "不要取消它") is NOT an interrupt: the user said to keep going.
 */
export function isInterruptIntent(text) {
  const s = String(text || '')
  INTERRUPT_RE.lastIndex = 0
  let m
  while ((m = INTERRUPT_RE.exec(s)) !== null) {
    const before = s.slice(Math.max(0, m.index - 8), m.index)
    // "别做了" / "不要做了" start with the negator themselves: only a negator IN FRONT of the whole phrase counts
    if (NEGATED_BEFORE.test(before) || NEGATED_AFTER_EN.test(before)) continue
    return true
  }
  return false
}
