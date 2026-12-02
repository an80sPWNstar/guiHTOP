'use strict'
const W = 120, H = 42
const PAL = {
  bg:'#0b0f14', frame:'#22303d', title:'#4ec9b0', label:'#6b8296', val:'#d6deeb',
  dim:'#4a5f70', track:'#172230', g:'#3fb950', y:'#d7b52a', o:'#e08c3b',
  r:'#f85149', blue:'#58a6ff', cyan:'#39c5cf', purple:'#a371f7', pink:'#f778ba',
}
const PAL16 = {
  bg:'#000000', frame:'#7f7f7f', title:'#00cdcd', label:'#7f7f7f', val:'#e5e5e5',
  dim:'#555555', track:'#1c1c1c', g:'#00cd00', y:'#cdcd00', o:'#cdcd00',
  r:'#cd0000', blue:'#5c5cff', cyan:'#00cdcd', purple:'#cd00cd', pink:'#cd00cd',
}
const EIGHTH = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']
const BLOCKS = ['▁','▂','▃','▄','▅','▆','▇','█']
// Mutable. Read state.P / state.ascii at CALL TIME so --tty can swap them.
const state = { P: PAL, ascii: false }
module.exports = { W, H, PAL, PAL16, EIGHTH, BLOCKS, state }
