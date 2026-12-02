'use strict'
/* guiHTOP TUI mockup — static dashboard, fake data, ANSI or HTML out.
 *   node tui-mockup.js          truecolor ANSI (modern terminal / SSH)
 *   node tui-mockup.js --tty    16-colour + block glyphs (physical tty1)
 *   node tui-mockup.js --html   HTML fragment
 */
const argv = process.argv.slice(2)

const { W, H, PAL16, state } = require('./lib/pal')
if (argv.includes('--tty')) { state.P = PAL16; state.ascii = true }

const { makeCanvas } = require('./lib/canvas')
const { toAnsi, toHtml } = require('./lib/emit')
const p = require('./lib/panels')

const cv = makeCanvas(W, H)
p.drawHeader(cv)
p.drawCpu(cv)
p.drawMem(cv)
p.drawGpu(cv)
p.drawProcs(cv)
p.drawNetDisk(cv)
p.drawFooter(cv)

process.stdout.write(argv.includes('--html') ? toHtml(cv) : toAnsi(cv))
process.stdout.write('\n')
