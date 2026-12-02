// Emits assets/icon.svg — the F3 mark: ramp-filled H over a dim per-core heat grid, on a CPU die.
// Regenerate with: node design/gen-icon-svg.js
const fs = require('fs');
const path = require('path');

const T = '#00D4AA', A = '#F5A623', R = '#FF4757';
const HEAT = [
  T, T, A, T, R,
  A, R, A, T, T,
  T, A, R, R, A,
  T, T, T, A, R,
  A, T, A, T, T,
];
const DIM = 0.18;          // heat cells sit under the glyph, so they stay faint
const CELL = 18, GAP = 6;  // 5x5 grid = 114px, centred in the 124px die

const pins = () => {
  let out = '';
  for (let i = 0; i < 4; i++) {
    const o = 80 + i * 22;
    out +=
      `\n    <rect x="${o}" y="46" width="10" height="22" rx="4"/>` +
      `\n    <rect x="${o}" y="188" width="10" height="22" rx="4"/>` +
      `\n    <rect x="46" y="${o}" width="22" height="10" rx="4"/>` +
      `\n    <rect x="188" y="${o}" width="22" height="10" rx="4"/>`;
  }
  return out;
};

const cores = () => {
  const span = 5 * CELL + 4 * GAP;
  const origin = 128 - span / 2;
  return HEAT.map((c, i) => {
    const x = origin + (i % 5) * (CELL + GAP);
    const y = origin + Math.floor(i / 5) * (CELL + GAP);
    return `\n    <rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="4" fill="${c}"/>`;
  }).join('');
};

// H glyph: legs at 88/146, 96 tall, 22 wide; crossbar 36 wide at y=117
const glyph = `
    <rect x="88" y="80" width="22" height="96" rx="8"/>
    <rect x="146" y="80" width="22" height="96" rx="8"/>
    <rect x="110" y="117" width="36" height="22"/>`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <title>guiHTOP</title>
  <defs>
    <linearGradient id="plate" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0C1424"/>
      <stop offset="1" stop-color="#04070E"/>
    </linearGradient>
    <!-- one icon-wide ramp: every shape samples teal/amber/red by height -->
    <linearGradient id="ramp" gradientUnits="userSpaceOnUse" x1="128" y1="200" x2="128" y2="56">
      <stop offset="0" stop-color="#00D4AA"/>
      <stop offset="0.55" stop-color="#F5A623"/>
      <stop offset="1" stop-color="#FF4757"/>
    </linearGradient>
  </defs>

  <rect x="6" y="6" width="244" height="244" rx="58" fill="url(#plate)"/>
  <rect x="6.5" y="6.5" width="243" height="243" rx="57.5" fill="none"
        stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="1.5"/>

  <g fill="#FFFFFF" fill-opacity="0.22">${pins()}
  </g>

  <rect x="66" y="66" width="124" height="124" rx="18" fill="#FFFFFF" fill-opacity="0.05"
        stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="3"/>

  <g fill-opacity="${DIM}">${cores()}
  </g>

  <g fill="url(#ramp)">${glyph}
  </g>
</svg>
`;

const out = path.join(__dirname, '..', 'assets', 'icon.svg');
fs.writeFileSync(out, svg);
console.log('wrote', out, svg.length, 'bytes');
