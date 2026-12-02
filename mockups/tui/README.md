# guiHTOP TUI mockup

A **static mockup** of guiHTOP's dashboard rebuilt as a native console UI — no X,
no Wayland, no Electron. Renders the real panel geometry at 120×42 cells using
fake data shaped exactly like the live collector contract in `docs/dash-spec.md`.

Built 2026-09-08.

## Run it

```
node tui-mockup.js          # truecolor ANSI  (SSH / modern terminal)
node tui-mockup.js --tty    # 16 colours + block glyphs (physical tty1)
node tui-mockup.js --html   # HTML fragment
node build-artifact.js      # writes artifact.html — both variants, one page
```

Zero dependencies, Node 18+.

## Why two variants

The physical console and an SSH session are genuinely different targets:

| | tty1 (`TERM=linux`) | SSH / modern terminal |
|---|---|---|
| Colours | 16 | 24-bit truecolor |
| Braille (U+28xx) | absent from default console fonts | fine |
| Graph resolution | 1 sample/column via `▁▂▃▄▅▆▇█` | 2×4 dots/cell via braille |

`--tty` swaps `state.P` to `PAL16` and routes `area()` through `blockArea`
instead of `brailleArea`. In a real build that flag becomes a capability probe at
startup. Installing `kmscon` or `fbterm` on the server gets truecolor + full
Unicode on the physical console, making the fallback unnecessary there.

## Layout

Fixed coordinates, no layout engine. 3 + 12 + 10 + 16 + 1 = 42 rows.

| Panel | x | y | w | h |
|---|---|---|---|---|
| header | 0 | 0 | 120 | 3 |
| cpu | 0 | 3 | 120 | 12 |
| mem | 0 | 15 | 58 | 10 |
| gpu | 58 | 15 | 62 | 10 |
| procs | 0 | 25 | 78 | 16 |
| netdisk | 78 | 25 | 42 | 16 |
| footer | row 41, no box | | | |

## Files

| File | Role |
|---|---|
| `lib/pal.js` | constants + palettes + mutable `state` (`P`, `ascii`) |
| `lib/canvas.js` | cell buffer, `put` / `text` / `box` |
| `lib/widgets.js` | bars, braille + block area charts, formatters, LCG |
| `lib/emit.js` | ANSI and HTML emitters |
| `lib/data.js` | `buildData()` — seeded fake dataset |
| `lib/panels.js` | the seven panel painters |
| `tui-mockup.js` | entry point |
| `build-artifact.js` | showcase page builder |

`lib/data.js` is seeded (`20260908`) so every run is byte-identical.

## Turning this into the real thing

The reason this is cheap: **`src/collectors/` has zero Electron imports.** ~1,895
lines — `/proc` parsing, SSH transport, and `startHost(hostEntry, onData, opts)`
which already fires a callback with a metrics object per tick — port untouched.
Only `renderer/` + `styles/` (~4,880 lines of DOM/CSS) is replaced.

To make it live:

1. Replace `buildData()` with a subscription to `startHost`, keeping the same
   object shape (it already mirrors `docs/dash-spec.md`).
2. Add a back-buffer diff in `emit.js` — repaint only changed cells — and
   `process.stdout.write` with cursor addressing instead of full redraws.
3. Handle `SIGWINCH` for resize; the fixed coordinates need a minimum-size guard
   and a reflow (or a "terminal too small" panel below ~120×42).
4. Raw-mode keyboard: F-keys, Tab for host switching, arrows for row selection.
   The footer already advertises the htop keymap.
5. Capability probe at startup for the `--tty` decision (`TERM`, `COLORTERM`,
   and a braille-coverage assumption).

### Known gaps in the mockup

- Selected-row highlight is row index 2, hardcoded.
- Process list is 13 fixed rows; no scrolling, sorting, or tree mode.
- `procStats.running` (3) is made to agree with the data by hand.
- Long values rely on `pad`/`padL` clipping with `…`; the CPU model at 30 cells
  and host tabs at 12 are the tightest fields.
