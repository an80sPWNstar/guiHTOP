'use strict'
/* Builds the mockup showcase page. Renders both fidelity tiers and emits one
 * fixed-width cell per character, so a font that lacks braille and falls back
 * per-glyph cannot shear the grid. */
const fs = require('fs')
const path = require('path')

function renderCells (ascii) {
  // Fresh module graph per render: pal.state is module-level and the panels
  // module snapshots its data at require time.
  for (const k of Object.keys(require.cache)) {
    if (k.includes(path.sep + 'lib' + path.sep)) delete require.cache[k]
  }
  const { W, H, PAL16, state } = require('./lib/pal')
  if (ascii) { state.P = PAL16; state.ascii = true }
  const { makeCanvas } = require('./lib/canvas')
  const p = require('./lib/panels')
  const cv = makeCanvas(W, H)
  p.drawHeader(cv); p.drawCpu(cv); p.drawMem(cv); p.drawGpu(cv)
  p.drawProcs(cv); p.drawNetDisk(cv); p.drawFooter(cv)
  return cv
}

const esc = ch => ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === ' ' ? '&nbsp;' : ch

function toGrid (cv) {
  const rows = []
  for (let y = 0; y < cv.h; y++) {
    let out = ''
    for (let x = 0; x < cv.w; x++) {
      const c = cv.cells[y * cv.w + x]
      const style = `color:${c.fg}` + (c.bg && c.bg !== '#0b0f14' && c.bg !== '#000000' ? `;background:${c.bg}` : '') + (c.bold ? ';font-weight:700' : '')
      out += `<i style="${style}">${esc(c.ch)}</i>`
    }
    rows.push(`<div class="ln">${out}</div>`)
  }
  return rows.join('')
}

const truecolor = toGrid(renderCells(false))
const tty = toGrid(renderCells(true))

const html = `<title>guiHTOP Console</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;1,400&display=swap">
<style>
:root{
  --bg:#eceff2; --surface:#ffffff; --text:#12181f; --muted:#5a6b7a;
  --accent:#0d6e64; --border:#d3dae0; --rule:#e2e7ec;
  --term-bg:#0b0f14; --term-frame:#1b2733;
}
@media (prefers-color-scheme: dark){
  :root:not([data-theme="light"]){
    --bg:#0d1117; --surface:#151b23; --text:#d6deeb; --muted:#7d8fa0;
    --accent:#4ec9b0; --border:#232c38; --rule:#1c242e;
  }
}
:root[data-theme="dark"]{
  --bg:#0d1117; --surface:#151b23; --text:#d6deeb; --muted:#7d8fa0;
  --accent:#4ec9b0; --border:#232c38; --rule:#1c242e;
}
*{box-sizing:border-box}
body{
  margin:0; background:var(--bg); color:var(--text);
  font-family:"IBM Plex Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
  font-size:16px; line-height:1.6; -webkit-font-smoothing:antialiased;
}
.wrap{max-width:1180px; margin:0 auto; padding:56px 24px 96px; display:flex; flex-direction:column; gap:44px}
header{display:flex; flex-direction:column; gap:14px; padding-bottom:28px; border-bottom:1px solid var(--rule)}
.eyebrow{
  font-size:12px; letter-spacing:.14em; text-transform:uppercase;
  color:var(--accent); font-weight:600;
}
h1{margin:0; font-size:clamp(30px,4.4vw,44px); line-height:1.12; font-weight:600; letter-spacing:-.02em; text-wrap:balance}
.lede{margin:0; max-width:62ch; color:var(--muted); font-size:17px}
section{display:flex; flex-direction:column; gap:16px}
h2{margin:0; font-size:20px; font-weight:600; letter-spacing:-.01em}
h2 .tag{
  margin-left:10px; font-size:11px; font-weight:500; letter-spacing:.08em;
  text-transform:uppercase; color:var(--muted); border:1px solid var(--border);
  border-radius:3px; padding:3px 7px; vertical-align:2px;
}
.note{margin:0; max-width:70ch; color:var(--muted); font-size:15px}
.screen{
  background:var(--term-bg); border:1px solid var(--term-frame); border-radius:6px;
  padding:18px 20px; overflow-x:auto; overflow-y:hidden;
}
.screen .ln{
  font-family:"Cascadia Mono","DejaVu Sans Mono",Consolas,"Liberation Mono",Menlo,monospace;
  font-size:12px; line-height:1.28; white-space:pre; letter-spacing:0;
}
/* One fixed cell per character: a font missing braille falls back per glyph,
   and without this the differing advance width would shear the whole grid. */
.screen .ln i{display:inline-block; width:1ch; font-style:normal; overflow:hidden}
table{border-collapse:collapse; width:100%; font-size:15px}
th,td{text-align:left; padding:10px 14px; border-bottom:1px solid var(--rule); vertical-align:top}
th{font-size:12px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); font-weight:600}
td code{
  font-family:"Cascadia Mono",Consolas,monospace; font-size:13px;
  background:var(--surface); border:1px solid var(--border); border-radius:3px; padding:1px 5px;
}
.tablewrap{overflow-x:auto; border:1px solid var(--border); border-radius:6px; background:var(--surface)}
tbody tr:last-child td{border-bottom:none}
footer{color:var(--muted); font-size:14px; border-top:1px solid var(--rule); padding-top:24px}
</style>

<div class="wrap">
  <header>
    <div class="eyebrow">guiHTOP &middot; terminal frontend</div>
    <h1>The same dashboard, drawn in a terminal</h1>
    <p class="lede">A static mockup of guiHTOP's Electron dashboard rebuilt as a native console UI &mdash; no X, no Wayland, no browser. Rendered from the real panel geometry at 120&times;42 cells, driven by fake data shaped exactly like the collectors' live output.</p>
  </header>

  <section>
    <h2>Truecolor<span class="tag">SSH &middot; modern terminal</span></h2>
    <p class="note">Full 24-bit colour and braille sub-cell plotting &mdash; each graph cell packs 2&times;4 dots, so the CPU history gets 116 samples across 58 columns.</p>
    <div class="screen">${truecolor}</div>
  </section>

  <section>
    <h2>Fallback<span class="tag">physical tty1</span></h2>
    <p class="note">The console framebuffer gives 16 colours and no braille coverage, so the same layout degrades to eighth-block glyphs at one sample per column. Same code path, capability-detected at startup.</p>
    <div class="screen">${tty}</div>
  </section>

  <section>
    <h2>What carries over from the Electron app</h2>
    <div class="tablewrap">
      <table>
        <thead><tr><th>Layer</th><th>Status</th><th>Detail</th></tr></thead>
        <tbody>
          <tr><td><code>src/collectors/</code></td><td>Reused unchanged</td><td>~1,895 lines with zero Electron imports &mdash; /proc parsing, SSH transport, and the polling service that already fires <code>startHost(host, onData)</code> on a timer.</td></tr>
          <tr><td>Multi-host over SSH</td><td>Reused unchanged</td><td>Agentless; the remote box only needs sshd. The host tabs in the header are the same host list.</td></tr>
          <tr><td>Windows collector</td><td>Reused unchanged</td><td>Same per-host contract, so a Windows box can appear beside the Linux ones.</td></tr>
          <tr><td><code>renderer/</code> + <code>styles/</code></td><td>Replaced</td><td>~4,880 lines of DOM and CSS. The widget <em>concepts</em> map 1:1 onto terminal painters; only the paint is rewritten.</td></tr>
        </tbody>
      </table>
    </div>
  </section>

  <footer>Static mockup &mdash; fixed sample data, no live polling. Geometry and colour are production-accurate; every row is exactly 120 cells wide.</footer>
</div>
`

fs.writeFileSync(path.join(__dirname, 'artifact.html'), html)
console.log('wrote artifact.html  %d KB', Math.round(Buffer.byteLength(html) / 1024))
