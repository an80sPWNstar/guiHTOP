'use strict'
const { lcg } = require('./widgets')

// Build the static fake dataset for the mockup. Seed the LCG with 20260908 and
// derive EVERY varying number from it - no Math.random, no Date.now, no new Date,
// so two runs are byte-identical.
//
// Return exactly this shape:
// {
//   clock: '14:22:07',
//   hosts: [ {name:'workstation', active:true, ok:true},
//            {name:'llm-server', active:false, ok:true},
//            {name:'media-server', active:false, ok:true},
//            {name:'pi-hole', active:false, ok:false} ],
//   host: { name:'workstation', os:'Ubuntu 26.04.1 LTS', kernel:'6.14.0-24-generic',
//           arch:'x86_64', ip:'192.168.1.100', uptime:'6d 04:11',
//           load:[2.14, 1.87, 1.62] },
//   cpu: { model:'AMD Ryzen Threadripper 3960X', phys:24, log:48,
//          freq:'3.79 GHz', temp:61, usage:<aggregate 0-100>,
//          perCore:[48 numbers 0-100], hist:[116 numbers 0-100] },
//   mem:  { totalKb:65877184, usedKb, buffersKb, cachedKb, availableKb, percent },
//   swap: { totalKb:8388608, usedKb, percent },
//   gpus: [ {index:0, name:'RTX 3090',    util, memUsed, memTotal:25769803776, temp, watts},
//           {index:1, name:'RTX 5070 Ti', util, memUsed, memTotal:17091788800, temp, watts},
//           {index:2, name:'RTX 5060 Ti', util, memUsed, memTotal:17091788800, temp, watts} ],
//   disks: [ {name:'nvme0n1', mount:'/',       readBps, writeBps, capUsed, capTotal, capPercent},
//            {name:'nvme1n1', mount:'/models', readBps, writeBps, capUsed, capTotal, capPercent},
//            {name:'sda',     mount:'/archive',readBps, writeBps, capUsed, capTotal, capPercent} ],
//   net: [ {name:'enp6s0',  rxBps, txBps, rxHist:[76 numbers 0-100], txHist:[76 numbers 0-100]},
//          {name:'docker0', rxBps, txBps, rxHist:[76 numbers], txHist:[76 numbers]} ],
//   procStats: { total:1284, running:3 },
//   processes: [ 13 entries of {pid, user, res, state, cpuPercent, memPercent, time, command} ],
// }
//
// res is in BYTES. state is the single letter R or S. time looks like '2:14.08'.
//
// Make it read like a real Threadripper workstation mid-AI-workload: CPU
// aggregate between 40 and 70 with a handful of pegged threads, RAM near 70
// percent, the 3090 at about 90 percent util and about 78 degrees, the two
// Blackwell cards lighter and cooler. cpu.hist and the net histories should look
// like plausible time series - drifting, with a couple of spikes - not white
// noise. Processes should be recognisable: llama-server, python running ComfyUI,
// node, chrome, systemd and so on, sorted by cpuPercent descending, and their
// command strings should include the argv tail.
function buildData () {
  const rng = lcg(20260908)
  const next = () => rng()

  const hosts = [
    { name: 'workstation', active: true, ok: true },
    { name: 'llm-server', active: false, ok: true },
    { name: 'media-server', active: false, ok: true },
    { name: 'pi-hole', active: false, ok: false }
  ]

  const host = {
    name: 'workstation',
    os: 'Ubuntu 26.04.1 LTS',
    kernel: '6.14.0-24-generic',
    arch: 'x86_64',
    ip: '192.168.1.100',
    uptime: '6d 04:11',
    load: [2.14, 1.87, 1.62]
  }

  const perCore = []
  let usageSum = 0
  for (let i = 0; i < 48; i++) {
    let val
    if (i < 4) {
      val = 90 + Math.floor(next() * 10)
    } else if (i < 12) {
      val = 40 + Math.floor(next() * 30)
    } else {
      val = 10 + Math.floor(next() * 40)
    }
    perCore.push(val)
    usageSum += val
  }
  const usage = Math.round(usageSum / 48)

  const hist = []
  let histVal = 50
  for (let i = 0; i < 116; i++) {
    histVal += (next() - 0.5) * 10
    if (i === 30 || i === 80) histVal += 20
    if (histVal < 0) histVal = 0
    if (histVal > 100) histVal = 100
    hist.push(Math.round(histVal))
  }

  const cpu = {
    model: 'AMD Ryzen Threadripper 3960X',
    phys: 24,
    log: 48,
    freq: '3.79 GHz',
    temp: 61,
    usage,
    perCore,
    hist
  }

  const totalKb = 65877184
  const percent = 70
  const usedKb = Math.round(totalKb * (percent / 100))
  const buffersKb = Math.round(totalKb * 0.05)
  const cachedKb = Math.round(totalKb * 0.15)
  const availableKb = totalKb - usedKb

  const mem = {
    totalKb,
    usedKb,
    buffersKb,
    cachedKb,
    availableKb,
    percent
  }

  const swapTotalKb = 8388608
  const swapUsedKb = Math.round(swapTotalKb * 0.1)
  const swapPercent = Math.round((swapUsedKb / swapTotalKb) * 100)

  const swap = {
    totalKb: swapTotalKb,
    usedKb: swapUsedKb,
    percent: swapPercent
  }

  const gpus = [
    {
      index: 0,
      name: 'RTX 3090',
      util: 90,
      memUsed: Math.round(25769803776 * 0.25),
      memTotal: 25769803776,
      temp: 78,
      watts: 280
    },
    {
      index: 1,
      name: 'RTX 5070 Ti',
      util: 45,
      memUsed: Math.round(17091788800 * 0.1),
      memTotal: 17091788800,
      temp: 55,
      watts: 120
    },
    {
      index: 2,
      name: 'RTX 5060 Ti',
      util: 30,
      memUsed: Math.round(17091788800 * 0.05),
      memTotal: 17091788800,
      temp: 50,
      watts: 90
    }
  ]

  const disks = [
    {
      name: 'nvme0n1',
      mount: '/',
      readBps: Math.round(next() * 500000000),
      writeBps: Math.round(next() * 200000000),
      capUsed: 400000000000,
      capTotal: 1000000000000,
      capPercent: 40
    },
    {
      name: 'nvme1n1',
      mount: '/models',
      readBps: Math.round(next() * 800000000),
      writeBps: Math.round(next() * 100000000),
      capUsed: 800000000000,
      capTotal: 2000000000000,
      capPercent: 40
    },
    {
      name: 'sda',
      mount: '/archive',
      readBps: Math.round(next() * 100000000),
      writeBps: Math.round(next() * 50000000),
      capUsed: 3000000000000,
      capTotal: 4000000000000,
      capPercent: 75
    }
  ]

  const makeHist = (len, base, variance) => {
    const arr = []
    let val = base
    for (let i = 0; i < len; i++) {
      val += (next() - 0.5) * variance
      if (val < 0) val = 0
      if (val > 100) val = 100
      arr.push(Math.round(val))
    }
    return arr
  }

  const net = [
    {
      name: 'enp6s0',
      rxBps: Math.round(next() * 100000000),
      txBps: Math.round(next() * 50000000),
      rxHist: makeHist(76, 50, 10),
      txHist: makeHist(76, 30, 8)
    },
    {
      name: 'docker0',
      rxBps: Math.round(next() * 20000000),
      txBps: Math.round(next() * 20000000),
      rxHist: makeHist(76, 20, 5),
      txHist: makeHist(76, 20, 5)
    }
  ]

  const procStats = {
    total: 1284,
    running: 3
  }

  const processes = [
    {
      pid: 1234,
      user: 'dev',
      res: 15000000000,
      state: 'R',
      cpuPercent: 45.2,
      memPercent: 22.5,
      time: '12:30.45',
      command: '/usr/bin/python3 /opt/comfyui/main.py --listen --port 8188'
    },
    {
      pid: 5678,
      user: 'dev',
      res: 8000000000,
      state: 'R',
      cpuPercent: 38.5,
      memPercent: 12.1,
      time: '8:15.20',
      command: '/home/dev/llama.cpp/build/bin/llama-server -m /models/llama-3-70b.gguf -c 8192'
    },
    {
      pid: 9012,
      user: 'dev',
      res: 2000000000,
      state: 'R',
      cpuPercent: 12.3,
      memPercent: 3.0,
      time: '2:14.08',
      command: '/usr/bin/node /home/dev/app/server.js'
    },
    {
      pid: 3456,
      user: 'dev',
      res: 1500000000,
      state: 'S',
      cpuPercent: 8.1,
      memPercent: 2.3,
      time: '1:05.30',
      command: '/usr/lib/firefox/firefox'
    },
    {
      pid: 7890,
      user: 'dev',
      res: 1200000000,
      state: 'S',
      cpuPercent: 5.4,
      memPercent: 1.8,
      time: '0:45.12',
      command: '/usr/bin/google-chrome-stable'
    },
    {
      pid: 1111,
      user: 'root',
      res: 500000000,
      state: 'S',
      cpuPercent: 2.1,
      memPercent: 0.8,
      time: '0:12.00',
      command: '/lib/systemd/systemd --system'
    },
    {
      pid: 2222,
      user: 'root',
      res: 300000000,
      state: 'S',
      cpuPercent: 1.5,
      memPercent: 0.5,
      time: '0:05.00',
      command: '/usr/sbin/sshd -D'
    },
    {
      pid: 3333,
      user: 'dev',
      res: 200000000,
      state: 'S',
      cpuPercent: 1.2,
      memPercent: 0.3,
      time: '0:03.00',
      command: '/usr/bin/bash'
    },
    {
      pid: 4444,
      user: 'dev',
      res: 150000000,
      state: 'S',
      cpuPercent: 0.8,
      memPercent: 0.2,
      time: '0:02.00',
      command: '/usr/bin/vim /home/dev/app/server.js'
    },
    {
      pid: 5555,
      user: 'root',
      res: 100000000,
      state: 'S',
      cpuPercent: 0.5,
      memPercent: 0.1,
      time: '0:01.00',
      command: '/usr/sbin/cron -f'
    },
    {
      pid: 6666,
      user: 'dev',
      res: 80000000,
      state: 'S',
      cpuPercent: 0.3,
      memPercent: 0.1,
      time: '0:00.50',
      command: '/usr/bin/htop'
    },
    {
      pid: 7777,
      user: 'dev',
      res: 50000000,
      state: 'S',
      cpuPercent: 0.2,
      memPercent: 0.1,
      time: '0:00.20',
      command: '/usr/bin/top'
    },
    {
      pid: 8888,
      user: 'root',
      res: 30000000,
      state: 'S',
      cpuPercent: 0.1,
      memPercent: 0.05,
      time: '0:00.10',
      command: '/usr/sbin/rsyslogd -n'
    }
  ]

  return {
    clock: '14:22:07',
    hosts,
    host,
    cpu,
    mem,
    swap,
    gpus,
    disks,
    net,
    procStats,
    processes
  }
}

module.exports = { buildData }
