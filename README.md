# 페달 블록 (working title)

A falling-block puzzle played on a stationary bike. This is a prototype for testing five ways of linking pedaling to the puzzle (V1–V5). The design rationale is in the variations doc. The UI is in Korean.

## Run

No build step and no dependencies.

```bash
node server.js   # http://localhost:5173
```

Open the page in Chrome or Edge. Web Bluetooth for the pedal only works on `localhost` or HTTPS.

## Controls

| Action | Keyboard | Gamepad (standard mapping, assumed) |
| --- | --- | --- |
| Move | ← → | D-pad ← → / left stick |
| Soft drop | ↓ | D-pad ↓ |
| Hard drop | Space | D-pad ↑ / Y |
| Rotate | ↑ or X (clockwise), Z (counter-clockwise) | A / B |
| Hold | C or Shift | X |
| V2 helpers | 1 2 3 | L1 / R1 / L2 |
| Pause | Esc | Start |

## Simulating the pedal on a PC

The simulator panel (top left) is on by default. You can switch it off in 설정 (Settings).

- **A / D pressed alternately:** each press counts as half a revolution, like the prototype.
- **Auto-pedal:** keeps a steady cadence so both hands stay free. Use the panel's buttons (off / 70% / 100% / 130% of the rider's target), **P** to cycle, **[ ]** for ±5 RPM, or the slider.
- A connected sensor always takes priority over the simulator.

## Variants

Choose the active variant in 설정. Each is one file in `js/variants/`, and its tuning constants sit at the bottom of that file.

| ID | File | Pedaling does |
| --- | --- | --- |
| V1 Pedal Gravity | `v1-gravity.js` | Holds back fall speed (up to ×3 when stopped) |
| V2 Power Meter | `v2-power.js` | Fills a meter for slow-time / swap piece / clear bottom row |
| V3 Piece Supply | `v3-supply.js` | Builds the next piece (queue capped at 3); junk rows rise on a timer |
| V3c Block Conveyor | `v3c-conveyor.js` | Same rules as V3, shown as an overhead conveyor above the board: the factory builds each piece cell by cell, and hooks carry it to the drop point. A piece enters only once its hook arrives, and the belt runs faster the harder you pedal |
| V3r Race | `v3r-race.js` | A 3-minute distance race against recorded runs, on V3c's rules. Pedaling moves you forward (counted up to 130% of the target RPM). There is no level: fall speed stays at level 1 and line points are never multiplied, for every grade, because the course sets the difficulty. Line clears add boost distance (single 25 m, double 75 m, triple 125 m, quad 200 m), spent as a short, strong spurt that starts at full speed and slows evenly to zero: 1 s + 1 s per 60 m, never longer than 3 s (a single is about 1.4 s; bigger clears get faster, not longer). Topping out is a crash: the bottom 10 rows are cleared and you stop for 3 s. Junk rows are the course's hazard: each course sets the junk interval and rows per segment, and everyone races the same course and piece order all week. The field rides a rectangular 800 m loop (a little over one lap in 3 minutes from pedaling alone) drawn around the board: every rider is a dot, rivals (your PB, your class's best, the grade's best this week) in color and the 6 runs nearest your distance in grey. A standings list shows the order and laps. Your place is shown large and pops (lime up, red down) when it changes; passing or being passed by a rival shows a big notice at the top of the left feed and rings your dot; each lap gets a notice with the lap time, a road flash and a light that runs once around the loop. Boost shows as `>>>` chevrons behind your dot. Nothing is drawn over the board during play: line-clear callouts (all variants) also appear in the left feed. With no records yet, pace bots fill the field |
| V4 Interval Zones | `v4-zones.js` | Hits cruise/sprint zones for ×2/×3 points; missing them adds junk rows |
| V5 Ride & Build | `v5-ride-build.js` | Ride phase stocks pieces; build phase places them |

Settings shared by all variants (target RPM and start level per grade band, level speed, max game time, revolutions per piece) live in 설정 and default to `js/storage.js`.

## Structure

- `js/engine.js` — puzzle rules: the standard rotation system with wall kicks, 7-bag randomizer, hold, ghost piece, lock delay, junk rows. Seeded RNG so a game can be replayed later.
- `js/game.js` — one game: engine + variant + time-based level + pedal stats.
- `js/pedal/` — the Cardio-P pedal over Web Bluetooth, copied from `exergaming-web-prototype` (`pedal-link.js`, `cadence-est.js`), plus simulation (`pedal.js`, `pedal-input.js`).
- `js/renderer.js`, `js/draw.js` — canvas drawing in an esports-HUD style (modeled on what Korean elementary and middle schoolers play: Brawl Stars, Roblox, Valorant): a dark base, chamfered panels, one neon accent per state, flat beveled blocks, English HUD labels (SCORE, NEXT, RPM). Line clears show a slanted SINGLE–QUAD callout with points and combo at the top of the left feed (never over the board). A feed on the left logs clears, combos, junk rows, level-ups, boost or slowdown, and beating the personal best. The player card tracks progress toward that personal best. The perspective floor grid moves with pedaling. All art is drawn in code with this game's own color palette.
- Fonts are Chakra Petch (numbers and Latin letters) and Noto Sans KR from Google Fonts. Offline, the page falls back to system fonts.
- `js/storage.js` — settings and game log in localStorage, weekly class standings, CSV export.
- `tools/simulate.mjs` — headless smoke test: a simple bot plays every variant at several cadences (`node tools/simulate.mjs`).

## Data

Each game is stored on the tablet with grade, class, student number, score, cadence statistics, a per-second RPM trace, and the kid's 1–3 rating. No names are stored. **Class standings** use, for each class, the average of every student's best score this week, kept separately per variant and grade. 설정 → CSV 내보내기 exports everything, including a `playedAgain` column (the same student started another game within 10 minutes).

## Known gaps

- None of the numbers have been tuned with real kids yet.
- The leaderboard only covers the one tablet. There is no sync or server.
- No PIN lock on settings yet.
- The controller mapping is assumed. Adjust `GAMEPAD` in `js/controls.js` once the handlebar controllers are identified.
- Rules follow the community Tetris Wiki guideline until The Tetris Company provides the official one.
- Auto-pause on idle pedaling only applies while a sensor is connected.
