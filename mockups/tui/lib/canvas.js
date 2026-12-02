'use strict'
const { state } = require('./pal')

// Returns { w, h, cells: Array(w*h) } where each cell is
// { ch:' ', fg:state.P.val, bg:state.P.bg, bold:false }. Each cell a distinct object.
function makeCanvas (w, h) {
  const cells = []
  for (let i = 0; i < w * h; i++) {
    cells.push({ ch: ' ', fg: state.P.val, bg: state.P.bg, bold: false })
  }
  return { w, h, cells }
}

// Write one cell. Out-of-bounds x/y is ignored silently, never throws.
// fg defaults to state.P.val, bg defaults to state.P.bg, bold defaults to false.
function put (cv, x, y, ch, fg, bg, bold) {
  if (x < 0 || x >= cv.w || y < 0 || y >= cv.h) return
  const idx = y * cv.w + x
  const cell = cv.cells[idx]
  cell.ch = ch
  cell.fg = fg !== undefined ? fg : state.P.val
  cell.bg = bg !== undefined ? bg : state.P.bg
  cell.bold = bold !== undefined ? bold : false
}

// Write a string left to right starting at x,y using put(). Iterate with
// [...str] so astral/wide chars count as one cell. Returns x + [...str].length.
function text (cv, x, y, str, fg, bg, bold) {
  let curX = x
  if (str === null || str === undefined) return curX
  for (const ch of [...String(str)]) {
    put(cv, curX, y, ch, fg, bg, bold)
    curX++
  }
  return curX
}

// Rounded box. Corners U+256D U+256E U+2570 U+256F, horizontal U+2500,
// vertical U+2502, all in frameFg. The interior is NOT cleared.
// If title is a non-empty string, write it into the top edge starting at x+2
// in titleFg and bold, overwriting that many horizontal chars.
function box (cv, x, y, w, h, title, frameFg, titleFg) {
  const topL = '\u256D'
  const topR = '\u256E'
  const botL = '\u2570'
  const botR = '\u256F'
  const horiz = '\u2500'
  const vert = '\u2502'

  // Top edge
  put(cv, x, y, topL, frameFg)
  put(cv, x + w - 1, y, topR, frameFg)
  for (let i = 1; i < w - 1; i++) {
    put(cv, x + i, y, horiz, frameFg)
  }

  // Bottom edge
  put(cv, x, y + h - 1, botL, frameFg)
  put(cv, x + w - 1, y + h - 1, botR, frameFg)
  for (let i = 1; i < w - 1; i++) {
    put(cv, x + i, y + h - 1, horiz, frameFg)
  }

  // Vertical edges
  for (let j = 1; j < h - 1; j++) {
    put(cv, x, y + j, vert, frameFg)
    put(cv, x + w - 1, y + j, vert, frameFg)
  }

  // Title
  if (title && title.length > 0) {
    const titleLen = [...title].length
    let curX = x + 2
    for (const ch of [...title]) {
      put(cv, curX, y, ch, titleFg, undefined, true)
      curX++
    }
  }
}

module.exports = { makeCanvas, put, text, box }
