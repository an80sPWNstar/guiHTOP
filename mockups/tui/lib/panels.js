'use strict'
const { W, H, state } = require('./pal')
const { put, text, box } = require('./canvas')
const w = require('./widgets')
const { buildData } = require('./data')

const D = buildData()

// Draw a braille area chart, or the block fallback when state.ascii is true.
// data is the full series; resample or slice it to cw*2 points for braille,
// or cw points for blocks.
// Nearest-neighbour resample of a series to exactly n points.
function resample (data, n) {
  if (!data || data.length === 0) return new Array(n).fill(0)
  if (data.length === n) return data
  const out = new Array(n)
  for (let i = 0; i < n; i++) {
    out[i] = data[Math.min(data.length - 1, Math.round(i * (data.length - 1) / (n - 1)))]
  }
  return out
}

function area (cv, x, y, cw, ch, data) {
  if (state.ascii) {
    w.blockArea(cv, x, y, cw, ch, resample(data, cw), w.gradRow)
  } else {
    w.brailleArea(cv, x, y, cw, ch, resample(data, cw * 2), w.gradRow)
  }
}

// header box at (0,0,120,3), title ' guiHTOP ', frame state.P.frame, title state.P.title.
// Row 1: host tabs from x=2 - the active host as a filled circle U+25CF plus a
// space plus its name, in state.P.title bold; the others as an open circle
// U+25CB plus name in state.P.dim, except a host with ok:false which uses
// state.P.r. Two spaces between tabs.
// Right side, ending at x=117: load, the three load numbers, a separator, up,
// the uptime, a separator, then the clock. The words load and up are in
// state.P.label, the numbers in state.P.val, and the U+2502 separators in
// state.P.frame. Compute the starting x so the last character lands on x=117.
function drawHeader (cv) {
  box(cv, 0, 0, 120, 3, ' guiHTOP ', state.P.frame, state.P.title)
  
  let x = 2
  const hosts = D.hosts
  const activeIdx = hosts.findIndex(h => h.active)
  
  for (let i = 0; i < hosts.length; i++) {
    const h = hosts[i]
    const isActive = i === activeIdx
    let char, color
    
    if (isActive) {
      char = '●'
      color = state.P.title
    } else if (!h.ok) {
      char = '○'
      color = state.P.r
    } else {
      char = '○'
      color = state.P.dim
    }
    
    put(cv, x, 1, char, color)
    x += 1
    put(cv, x, 1, ' ', color)
    x += 1
    const name = w.pad(h.name, 12)
    text(cv, x, 1, name, color)
    x += [...name].length
    
    if (i < hosts.length - 1) {
      text(cv, x, 1, '  ')
      x += 2
    }
  }
  
  const loadStr = `load ${D.host.load[0].toFixed(2)} ${D.host.load[1].toFixed(2)} ${D.host.load[2].toFixed(2)}`
  const upStr = `up ${D.host.uptime}`
  const clockStr = D.clock
  
  const parts = [
    ['load ', state.P.label],
    [D.host.load.map(v => v.toFixed(2)).join(' '), state.P.val],
    [' │ ', state.P.frame],
    ['up ', state.P.label],
    [D.host.uptime, state.P.val],
    [' │ ', state.P.frame],
    [D.clock, state.P.val],
  ]
  const rightWidth = parts.reduce((a, q) => a + [...q[0]].length, 0)
  let rx = 118 - rightWidth
  for (const [str, col] of parts) rx = text(cv, rx, 1, str, col)
}

// cpu box at (0,3,120,12), title ' CPU '.
// (2,4)  D.cpu.model, two spaces, 24C/48T, two spaces, the freq, two spaces,
//        the temp with a degree sign and C. Units and labels in state.P.label,
//        values in state.P.val, the temp coloured by w.gradPct.
// area() at x=2, y=5, cw=58, ch=8 from D.cpu.hist, coloured by w.gradRow.
// (61,5) the text 100 and (61,12) the text '  0', both in state.P.dim.
// U+2502 in state.P.frame at x=63 for every row 5 through 12.
// Thread grid at x=65, y=5: 48 threads, 6 per row, 8 rows. One cell is exactly
// 8 columns wide - a 2-digit zero-padded index in state.P.dim, then U+2595,
// then a 4-wide w.hbar coloured by w.gradPct, then U+258F - with ONE space
// between cells, so 6*8 + 5 = 53 and the last cell ends at x=117.
// Row r holds threads r*6 through r*6+5.
// (2,13) the word usage in state.P.label, then D.cpu.usage.toFixed(1) with a
//        percent sign, in the w.gradPct colour, bold.
function drawCpu (cv) {
  box(cv, 0, 3, 120, 12, ' CPU ', state.P.frame, state.P.title)
  
  const model = w.pad(D.cpu.model, 30)
  text(cv, 2, 4, model, state.P.val)
  text(cv, 2 + [...model].length, 4, '  ')
  text(cv, 2 + [...model].length + 2, 4, '24C/48T', state.P.label)
  text(cv, 2 + [...model].length + 2 + [...'24C/48T'].length, 4, '  ')
  text(cv, 2 + [...model].length + 2 + [...'24C/48T'].length + 2, 4, D.cpu.freq, state.P.val)
  text(cv, 2 + [...model].length + 2 + [...'24C/48T'].length + 2 + [...D.cpu.freq].length, 4, '  ')
  
  const tempStr = `${D.cpu.temp}°C`
  const tempColor = w.gradPct(D.cpu.temp)
  text(cv, 2 + [...model].length + 2 + [...'24C/48T'].length + 2 + [...D.cpu.freq].length + 2, 4, tempStr, tempColor)
  
  area(cv, 2, 5, 58, 8, D.cpu.hist)
  
  text(cv, 61, 5, '100', state.P.dim)
  text(cv, 61, 12, '  0', state.P.dim)
  
  for (let r = 5; r <= 12; r++) {
    put(cv, 64, r, '│', state.P.frame)
  }
  
  for (let r = 0; r < 8; r++) {
    let cx = 65
    for (let c = 0; c < 6; c++) {
      const idx = r * 6 + c
      const usage = D.cpu.perCore[idx]
      const idxStr = w.padL(String(idx).padStart(2, '0'), 2)
      text(cv, cx, 5 + r, idxStr, state.P.dim)
      cx += [...idxStr].length
      put(cv, cx, 5 + r, '▕', state.P.dim)
      cx += 1
      
      w.hbar(cv, cx, 5 + r, 4, usage, w.gradPct(usage), state.P.track)
      cx += 4
      
      put(cv, cx, 5 + r, '▏', state.P.dim)
      cx += 1
      
      if (c < 5) {
        put(cv, cx, 5 + r, ' ')
        cx += 1
      }
    }
  }
  
  text(cv, 2, 13, 'usage ', state.P.label)
  const usageStr = `${D.cpu.usage.toFixed(1)}%`
  text(cv, 2 + [...'usage '].length, 13, usageStr, w.gradPct(D.cpu.usage))
}

// mem box at (0,15,58,10), title ' MEMORY '. Interior x 2..55, y 16..23.
// (2,16)  RAM in state.P.label, then used and total via w.fmtBytes (multiply kB
//         by 1024) in state.P.val, then the percent right-aligned to end at
//         x=55, coloured by w.gradPct.
// (2,17)  a 52-wide STACKED bar built from U+2588 cells: first the used portion
//         in w.gradPct(mem.percent), then buffers in state.P.blue, then cached
//         in state.P.purple, then the remainder in state.P.track. Widths are
//         proportional to mem.totalKb and must sum to exactly 52.
// (2,18)  a legend: a U+2588 in the used colour then the word used, a U+2588 in
//         state.P.blue then the word buffers, a U+2588 in state.P.purple then
//         the word cached. Two spaces between groups, words in state.P.label.
// (2,20)  SWAP in state.P.label, used and total in state.P.val, percent
//         right-aligned to end at x=55.
// (2,21)  a 52-wide w.hbar for swap.percent in state.P.o.
// (2,23)  D.procStats.total then the word total, then D.procStats.running then
//         the word running - numbers in state.P.val, words in state.P.label.
function drawMem (cv) {
  box(cv, 0, 15, 58, 10, ' MEMORY ', state.P.frame, state.P.title)
  
  const mem = D.mem
  const usedBytes = mem.usedKb * 1024
  const totalBytes = mem.totalKb * 1024
  const usedStr = w.fmtBytes(usedBytes)
  const totalStr = w.fmtBytes(totalBytes)
  const percentStr = `${mem.percent}%`
  
  text(cv, 2, 16, 'RAM ', state.P.label)
  text(cv, 2 + [...'RAM '].length, 16, usedStr, state.P.val)
  text(cv, 2 + [...'RAM '].length + [...usedStr].length, 16, ' / ')
  text(cv, 2 + [...'RAM '].length + [...usedStr].length + 3, 16, totalStr, state.P.val)
  
  const percentX = 55 - [...percentStr].length + 1
  text(cv, percentX, 16, percentStr, w.gradPct(mem.percent))
  
  // Stacked bar
  const totalKb = mem.totalKb
  const usedKb = mem.usedKb
  const buffersKb = mem.buffersKb
  const cachedKb = mem.cachedKb
  const freeKb = totalKb - usedKb - buffersKb - cachedKb
  
  const wUsed = Math.round((usedKb / totalKb) * 52)
  const wBuffers = Math.round((buffersKb / totalKb) * 52)
  const wCached = Math.round((cachedKb / totalKb) * 52)
  const wFree = 52 - wUsed - wBuffers - wCached
  
  let bx = 2
  const usedColor = w.gradPct(mem.percent)
  text(cv, bx, 17, '█'.repeat(wUsed), usedColor)
  bx += wUsed
  text(cv, bx, 17, '█'.repeat(wBuffers), state.P.blue)
  bx += wBuffers
  text(cv, bx, 17, '█'.repeat(wCached), state.P.purple)
  bx += wCached
  text(cv, bx, 17, '█'.repeat(wFree), state.P.track)
  
  // Legend
  let lx = 2
  put(cv, lx, 18, '█', usedColor)
  lx += 1
  text(cv, lx, 18, ' used', state.P.label)
  lx += [...' used'].length
  text(cv, lx, 18, '  ')
  lx += 2
  put(cv, lx, 18, '█', state.P.blue)
  lx += 1
  text(cv, lx, 18, ' buffers', state.P.label)
  lx += [...' buffers'].length
  text(cv, lx, 18, '  ')
  lx += 2
  put(cv, lx, 18, '█', state.P.purple)
  lx += 1
  text(cv, lx, 18, ' cached', state.P.label)
  
  // Swap
  const swap = D.swap
  const swapUsedStr = w.fmtBytes(swap.usedKb * 1024)
  const swapTotalStr = w.fmtBytes(swap.totalKb * 1024)
  const swapPercentStr = `${swap.percent}%`
  
  text(cv, 2, 20, 'SWAP ', state.P.label)
  text(cv, 2 + [...'SWAP '].length, 20, swapUsedStr, state.P.val)
  text(cv, 2 + [...'SWAP '].length + [...swapUsedStr].length, 20, ' / ')
  text(cv, 2 + [...'SWAP '].length + [...swapUsedStr].length + 3, 20, swapTotalStr, state.P.val)
  
  const swapPercentX = 55 - [...swapPercentStr].length + 1
  text(cv, swapPercentX, 20, swapPercentStr, state.P.o)
  
  w.hbar(cv, 2, 21, 52, swap.percent, state.P.o, state.P.track)
  
  text(cv, 2, 23, `${D.procStats.total}`, state.P.val)
  text(cv, 2 + [...`${D.procStats.total}`].length, 23, ' total, ', state.P.label)
  text(cv, 2 + [...`${D.procStats.total}`].length + [...' total, '].length, 23, `${D.procStats.running}`, state.P.val)
  text(cv, 2 + [...`${D.procStats.total}`].length + [...' total, '].length + [...`${D.procStats.running}`].length, 23, ' running', state.P.label)
}

// gpu box at (58,15,62,10), title ' GPU '. Interior x 60..117, y 16..23.
// Three GPUs, two rows each: rows 16-17, 18-19, 20-21. Rows 22 and 23 stay empty.
// Row A: the index in state.P.dim at x=60, then w.pad(name,12) in state.P.val,
//        then a 20-wide w.hbar of util coloured by w.gradPct, then
//        w.padL(util + '%', 4) in that same colour, then the temp with a degree
//        sign and C - state.P.r above 75, state.P.o above 65, else state.P.g -
//        then the watts with a W in state.P.label.
// Row B: starting at x=63, the word VRAM in state.P.label, then
//        w.fmtBytes(memUsed) a slash w.fmtBytes(memTotal) in state.P.val, then a
//        20-wide w.hbar of memUsed over memTotal in state.P.purple, then that
//        percent in state.P.dim. Nothing may be written past x=117.
function drawGpu (cv) {
  box(cv, 58, 15, 62, 10, ' GPU ', state.P.frame, state.P.title)
  
  for (let i = 0; i < D.gpus.length; i++) {
    const gpu = D.gpus[i]
    const rowA = 16 + i * 2
    const rowB = 17 + i * 2
    
    // Row A
    text(cv, 60, rowA, `${i}`, state.P.dim)
    const nameStr = w.pad(' ' + gpu.name, 13)
    text(cv, 60 + [...`${i}`].length, rowA, nameStr, state.P.val)
    
    const utilColor = w.gradPct(gpu.util)
    w.hbar(cv, 60 + [...`${i}`].length + [...nameStr].length, rowA, 20, gpu.util, utilColor, state.P.track)
    
    const utilStr = w.padL(`${gpu.util}%`, 5)
    text(cv, 60 + [...`${i}`].length + [...nameStr].length + 20, rowA, utilStr, utilColor)
    
    let tempColor = state.P.g
    if (gpu.temp > 75) tempColor = state.P.r
    else if (gpu.temp > 65) tempColor = state.P.o
    
    const tempStr = ` ${gpu.temp}°C`
    text(cv, 60 + [...`${i}`].length + [...nameStr].length + 20 + [...utilStr].length, rowA, tempStr, tempColor)
    
    const wattsStr = ` ${gpu.watts}W`
    text(cv, 60 + [...`${i}`].length + [...nameStr].length + 20 + [...utilStr].length + [...tempStr].length, rowA, wattsStr, state.P.label)
    
    // Row B
    let bx = 63
    text(cv, bx, rowB, 'VRAM ', state.P.label)
    bx += [...'VRAM '].length
    
    const memUsedStr = w.fmtBytes(gpu.memUsed)
    text(cv, bx, rowB, memUsedStr, state.P.val)
    bx += [...memUsedStr].length
    text(cv, bx, rowB, ' / ')
    bx += 3
    const memTotalStr = w.fmtBytes(gpu.memTotal) + ' '
    text(cv, bx, rowB, memTotalStr, state.P.val)
    bx += [...memTotalStr].length
    
    const memPercent = gpu.memTotal > 0 ? (gpu.memUsed / gpu.memTotal) * 100 : 0
    w.hbar(cv, bx, rowB, 20, memPercent, state.P.purple, state.P.track)
    bx += 20
    
    const memPercentStr = ` ${Math.round(memPercent)}%`
    text(cv, bx, rowB, memPercentStr, state.P.dim)
  }
}

// procs box at (0,25,78,16), title ' PROCESSES '. Interior x 2..75, y 26..39.
// Header row at y=26 in state.P.label, bold, with the same column layout as the
// data rows. Columns, one space between each, in order:
//   PID via w.padL(...,5), USER via w.pad(...,8), RES via w.padL(...,6),
//   the state letter (1), CPU% via w.padL(...,5), MEM% via w.padL(...,5),
//   TIME+ via w.padL(...,8), then COMMAND via w.pad(...,29).
// Starting at x=2 that is 5+1+8+1+6+1+1+1+5+1+5+1+8+1+29 = 74, ending at x=75.
// Rows y=27 through y=39 hold the 13 entries of D.processes. PID in state.P.dim,
// USER in state.P.cyan, RES in state.P.val, the state letter R in state.P.g and
// S in state.P.dim, CPU% and MEM% coloured by w.gradPct, TIME+ in state.P.label.
// For COMMAND, render the program name (up to the first space) in state.P.val
// and everything after it in state.P.dim, all within the 29 columns.
// The THIRD data row, index 2, is the selected row: every cell from x=2 to x=75
// on that row gets background state.P.frame, including the spaces between columns.
function drawProcs (cv) {
  box(cv, 0, 25, 78, 16, ' PROCESSES ', state.P.frame, state.P.title)
  
  const header = [
    { label: 'PID', pad: 'padL', width: 5 },
    { label: 'USER', pad: 'pad', width: 8 },
    { label: 'RES', pad: 'padL', width: 6 },
    { label: 'S', pad: 'padL', width: 1 },
    { label: 'CPU%', pad: 'padL', width: 5 },
    { label: 'MEM%', pad: 'padL', width: 5 },
    { label: 'TIME+', pad: 'padL', width: 8 },
    { label: 'COMMAND', pad: 'pad', width: 29 }
  ]
  
  let hx = 2
  for (const col of header) {
    text(cv, hx, 26, w[col.pad](col.label, col.width), state.P.label)
    hx += col.width + 1
  }
  
  for (let i = 0; i < 13; i++) {
    const p = D.processes[i]
    const row = 27 + i
    let px = 2
    
    const isSel = i === 2
    if (isSel) {
      // Background for selected row
      for (let cx = 2; cx <= 75; cx++) {
        put(cv, cx, row, ' ', state.P.frame)
      }
    }
    
    const pidStr = w.padL(String(p.pid), 5)
    text(cv, px, row, pidStr, state.P.dim)
    px += 5 + 1
    
    const userStr = w.pad(p.user, 8)
    text(cv, px, row, userStr, state.P.cyan)
    px += 8 + 1
    
    const resStr = w.padL(w.fmtBytes(p.res), 6)
    text(cv, px, row, resStr, state.P.val)
    px += 6 + 1
    
    const stateStr = w.padL(p.state, 1)
    const stateColor = p.state === 'R' ? state.P.g : state.P.dim
    text(cv, px, row, stateStr, stateColor)
    px += 1 + 1
    
    const cpuStr = w.padL(p.cpuPercent.toFixed(1), 5)
    text(cv, px, row, cpuStr, w.gradPct(p.cpuPercent))
    px += 5 + 1
    
    const memStr = w.padL(p.memPercent.toFixed(1), 5)
    text(cv, px, row, memStr, w.gradPct(p.memPercent))
    px += 5 + 1
    
    const timeStr = w.padL(p.time, 8)
    text(cv, px, row, timeStr, state.P.label)
    px += 8 + 1
    
    const cmdParts = p.command.split(' ')
    const progName = cmdParts[0] || ''
    const args = cmdParts.slice(1).join(' ')
    
    const progStr = w.pad(progName, 29)
    text(cv, px, row, progStr, state.P.val)
    
    if (args) {
      const remainingWidth = 29 - [...progStr].length
      if (remainingWidth > 0) {
        const argsStr = w.pad(args, remainingWidth)
        text(cv, px + [...progStr].length, row, argsStr, state.P.dim)
      }
    }
  }
}

// netdisk box at (78,25,42,16), title ' NETWORK / DISK '. Interior x 80..117, y 26..39.
// (80,26) the word NETWORK in state.P.title, bold.
// (80,27) D.net[0].name in state.P.val; then right-aligned to end at x=117 a
//         down arrow U+2193, a space and w.fmtRate(rxBps) in state.P.g, two
//         spaces, an up arrow U+2191, a space and w.fmtRate(txBps) in state.P.blue.
// area() at x=80, y=28, cw=38, ch=3 from D.net[0].rxHist, coloured by w.gradRow.
// (80,32) the words DISK I/O in state.P.title, bold.
// For disk i in 0,1,2 at row y = 33 + i*2, starting at x=80:
//   w.pad(name,8) in state.P.val, the letter R in state.P.label then
//   w.fmtRate(readBps) in state.P.g, then the letter W in state.P.label then
//   w.fmtRate(writeBps) in state.P.y.
// And at row y = 34 + i*2, starting at x=82:
//   the mount in state.P.dim, then a 10-wide w.hbar of capPercent coloured by
//   w.gradPct, then w.fmtBytes(capUsed) a slash w.fmtBytes(capTotal) in state.P.dim.
// Nothing may be written past x=117 or below y=39.
function drawNetDisk (cv) {
  box(cv, 78, 25, 42, 16, ' NETWORK / DISK ', state.P.frame, state.P.title)
  
  text(cv, 80, 26, 'NETWORK', state.P.title)
  
  const net = D.net[0]
  text(cv, 80, 27, net.name, state.P.val)
  
  const downStr = `↓ ${w.fmtRate(net.rxBps)}`
  const upStr = `↑ ${w.fmtRate(net.txBps)}`
  const rightSide = `${downStr}  ${upStr}`
  
  const rightWidth = [...rightSide].length
  let rx = 117 - rightWidth + 1
  if (rx < 80 + [...net.name].length + 1) rx = 80 + [...net.name].length + 1
  
  // Color the right side parts
  const downArrow = '↓'
  const space1 = ' '
  const downRate = w.fmtRate(net.rxBps)
  const space2 = '  '
  const upArrow = '↑'
  const space3 = ' '
  const upRate = w.fmtRate(net.txBps)
  
  let rpx = rx
  put(cv, rpx, 27, downArrow, state.P.g)
  rpx += 1
  put(cv, rpx, 27, space1, state.P.g)
  rpx += 1
  text(cv, rpx, 27, downRate, state.P.g)
  rpx += [...downRate].length
  text(cv, rpx, 27, space2, state.P.g)
  rpx += 2
  put(cv, rpx, 27, upArrow, state.P.blue)
  rpx += 1
  put(cv, rpx, 27, space3, state.P.blue)
  rpx += 1
  text(cv, rpx, 27, upRate, state.P.blue)
  
  area(cv, 80, 28, 38, 3, net.rxHist, w.gradRow)
  
  text(cv, 80, 32, 'DISK I/O', state.P.title)
  
  for (let i = 0; i < 3; i++) {
    const disk = D.disks[i]
    const rowA = 33 + i * 2
    const rowB = 34 + i * 2
    
    const nameStr = w.pad(disk.name, 8)
    text(cv, 80, rowA, nameStr, state.P.val)
    
    const rLabel = 'R'
    text(cv, 80 + [...nameStr].length, rowA, rLabel, state.P.label)
    
    const readStr = ' ' + w.fmtRate(disk.readBps) + ' '
    text(cv, 80 + [...nameStr].length + 1, rowA, readStr, state.P.g)
    
    const wLabel = 'W'
    text(cv, 80 + [...nameStr].length + 1 + [...readStr].length, rowA, wLabel, state.P.label)
    
    const writeStr = ' ' + w.fmtRate(disk.writeBps)
    text(cv, 80 + [...nameStr].length + 1 + [...readStr].length + 1, rowA, writeStr, state.P.y)
    
    if (rowB <= 39) {
      let bx = 82
      const mountStr = w.pad(disk.mount, 9)
      text(cv, bx, rowB, mountStr, state.P.dim)
      bx += [...mountStr].length
      
      w.hbar(cv, bx, rowB, 10, disk.capPercent, w.gradPct(disk.capPercent), state.P.track)
      bx += 10
      
      const capUsedStr = ' ' + w.fmtBytes(disk.capUsed)
      text(cv, bx, rowB, capUsedStr, state.P.dim)
      bx += [...capUsedStr].length
      text(cv, bx, rowB, ' / ')
      bx += 3
      const capTotalStr = w.fmtBytes(disk.capTotal)
      text(cv, bx, rowB, capTotalStr, state.P.dim)
    }
  }
}

// footer on row 41, no box. Starting at x=1, pairs of a key and a word, with the
// key in state.P.val bold and the word in state.P.label, one space between the
// key and its word and two spaces between pairs:
//   F1 Help, F2 Setup, F3 Search, F4 Filter, F5 Tree, F6 Sort, F7 Nice-,
//   F8 Nice+, F9 Kill, F10 Quit
// Then, right-aligned to end at x=118, the key Tab in state.P.val bold, a space,
// and the words 'switch host' in state.P.label.
function drawFooter (cv) {
  const pairs = [
    ['F1', 'Help'],
    ['F2', 'Setup'],
    ['F3', 'Search'],
    ['F4', 'Filter'],
    ['F5', 'Tree'],
    ['F6', 'Sort'],
    ['F7', 'Nice-'],
    ['F8', 'Nice+'],
    ['F9', 'Kill'],
    ['F10', 'Quit']
  ]
  
  let x = 1
  for (const [key, word] of pairs) {
    text(cv, x, 41, key, state.P.val)
    x += [...key].length
    put(cv, x, 41, ' ')
    x += 1
    text(cv, x, 41, word, state.P.label)
    x += [...word].length
    if (pairs.indexOf([key, word]) < pairs.length - 1) {
      text(cv, x, 41, '  ')
      x += 2
    }
  }
  
  const rightStr = `Tab switch host`
  const rightWidth = [...rightStr].length
  let rx = 118 - rightWidth + 1
  if (rx < x) rx = x
  
  text(cv, rx, 41, 'Tab', state.P.val)
  put(cv, rx + [...'Tab'].length, 41, ' ')
  text(cv, rx + [...'Tab'].length + 1, 41, 'switch host', state.P.label)
}

module.exports = { drawHeader, drawCpu, drawMem, drawGpu, drawProcs, drawNetDisk, drawFooter }
