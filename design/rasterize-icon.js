// Rasterizes assets/icon.svg to a PNG set and packs assets/icon.ico.
// Runs under Electron (Chromium does the SVG rendering; nothing else on this box can).
//   $env:ELECTRON_RUN_AS_NODE = $null
//   node_modules\electron\dist\electron.exe design\rasterize-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SIZES = [16, 24, 32, 48, 64, 128, 256, 512];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const ROOT = path.join(__dirname, '..');
const SVG = path.join(ROOT, 'assets', 'icon.svg');
const OUTDIR = path.join(ROOT, 'assets', 'icons');
const PAGE = path.join(OUTDIR, '.render.html');

// The SVG is inlined so the page needs no second fetch, and the <img> tracks the
// viewport: one window is loaded once and resized per size. Loading a second URL
// into a fresh window aborts with ERR_FAILED, so the window is never reloaded.
function writePage(svg) {
  const b64 = Buffer.from(svg).toString('base64');
  fs.writeFileSync(PAGE,
    `<!doctype html><meta charset="utf-8">
     <style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}
     img{display:block;position:absolute;top:0;left:0}</style>
     <img id="ico" src="data:image/svg+xml;base64,${b64}" width="256" height="256">`);
}

const settle = ms => new Promise(r => setTimeout(r, ms));

app.disableHardwareAcceleration();
// This box runs at 200% display scale, so an unpinned capture comes back 2x the
// requested size. Pin the scale factor: 1 CSS px must equal 1 output px.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('high-dpi-support', '1');

app.whenReady().then(async () => {
  fs.mkdirSync(OUTDIR, { recursive: true });
  writePage(fs.readFileSync(SVG, 'utf8'));

  // Windows clamps window size (a 16px window comes back 32px), so the window stays
  // large and each size is produced by sizing the <img> and capturing that rect.
  const win = new BrowserWindow({
    width: 560, height: 560, show: false, frame: false, transparent: true,
    useContentSize: true, webPreferences: { offscreen: true, backgroundThrottling: false },
  });
  await win.loadFile(PAGE);
  await settle(250);

  const pngs = new Map();
  for (const size of SIZES) {
    // IIFE: executeJavaScript reuses one context, so a bare `const` collides on call two
    await win.webContents.executeJavaScript(
      `(() => { const i = document.getElementById('ico');
                i.width = ${size}; i.height = ${size}; return i.width; })()`);
    await settle(150);
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
    const png = img.toPNG();
    const got = img.getSize();
    if (got.width !== size || got.height !== size) {
      throw new Error(`captured ${got.width}x${got.height} for a ${size}px request`);
    }
    fs.writeFileSync(path.join(OUTDIR, `icon-${size}.png`), png);
    pngs.set(size, png);
    console.log(`icon-${size}.png  ${png.length} bytes`);
  }
  win.destroy();

  fs.copyFileSync(path.join(OUTDIR, 'icon-256.png'), path.join(ROOT, 'assets', 'icon.png'));
  fs.rmSync(PAGE, { force: true });

  // ICO: 6-byte header, 16-byte directory entry per image, then PNG payloads (Vista+ format).
  const entries = ICO_SIZES.map(size => ({ size, png: pngs.get(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);              // reserved
  header.writeUInt16LE(1, 2);              // type 1 = icon
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(16 * entries.length);
  let offset = header.length + dir.length;
  entries.forEach((e, i) => {
    const o = i * 16;
    dir[o] = e.size >= 256 ? 0 : e.size;   // 0 means 256
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir.writeUInt16LE(1, o + 4);           // color planes
    dir.writeUInt16LE(32, o + 6);          // bits per pixel
    dir.writeUInt32LE(e.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
  });

  const ico = Buffer.concat([header, dir, ...entries.map(e => e.png)]);
  fs.writeFileSync(path.join(ROOT, 'assets', 'icon.ico'), ico);
  console.log(`icon.ico  ${ico.length} bytes  (${ICO_SIZES.join(', ')})`);

  app.quit();
}).catch(err => {
  console.error('rasterize failed:', err);
  app.exit(1);
});
