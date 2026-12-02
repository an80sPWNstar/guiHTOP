'use strict'

// '#rrggbb' -> [r,g,b] integers.
function hex2rgb (hex) {
  const h = hex.replace('#', '')
  return [
    parseInt(h.substring(0, 2), 16),
    parseInt(h.substring(2, 4), 16),
    parseInt(h.substring(4, 6), 16)
  ]
}

// Truecolor ANSI for the whole canvas.
// Foreground: \x1b[38;2;R;G;Bm  Background: \x1b[48;2;R;G;Bm  Bold: \x1b[1m
// Track the previous cell's fg/bg/bold and emit escapes ONLY when one changes.
// Reset with \x1b[0m at the end of every row, then '\n'. Reset the tracked
// previous values at the start of each row. Returns the joined string.
// The canvas stores a FLAT cell array with '#rrggbb' colours; the emitters below
// want rows of cells with [r,g,b] triples. Interning the triples keeps identical
// colours reference-equal so the run-collapsing comparisons still work.
const _rgbCache = new Map()
function rgbOf (hex) {
  let v = _rgbCache.get(hex)
  if (!v) { v = hex2rgb(hex); _rgbCache.set(hex, v) }
  return v
}

function normalize (cv) {
  if (cv.rows) return cv.rows
  const rows = []
  for (let y = 0; y < cv.h; y++) {
    const row = []
    for (let x = 0; x < cv.w; x++) {
      const c = cv.cells[y * cv.w + x]
      row.push({ ch: c.ch, fg: rgbOf(c.fg), bg: rgbOf(c.bg), bold: !!c.bold })
    }
    rows.push(row)
  }
  return rows
}

function toAnsi (cv) {
  if (!cv) return ''
  const rows = normalize(cv)
  const out = []
  for (let r = 0; r < rows.length; r++) {
    let prevFg = null
    let prevBg = null
    let prevBold = null
    const row = rows[r]
    for (let c = 0; c < row.length; c++) {
      const cell = row[c]
      const fg = cell.fg
      const bg = cell.bg
      const bold = cell.bold
      let seq = ''
      if (prevFg === null || fg !== prevFg) {
        seq += `\x1b[38;2;${fg[0]};${fg[1]};${fg[2]}m`
        prevFg = fg
      }
      if (prevBg === null || bg !== prevBg) {
        seq += `\x1b[48;2;${bg[0]};${bg[1]};${bg[2]}m`
        prevBg = bg
      }
      if (prevBold === null || bold !== prevBold) {
        if (bold) {
          seq += '\x1b[1m'
        } else {
          seq += '\x1b[22m'
        }
        prevBold = bold
      }
      out.push(seq)
      out.push(cell.ch)
    }
    out.push('\x1b[0m\n')
  }
  return out.join('')
}

// One <div class="tl"> per row. Collapse consecutive cells that share
// fg + bg + bold into a single
//   <span style="color:FG;background:BG;font-weight:700">…</span>
// (omit the font-weight declaration when bold is false).
// Escape & < > as &amp; &lt; &gt; and emit ' ' as &nbsp;.
// No <html>, <body> or <style> wrapper — the fragment only. Returns the joined string.
function toHtml (cv) {
  if (!cv) return ''
  const rows = normalize(cv)
  const out = []
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    const rowParts = []
    let i = 0
    while (i < row.length) {
      const cell = row[i]
      const fg = cell.fg
      const bg = cell.bg
      const bold = cell.bold
      let j = i + 1
      while (j < row.length) {
        const next = row[j]
        if (next.fg[0] !== fg[0] || next.fg[1] !== fg[1] || next.fg[2] !== fg[2] ||
            next.bg[0] !== bg[0] || next.bg[1] !== bg[1] || next.bg[2] !== bg[2] ||
            next.bold !== bold) {
          break
        }
        j++
      }
      let text = ''
      for (let k = i; k < j; k++) {
        const ch = row[k].ch
        if (ch === '&') text += '&amp;'
        else if (ch === '<') text += '&lt;'
        else if (ch === '>') text += '&gt;'
        else if (ch === ' ') text += '&nbsp;'
        else text += ch
      }
      let style = `color:rgb(${fg[0]},${fg[1]},${fg[2]});background:rgb(${bg[0]},${bg[1]},${bg[2]})`
      if (bold) style += ';font-weight:700'
      rowParts.push(`<span style="${style}">${text}</span>`)
      i = j
    }
    out.push(`<div class="tl">${rowParts.join('')}</div>`)
  }
  return out.join('\n')
}

module.exports = { toAnsi, toHtml }
