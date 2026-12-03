// Shared by the Electron, browser and Qt process panels.

// ── Columns / sorting ──────────────────────────
const COLUMNS = [
  { col: 'pid', label: 'PID', cls: 'num' },
  { col: 'user', label: 'USER', cls: '' },
  { col: 'cpu', label: 'CPU%', cls: 'num' },
  { col: 'mem', label: 'MEM%', cls: 'num' },
  { col: 'rss', label: 'RSS', cls: 'num' },
  { col: 'state', label: 'STATE', cls: '' },
  { col: 'time', label: 'TIME', cls: 'num' },
  { col: 'command', label: 'COMMAND', cls: '' },
]

const SORT_FIELDS = {
  pid: p => p.pid,
  user: p => p.user,
  cpu: p => p.cpuPercent,
  mem: p => p.memPercent,
  rss: p => (p.rss != null ? p.rss : p.memBytes),
  state: p => p.state,
  time: p => p.elapsedSecs,
  command: p => p.command,
}

function compareProcs(a, b, col, asc) {
  const get = SORT_FIELDS[col] || SORT_FIELDS.cpu
  let va = get(a)
  let vb = get(b)
  if (va == null) va = typeof vb === 'string' ? '' : -Infinity
  if (vb == null) vb = typeof va === 'string' ? '' : -Infinity
  if (typeof va === 'string' || typeof vb === 'string') {
    const cmp = String(va).localeCompare(String(vb))
    return asc ? cmp : -cmp
  }
  if (va < vb) return asc ? -1 : 1
  if (va > vb) return asc ? 1 : -1
  return 0
}

// Accepts either our canonical key ('cpu') or a header's display label ('CPU%', any case) —
// whatever seeded ui.sort.col, converge on the canonical key and write it back.
const LABEL_TO_COL = {}
COLUMNS.forEach(c => { LABEL_TO_COL[c.label.toLowerCase()] = c.col })
function normalizeSortCol(raw) {
  const key = raw == null ? '' : String(raw)
  if (SORT_FIELDS[key]) return key
  return LABEL_TO_COL[key.toLowerCase()] || 'cpu'
}

// ── Filter + tree build ────────────────────────
// Returns a flat render order: [{ process, depth, prefix, ctx }].
// Tree mode does a forest walk from ppid with a cycle guard (global visited-first check —
// a node already visited short-circuits before it can recurse back into itself).
function buildRows(processes, ui) {
  const filter = (ui.filterText || '').trim().toLowerCase()
  const byPid = new Map()
  processes.forEach(p => { if (p && p.pid != null) byPid.set(p.pid, p) })

  const matches = p => {
    if (!filter) return true
    const hay = ((p.name || '') + ' ' + (p.args || '') + ' ' + (p.user || '')).toLowerCase()
    return hay.includes(filter)
  }

  if (!ui.tree) {
    const list = processes.filter(matches)
      .slice()
      .sort((a, b) => compareProcs(a, b, ui.sort.col, ui.sort.asc))
    return list.map(p => ({ process: p, depth: 0, prefix: '', ctx: false }))
  }

  // parent/child map — ppid 0, self-parent, or an unknown ppid all mean "root"
  const childrenMap = new Map()
  processes.forEach(p => {
    const parent = p.ppid
    const validParent = parent && parent !== 0 && parent !== p.pid && byPid.has(parent)
    if (validParent) {
      if (!childrenMap.has(parent)) childrenMap.set(parent, [])
      childrenMap.get(parent).push(p)
    }
  })
  const hasParent = new Set()
  childrenMap.forEach(kids => kids.forEach(k => hasParent.add(k.pid)))
  const roots = processes.filter(p => !hasParent.has(p.pid))

  // keep-set: matches plus every ancestor of a match (dimmed as .ctx). No filter → keep everything.
  let keep = null
  if (filter) {
    keep = new Set()
    processes.forEach(p => { if (matches(p)) keep.add(p.pid) })
    processes.forEach(p => {
      if (!matches(p)) return
      let cur = p
      const seen = new Set([p.pid])
      for (let i = 0; i < processes.length; i++) {
        const parentPid = cur.ppid
        if (!parentPid || parentPid === cur.pid || !byPid.has(parentPid) || seen.has(parentPid)) break
        keep.add(parentPid)
        seen.add(parentPid)
        cur = byPid.get(parentPid)
      }
    })
  }

  const sortSiblings = list => list.slice().sort((a, b) => compareProcs(a, b, ui.sort.col, ui.sort.asc))

  const rows = []
  const visited = new Set()

  function walk(p, depth, prefix, isLast, isRootNode) {
    if (visited.has(p.pid)) return // cycle guard: already rendered, do not re-enter
    visited.add(p.pid)
    if (keep && !keep.has(p.pid)) return // not a match, not an ancestor of one — prune subtree
    const marker = isRootNode ? '' : (isLast ? '└─ ' : '├─ ')
    const rowPrefix = isRootNode ? '' : prefix + marker
    rows.push({ process: p, depth, prefix: rowPrefix, ctx: keep ? !matches(p) : false })
    const nextPrefix = isRootNode ? '' : prefix + (isLast ? '   ' : '│  ')
    const kids = sortSiblings(childrenMap.get(p.pid) || [])
    kids.forEach((child, i) => walk(child, depth + 1, nextPrefix, i === kids.length - 1, false))
  }

  sortSiblings(roots).forEach(r => walk(r, 0, '', true, true))
  // leftover: nodes solely part of a cycle with no root pointing in — force them visible too
  processes.forEach(p => { if (!visited.has(p.pid)) walk(p, 0, '', true, true) })

  return rows
}

const ProcessRows = { COLUMNS, normalizeSortCol, buildRows }
