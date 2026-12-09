# 페달 블록 (working title)

A falling-block puzzle played on a stationary bike. This is a prototype for testing five ways of linking pedaling to the puzzle (V1–V5). The design rationale is in the variations doc. The UI is in Korean.

## Run

Play online: https://twilight-devcra.github.io/exergaming-tetris/ (redeployed automatically on every push to `main` by `.github/workflows/pages.yml`).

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
| V3r Race | `v3r-race.js` | A 3-minute distance race against skill-matched opponents, on V3c's rules. Pedaling moves you forward (5 m per revolution, counted up to 130% of the target RPM). There is no level: fall speed stays at level 1 and line points are never multiplied, for every grade, because the course sets the difficulty. Line clears add boost distance equal to the clear's points × 0.14 m, bonuses included (single 14 m, double 42 m, triple 70 m, quad 112 m, back-to-back quad 168 m, T-spin double 168 m, +7 m per combo step; a T-spin that clears no lines gives a small boost too). This is tuned so that a rider at target cadence making a quad every 12–15 s (which chains back-to-back) gets about 30% of their distance from pedaling. A crash breaks the combo and the back-to-back chain. A boost is spent as a short, strong spurt that starts at full speed and slows evenly to zero: 1 s + 1 s per 60 m, never longer than 3 s. Topping out is a crash: the bottom 10 rows are cleared and you stop for 3 s. Junk rows are the course's hazard: each course sets the junk interval and rows per segment, and everyone races the same course and piece order all week. **Opponents are 9 riders matched to your skill.** Each slot has a goal distance; another student's best run on this week's course in your grade fills the slot if it finishes within 1.5% (of your expected distance) of the goal, otherwise a simulated player with a nickname and a class in your grade fills it (drawn fresh each race). There are few real records yet, so for now the field is mostly simulated. Your skill is the weighted average of your last 5 finished races (a first race uses pedaling at target plus a back-to-back quad every 13.5 s, about 3,080 m at 60 RPM), and the field is built so that matching it finishes 2nd of 10 (top 20%): one rider 7% ahead (the 앞 라이벌), one 3% behind (the 뒤 라이벌), the rest 6–25% behind. Simulated runs have their own cadence, early or late form, quad boosts and the odd crash, so places change during the race. Before the countdown a starting-grid intro shows every rider's slot and average and introduces the two rivals (6 s; Enter or a tap skips it); after a full race a 완주! splash reveals the final standings from last to first, then the result screen (15 s, or Enter). The field rides a rectangular 800 m loop drawn around the board: every rider is a dot, the rivals in color and the 6 riders nearest your distance in grey. Your dot carries a 나 tag (크래시 while stopped), and the rider directly ahead of you carries a tag with the gap in metres, in their color; the tags sit on the road itself because there is no free space around it. A standings list shows the order and laps. Your place is shown large and pops (lime up, red down) when it changes; passing or being passed by a rival shows a big notice at the top of the left feed and rings your dot; each lap gets a notice with the lap time, a road flash and a light that runs once around the loop. Boost shows as `>>>` chevrons behind your dot. Nothing is drawn over the board during play: line-clear callouts (all variants) also appear in the left feed |
| V4 Interval Zones | `v4-zones.js` | Hits cruise/sprint zones for ×2/×3 points; missing them adds junk rows |
| V5 Ride & Build | `v5-ride-build.js` | Ride phase stocks pieces; build phase places them |
| V6 Boss Raid (co-op) | `v6-raid.js` | Several riders, each on their own tablet, fight one boss together on V3c's rules. Pedaling (against each rider's own target, up to 130%) and line clears deal damage; the boss attacks with junk rows. See **Boss raid** below |

Settings shared by all variants (target RPM and start level per grade band, level speed, max game time, revolutions per piece) live in 설정 and default to `js/storage.js`.

## Boss raid (V6, co-op)

One tablet creates a room and gets a 4-digit code. The others type the code to join. Whoever made the room is the **host**: their tablet runs the boss. Each tablet plays its own board and sends its damage to the host, and the host sends boss state back. The host can add **simulated teammates** to fill out a small group. **혼자 연습** plays the raid on one tablet with no connection (and simulated teammates if wanted).

**Damage.** Pedaling deals 10 per second at the rider's target RPM, counted up to 130%. The target depends on grade, so riders at their own target deal the same damage. Line clears deal 0.05 per point, bonuses included (a quad is 40). Boss HP is 10.5 damage per second × 180 s for each rider, and grows if someone joins in phase 1. If a rider's tablet goes silent for 6 s (dropped connection, or they quit), their remaining share comes off the boss, so the rest of the team doesn't carry it. It goes back on if they return.

**Boss** (180 s, tuning at the top of `js/raid/boss.js`):
- **Attacks:** a 3-second warning, then junk rows for everyone (1 row; 2 in phase 3). Every third attack instead sends 3 rows to one rider: the one with the lowest stack, who has the most room. There's an attack every 18/14/10 s by phase, and every 8 s once it **enrages** at 2:30.
- **Phase 2 (66% HP): charge-up.** The team's average pedaling (as % of each rider's target) fills a meter. Filling it within 12 s takes 10 s at an average of 100%, and stuns the boss for 6 s (damage ×2). Missing it sends 2 junk rows to everyone.
- **Phase 3 (33% HP): shield.** Damage drops to ×0.3 until line clears by *different* riders break up to 3 pips (fewer in smaller groups). The shield fades after 25 s anyway.
- **Help:** clearing 2+ lines removes one junk row from the teammate with the highest stack.
- **Down:** topping out doesn't eliminate anyone. The bottom 10 rows clear and the rider rests for 5 s, which goes faster the harder the team pedals.
- The finish scene and result screen show what the team did together (riders, help given) alongside each rider's own damage. There's no damage ranking between riders.

**On screen** (`js/raid/raid-scene.js`): the raid is shown in pictures, not text.
- **The boss** is a giant built from blocks, standing above the left panel. It sheds blocks as its HP drops and flinches when hits land. The HP bar above it doesn't shake: it eases toward the real value, with a white trail showing recent damage.
- **Attacks:** the boss raises a fist that glows red, with a shrinking ring for the time left and one small junk block per row coming. The bottom of your board shows the incoming rows hatched in red with `+N`. On impact, junk blocks fly from the fist into your board, and the rows appear when they land.
- **Targeted attacks** put a reticle on the target's board or team card.
- **Damage:** your cleared rows fly to the boss as block bolts (more and bigger for bigger clears), and pedaling sends a stream of sparks. Teammates' damage flies from their team cards.
- **Charge-up:** the boss holds a growing red orb. Everyone's pedal sparks fly into it, a green ring around it fills with the team meter, and it bursts when the ring is full.
- **Shield:** a bubble split into segments. Each broken segment keeps a dot in the breaker's color, and a small picture next to it shows a row being cleared.
- **Help:** a green `+` flies between the boards involved.
- **Down:** your board dims under a revive ring, and green arrows rise while the team pedals.
- **Team cards:** each rider has a wheel that spins at their pedaling speed (and stops when they're down) and a small column showing their stack height.

**Network.** The tablets don't connect to each other directly. They go through a small **relay** that only forwards messages within a room (`relay/relay.js`, no dependencies, about 230 lines). `node server.js` runs the relay on the same port as the game, so local play needs nothing extra. Run three browser windows on `http://localhost:5173` to try it. Use separate windows rather than tabs: hidden tabs keep the boss running but don't draw.

- The host broadcasts the full boss state twice a second, and new events (attacks, help, phase changes, end) immediately. Teammates send their state and any events the host hasn't acknowledged 4 times a second. Events carry sequence numbers, so a dropped connection loses nothing and counts nothing twice. The game keeps running locally while the connection is down.
- If the host's connection is gone for 4 s, the relay makes the longest-connected teammate host, and that tablet continues the boss from the last state it received.
- Pedaling still needs a secure page for Web Bluetooth, so for school use keep serving the game over HTTPS (GitHub Pages) and run the relay as its own service behind TLS: `node relay/relay.js` (`PORT`, default 8787). Put its `wss://` address in 설정 → V6 레이드 중계 주소, or add `?relay=wss://…` to the page address. The relay sees only the labels the tablets send (grade, class, number) and game numbers. No names.

**Testing.** `node tools/raid-test.mjs` starts a relay and connects a host and two teammates over real WebSockets. Each tablet is played by a bot at 10× speed. Partway through, the host drops, and the test checks that a teammate takes over and both remaining tablets finish with matching damage counts. `node tools/simulate.mjs` also plays V6 offline with three simulated teammates.

## Structure

- `js/engine.js` — puzzle rules: the standard rotation system with wall kicks, 7-bag randomizer, hold, ghost piece, lock delay, junk rows. Scoring follows the guideline (all × level × the variant's multiplier): lines 100/300/500/800; T-spins (3-corner rule, last move a rotation) 400/800/1200/1600 for 0–3 lines, mini T-spins 100/200/400; back-to-back ×1.5 when quads or line-clearing T-spins follow each other with no ordinary clear between; combo +50 × the combo count for each consecutive piece that clears lines. Seeded RNG so a game can be replayed later.
- `js/game.js` — one game: engine + variant + time-based level + pedal stats.
- `js/pedal/` — the Cardio-P pedal over Web Bluetooth, copied from `exergaming-web-prototype` (`pedal-link.js`, `cadence-est.js`), plus simulation (`pedal.js`, `pedal-input.js`).
- `js/renderer.js`, `js/draw.js` — canvas drawing in an esports-HUD style (modeled on what Korean elementary and middle schoolers play: Brawl Stars, Roblox, Valorant): a dark base, chamfered panels, one neon accent per state, flat beveled blocks, Korean HUD labels (점수, 다음, 페달 속도; English only for the Enter key and units like m). Line clears show a slanted 한 줄–네 줄 callout (T-스핀 두 줄 etc. in the T piece's purple) with points and any 백투백 / 콤보 bonus, plus a feed line per bonus, at the top of the left feed (never over the board). A feed on the left logs clears, combos, junk rows, level-ups, boost or slowdown, and beating the personal best. The player card tracks progress toward that personal best. The perspective floor grid moves with pedaling. All art is drawn in code with this game's own color palette.
- Fonts are Chakra Petch (numbers and Latin letters) and Noto Sans KR from Google Fonts. Offline, the page falls back to system fonts.
- `js/storage.js` — settings and game log in localStorage, weekly class standings, CSV export.
- `js/raid/` — V6: `boss.js` (the boss rules, run by the host; all state is one JSON object), `raid-scene.js` (everything drawn during a raid), `session.js` (relay connection, host/teammate roles, acknowledgements, host takeover, offline practice).
- `relay/relay.js` — the raid relay (WebSocket, rooms, host takeover). `server.js` attaches it.
- `tools/simulate.mjs` — headless smoke test: a simple bot (`tools/bot.mjs`) plays every variant at several cadences (`node tools/simulate.mjs`).
- `tools/raid-test.mjs` — raid network test (see **Boss raid**).

## Data

Each game is stored on the tablet with grade, class, student number, score, cadence statistics, a per-second RPM trace, and the kid's 1–3 rating. No names are stored. **Class standings** use, for each class, the average of every student's best score this week, kept separately per variant and grade. 설정 → CSV 내보내기 exports everything, including a `playedAgain` column (the same student started another game within 10 minutes).

## Known gaps

- None of the numbers have been tuned with real kids yet.
- The leaderboard only covers the one tablet. There is no sync or server (the V6 relay only forwards live raid messages and stores nothing).
- The V6 relay isn't deployed anywhere yet. GitHub Pages can't host it, so raids from the Pages build only work as 혼자 연습 until a `wss://` relay is set up.
- V6 boss HP and attack timing are tuned against simple bots, not real kids.
- No PIN lock on settings yet.
- The controller mapping is assumed. Adjust `GAMEPAD` in `js/controls.js` once the handlebar controllers are identified.
- Rules follow the community Tetris Wiki guideline until The Tetris Company provides the official one.
- Auto-pause on idle pedaling only applies while a sensor is connected.
