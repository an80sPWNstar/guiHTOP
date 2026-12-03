const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const source = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'widgets', 'corvette-format.js'), 'utf8')
const { corvetteValues } = vm.runInNewContext(source + '\nCorvetteFormat')

test('Corvette lights rounded segment positions using the raw reading', () => {
  const below = corvetteValues({ cpu: { usage: 85.6, temp: 76 }, memory: { percent: 85 } })
  const at = corvetteValues({ cpu: { usage: 86 } })

  assert.equal(below.cpu, '86')
  assert.equal(below.wedge.length, 30)
  assert.equal(below.wedge[24].color, '#4C9AFF')
  assert.equal(below.wedge[25].position, 86)
  assert.equal(below.wedge[25].color, null)
  assert.equal(at.wedge[25].color, '#F5A623')
  assert.equal(below.coolant.length, 12)
  assert.equal(below.coolant[7].color, '#FF4757')
  assert.equal(below.fuel.length, 14)
  assert.equal(below.fuel[11].color, '#FF4757')
})

test('Corvette distinguishes missing readings from measured zero', () => {
  const missing = corvetteValues({ host: 'Fixture', cpu: { model: 'Unknown CPU' },
    system: { uptime: 3500, loadAvg: [null, 0, 0] } })
  assert.equal(missing.hostname, 'Fixture')
  assert.equal(missing.uptime, 'up 0h')
  assert.equal(missing.load, 'LOAD —')
  assert.equal(missing.model, '')
  assert.equal(missing.cpu, '—')
  assert.equal(missing.temperature, '—')
  assert.equal(missing.memory, '— / —')
  assert.ok([...missing.wedge, ...missing.coolant, ...missing.fuel].every(segment => segment.color === null))

  const zero = corvetteValues({ cpu: { usage: 0 }, system: { loadAvg: [0] } })
  assert.equal(zero.cpu, '0')
  assert.equal(zero.load, 'LOAD 0.00')
  assert.equal(zero.wedge[0].color, '#00D4AA')
  assert.ok(zero.wedge.slice(1).every(segment => segment.color === null))
})
