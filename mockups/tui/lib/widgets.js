'use strict'
const { EIGHTH, BLOCKS, state } = require('./pal')
const { put } = require('./canvas')

// Horizontal bar w cells wide for pct 0..100 (clamp out-of-range).
// Full cells are U+2588 in fg. The fractional remainder is one EIGHTH glyph in fg.
// Remaining cells are U+2588 in trackFg (default state.P.track).
function hbar (cv, x, y, w, pct, fg, trackFg) {
  pct = Math.max(0, Math.min(100, pct))
  const full = Math.floor(pct / 100 * w)
  const frac = pct / 100 * w - full
  const track = trackFg || state.P.track
  for (let i = 0; i < w; i++) {
    let ch, col
    if (i < full) {
      ch = '\u2588'
      col = fg
    } else if (i === full && frac > 0) {
      ch = EIGHTH[Math.min(7, Math.max(1, Math.round(frac * 8)))]
      col = fg
    } else {
      ch = '\u2588'
      col = track
    }
    put(cv, x + i, y, ch, col)
  }
}

// Filled area chart in braille. The region is w cells wide, h cells tall,
// therefore w*2 dot columns and h*4 dot rows. data.length must be w*2, values
// 0..100. Each dot column fills from the BOTTOM up to round(v/100*h*4) dots.
// Dot bit values within a cell:
//   left  column, rows 0..3 (top to bottom): 0x01, 0x02, 0x04, 0x40
//   right column, rows 0..3 (top to bottom): 0x08, 0x10, 0x20, 0x80
// Character is String.fromCharCode(0x2800 + bits). A cell whose bits are 0 must
// be left untouched — do NOT write U+2800.
// Colour each written cell with colorFn(rowFromTop, h).
function brailleArea (cv, x, y, w, h, data, colorFn) {
  const dotCols = w * 2
  const dotRows = h * 4
  for (let cellCol = 0; cellCol < w; cellCol++) {
    const leftDotCol = cellCol * 2
    const rightDotCol = cellCol * 2 + 1
    
    const leftVal = data[leftDotCol]
    const rightVal = data[rightDotCol]
    
    const leftFilled = Math.round(leftVal / 100 * dotRows)
    const rightFilled = Math.round(rightVal / 100 * dotRows)
    
    for (let cellRow = 0; cellRow < h; cellRow++) {
      const dotRowStart = cellRow * 4
      const dotRowEnd = dotRowStart + 4
      
      let leftBits = 0
      for (let d = 0; d < 4; d++) {
        if (dotRowStart + d >= dotRows - leftFilled) {
          leftBits |= [0x01, 0x02, 0x04, 0x40][d]
        }
      }
      
      let rightBits = 0
      for (let d = 0; d < 4; d++) {
        if (dotRowStart + d >= dotRows - rightFilled) {
          rightBits |= [0x08, 0x10, 0x20, 0x80][d]
        }
      }
      
      const totalBits = leftBits | rightBits
      if (totalBits === 0) continue
      
      const ch = String.fromCharCode(0x2800 + totalBits)
      const rowFromTop = cellRow
      put(cv, x + cellCol, y + cellRow, ch, colorFn(rowFromTop, h))
    }
  }
}

// Same rectangle, one column per cell — the tty1 fallback. data.length must be w.
// For each column compute the filled height in eighth-rows across h cells:
// full cells below get U+2588, the topmost partial cell gets the matching BLOCKS
// glyph, cells above stay untouched. Colour via colorFn(rowFromTop, h).
function blockArea (cv, x, y, w, h, data, colorFn) {
  const totalEighths = h * 8
  for (let col = 0; col < w; col++) {
    const val = data[col]
    const filledEighths = Math.round(val / 100 * totalEighths)
    
    const fullCells = Math.floor(filledEighths / 8)
    const remainder = filledEighths % 8
    
    for (let row = 0; row < h; row++) {
      const fromBottom = h - 1 - row
      if (fromBottom < fullCells) {
        put(cv, x + col, y + row, '\u2588', colorFn(row, h))
      } else if (fromBottom === fullCells && remainder > 0) {
        put(cv, x + col, y + row, BLOCKS[remainder - 1], colorFn(row, h))
      }
    }
  }
}

// <60 -> state.P.g, <80 -> state.P.y, <90 -> state.P.o, else state.P.r
function gradPct (pct) {
  if (pct < 60) return state.P.g
  if (pct < 80) return state.P.y
  if (pct < 90) return state.P.o
  return state.P.r
}

// Vertical gradient for area charts. rowFromTop 0 is the top row.
// Top third -> state.P.r, middle third -> state.P.y, bottom third -> state.P.g.
function gradRow (rowFromTop, h) {
  if (h === 0) return state.P.g
  const third = h / 3
  if (rowFromTop < third) return state.P.r
  if (rowFromTop < third * 2) return state.P.y
  return state.P.g
}

// 1024-based. Under 1024 -> '512B'. Otherwise one decimal + K/M/G/T: '21.4G'.
function fmtBytes (n) {
  if (n < 1024) return n + 'B'
  const units = ['K', 'M', 'G', 'T']
  let val = n
  let unitIdx = -1
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024
    unitIdx++
  }
  if (val % 1 === 0) {
    return val + units[unitIdx]
  }
  return val.toFixed(1) + units[unitIdx]
}

// Bytes per second -> '118 MB/s', '4.2 MB/s', '0 B/s'. 1024-based, one decimal
// below 100 and no decimal at or above 100.
function fmtRate (bps) {
  if (bps === 0) return '0 B/s'
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s']
  let val = bps
  let unitIdx = 0
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024
    unitIdx++
  }
  if (val >= 100) {
    return Math.round(val) + units[unitIdx]
  }
  return val.toFixed(1) + units[unitIdx]
}

// Exactly n display cells: right-pad with spaces, or clip to n-1 chars + U+2026.
function pad (s, n) {
  s = (s === null || s === undefined) ? '' : String(s)
  const width = [...s].length
  if (width > n) {
    // Clip to n-1 chars + U+2026
    // We need to find the index in the string that corresponds to n-1 display cells
    let count = 0
    let i = 0
    for (i = 0; i < s.length; i++) {
      if (count === n - 1) break
      count += [...s[i]].length
    }
    return s.substring(0, i) + '\u2026'
  }
  return s + ' '.repeat(n - width)
}

// Exactly n display cells: left-pad with spaces, or clip to n-1 chars + U+2026.
function padL (s, n) {
  s = (s === null || s === undefined) ? '' : String(s)
  const width = [...s].length
  if (width > n) {
    // Clip to n-1 chars + U+2026
    let count = 0
    let i = 0
    for (i = 0; i < s.length; i++) {
      if (count === n - 1) break
      count += [...s[i]].length
    }
    return s.substring(0, i) + '\u2026'
  }
  return ' '.repeat(n - width) + s
}

// Deterministic LCG: seed = (seed * 1664525 + 1013904223) >>> 0, return seed / 2**32.
function lcg (seed) {
  let s = seed >>> 0
  return function () {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

module.exports = { hbar, brailleArea, blockArea, gradPct, gradRow, fmtBytes, fmtRate, pad, padL, lcg }
