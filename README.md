# 페달 블록 (working title)

A falling-block puzzle played on a stationary bike. It has two modes: **레이스**, a solo distance race, and **레이드**, a co-op boss raid in space. A third, **다리**, is a prototype of co-op on one shared board. Earlier variants (V1–V5 and the other raid screens) were removed; they are in git history. The UI is in Korean.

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
| Pause | Esc | Start |

## Simulating the pedal on a PC

The simulator panel (top left) is on by default. You can switch it off in 설정 (Settings).

- **A / D pressed alternately:** each press counts as half a revolution, like the prototype.
- **Auto-pedal:** keeps a steady cadence so both hands stay free. Use the panel's buttons (off / 70% / 100% / 130% of the rider's target), **P** to cycle, **[ ]** for ±5 RPM, or the slider.
- A connected sensor always takes priority over the simulator.

## Modes

The screen theme is also chosen in 설정 → 게임 방식 → 화면 테마: **기본** (the dark e-sports HUD), **클린 프로** (light menus, one red accent, no glow) or **블록 장난감** (thick outlines, pressable buttons, outlined text; meant for the co-op modes). Menus are themed in `css/themes.css` via `<html data-theme>`; the canvas follows `setCanvasTheme` in `js/draw.js`. Each theme has two canvas palettes: a light one that matches its menus (레이스 and 다리, including the 다리 cliff scene), and a dark one for modes whose scenery is dark (레이드 keeps its space scene, so it sets `darkScene`). The 기본 theme's palettes are the original colors.

Choose the mode in 설정 → 게임 방식. 설정 has four tabs (게임 방식, 페달, 레이드, 기록), and every number has a slider next to its input box. Each is one file in `js/variants/`, with its tuning constants at the bottom.

Both modes run on the same piece-supply rules: pedaling builds the next piece (`v3-supply.js`, at most 3 ready), and pieces travel to the drop point along an overhead strip that moves faster the harder you pedal (`v3c-conveyor.js`). A piece enters only once it arrives. These two files are base classes now, not modes of their own.

Settings shared by both modes (target RPM per grade band, revolutions per piece, auto-pause) live in 설정 → 페달 and default to `js/storage.js`. There is no level: fall speed stays at level 1 and line points are never multiplied.

### 레이스 (race), `v3r-race.js`

A 3-minute distance race against skill-matched opponents. Pedaling moves you forward (5 m per revolution, counted up to 130% of the target RPM). There is no level: fall speed stays at level 1 and line points are never multiplied, for every grade, because the course sets the difficulty. Line clears add boost distance equal to the clear's points × 0.14 m, bonuses included (single 14 m, double 42 m, triple 70 m, quad 112 m, back-to-back quad 168 m, T-spin double 168 m, +7 m per combo step; a T-spin that clears no lines gives a small boost too). This is tuned so that a rider at target cadence making a quad every 12–15 s (which chains back-to-back) gets about 30% of their distance from pedaling. A crash breaks the combo and the back-to-back chain. A boost is spent as a short, strong spurt that starts at full speed and slows evenly to zero: 1 s + 1 s per 60 m, never longer than 3 s. Topping out is a crash: the bottom 10 rows are cleared and you stop for 3 s. Junk rows are the course's hazard: each course sets the junk interval and rows per segment, and everyone races the same course and piece order all week. **Opponents are 9 riders matched to your skill.** Each slot has a goal distance; another student's best run on this week's course in your grade fills the slot if it finishes within 1.5% (of your expected distance) of the goal, otherwise a simulated player with a nickname and a class in your grade fills it (drawn fresh each race). There are few real records yet, so for now the field is mostly simulated. Your skill is the weighted average of your last 5 finished races (a first race uses pedaling at target plus a back-to-back quad every 13.5 s, about 3,080 m at 60 RPM), and the field is built so that matching it finishes 2nd of 10 (top 20%): one rider 7% ahead (the 앞 라이벌), one 3% behind (the 뒤 라이벌), the rest 6–25% behind. Simulated runs have their own cadence, early or late form, quad boosts and the odd crash, so places change during the race. Before the countdown a starting-grid intro shows every rider's slot and average and introduces the two rivals (6 s; Enter or a tap skips it); after a full race a 완주! splash reveals the final standings from last to first, then the result screen (15 s, or Enter). The field rides a rectangular 800 m loop drawn around the board: every rider is a dot, the rivals in color and the 6 riders nearest your distance in grey. Your dot carries a 나 tag (크래시 while stopped), and the rider directly ahead of you carries a tag with the gap in metres, in their color; the tags sit on the road itself because there is no free space around it. A standings list shows the order and laps. Your place is shown large and pops (lime up, red down) when it changes; passing or being passed by a rival shows a big notice at the top of the left feed and rings your dot; each lap gets a notice with the lap time, a road flash and a light that runs once around the loop. Boost shows as `>>>` chevrons behind your dot. Nothing is drawn over the board during play: line-clear callouts also appear in the left feed

### 레이드 (co-op boss raid in space), `v6-raid.js`

Several riders, each on their own tablet, fight one mothership together. Only line clears deal damage. Pedaling builds the pieces, powers the phase-2 charge-up and speeds up revives. The boss attacks with junk rows. The id stays `v6e` so earlier records still match.

One tablet creates a room and gets a 4-digit code. The others type the code to join. Whoever made the room is the **host**: their tablet runs the boss. Each tablet plays its own board and sends its damage to the host, and the host sends boss state back. The host can add **simulated teammates** to fill out a small group. They really play: the host's tablet runs a board for each (`js/raid/bot-player.js`) with the same placement bot the tests use. They take the jam, bombs and meteors too, and prefer placements that clear a bomb's row. Each placement is scored on the board it leaves: lines cleared +0.76, total column height −0.51, holes −0.36, bumpiness (height differences between neighbouring columns) −0.18, bomb cells cleared +1.2. An earlier scoring that feared holes and ignored bumpiness built tall narrow towers instead of clearing lines. Their pedaling rises and falls and builds their pieces (0.4 a second at target, slower than a rider). They think about 0.7 s per piece, and now and then (15%) they pick a worse spot. Junk rows land on their boards, help removes them, and they go down when they top out. A bot deals about 2,700 damage in 3 minutes at difficulty 3 (about 2,000 at 8), a little under one rider's share of the boss, so a team of bots alone usually loses (0 of 6 test raids with four bots at either level). Each board travels in the boss state as 200 characters, so a new host continues the bots' boards after a takeover. **혼자 연습** plays the raid on one tablet with no connection (and simulated teammates if wanted).

**Damage.** A line clear deals its points as damage, bonuses included (a single is 100, a quad 800). Pedaling deals none: a constant stream of damage made single clears feel small. Each clear carries the raid time it happened, so the host applies the stun or shield multiplier that was in effect then, even if the clear reaches it late. Boss HP is 3,240 for each rider (about 18 points a second over 3 minutes, still to be tuned with real riders), and grows if someone joins in phase 1. If a rider's tablet goes silent for 6 s (dropped connection, or they quit), their remaining share comes off the boss, so the rest of the team doesn't carry it. It goes back on if they return.

**Difficulty 1–15.** The host picks it in the lobby with − / +, and every tablet sees it there. The value in 설정 → 레이드 → 난이도 is the starting level for new rooms, and the host's last pick is remembered. Level 3 is the defaults below. Boss HP is the same at every level: difficulty makes that damage harder to reach rather than raising it.
- **Lower levels:** level 1 is junk rows only, level 2 adds meteors, and level 3 adds the jam and bombs.
- **Higher levels:** attacks come more often and hit harder: more rows, more meteors that fall faster, more bombs on shorter fuses, longer jams, a shorter warning, an earlier enrage, a stricter charge-up, a shorter stun, a tighter shield and longer rests after going down.
- **Steps:** the big step-ups are staggered so no two land on the same level.
- **Formula:** `difficultyTuning` in `js/raid/boss.js`.
- **Measured with bots:** a team of bots deals about 104% of the needed damage at level 1, about 80% at levels 2–3, about 70% at 5–7, about 60% at 9, about 45% at 11, and 33–38% at 13–15. The noise is about ±1.5 points between seed sets, so neighbouring levels can swap.
- **Records:** each raid saves its level in the `difficulty` column.

**Boss.** These are the defaults (level 3). 설정 → 레이드 changes them, one sub-menu per group (체력과 시간, 공격, 2단계 충전 공격, 3단계 보호막, 쓰러짐과 시뮬레이션 팀원): HP per rider, time limit, phase thresholds, attack timing and rows, charge-up, stun, shield, rest time after going down, bot strength. Each field shows the chosen level's value. Values you change sit on top of the level and turn yellow, a sub-menu with changes gets a dot, and one button clears them. The host's values apply. They're fixed when the raid starts and travel in the boss state, so every tablet and any new host use the same numbers. The list and limits are `RAID_TUNING` in `js/raid/boss.js`.
- **Attacks:** there's an attack every 18/14/10 s by phase, and every 8 s once it **enrages** at 2:30. Each has a 3-second warning: the main gun glows, and icons beside it show what's coming. The boss rotates through five kinds by phase: phase 1 is junk / meteors / targeted; phase 2 adds the jam; phase 3 adds bombs. The rules for the three new kinds are in `js/raid/hazards.js`, shared by tablets and bots. Each can be switched off in settings, which turns its turn into junk rows.
  - **Junk rows** for everyone (1 row; 2 in phase 3).
  - **Targeted:** 3 rows to one rider, the one with the lowest stack, who has the most room.
  - **Supply jam (고장):** an electric bolt hits each rider's portal. No new piece comes in until you pedal 5 revolutions; the portal shows a blue repair ring and sparks. It clears itself after 12 s anyway.
  - **Bomb tiles (폭탄):** 2 blocks near the top of your stack turn into red bomb tiles with a 20-second fuse ring. Clearing a bomb's row defuses it: 300 bonus damage, and that shot fires one tier bigger. A bomb that runs out turns grey and pushes up 1 junk row.
  - **Meteor shower (운석):** 3 meteors aim at your tallest columns, never at wells or low spots, and fall over 3 s. Their columns are marked in red down to where they'll stop. Each line you clear while they fall shoots one down. A meteor stops one cell above the stack and becomes a junk cell with an empty gap under it. It never lands on the falling piece: if the piece is in the landing cell, the piece blocks it. A meteor that would stop in the top two visible rows burns up, so it can't block new pieces and cause a crash.
- **Phase 2 (66% HP): charge-up.** The team's average pedaling (as % of each rider's target) fills a meter. Filling it within 12 s takes 10 s at an average of 100%, and stuns the boss for 6 s (damage ×2). Missing it sends 2 junk rows to everyone.
- **Phase 3 (33% HP): shield.** Damage drops to ×0.3 until line clears by *different* riders break up to 3 pips (fewer in smaller groups). The shield fades after 25 s anyway.
- **Help:** clearing 2+ lines removes one junk row from the teammate with the highest stack.
- **Down:** topping out doesn't eliminate anyone. The bottom 10 rows clear and the rider rests for 5 s, which goes faster the harder the team pedals.
- The finish scene and result screen show what the team did together (riders, help given) alongside each rider's own damage. There's no damage ranking between riders.

**On screen** (`js/raid/hud/space.js`, with flying effects in `js/raid/raid-scene.js`). Nothing explains instead of shows: no alert feed, no hint text, no score, lines or time table, no player card or personal best, no labels, and the countdown shows only the number. The only words are the clock and a one- or two-word callout for big moments: 2단계 / 3단계, 밟아! (charge-up starts), 기절!, 보호막, 깨짐!, 폭주!, and 네 줄! / T-스핀! for your own big clears.
- **Ships.** Everyone's board is a spaceship. Teammates' boards stand beside yours, bottom-aligned so you can compare stack heights at a glance. They show the teammate's real board, sent with their state 4 times a second (junk rows grey, the rest in their color), without the falling piece. Each board is framed by a drawn hull: a forked bow whose two pointed prongs flank the drop point, swept-back wings on the lower half, and a narrowed stern carrying the engines. Your hull has slightly thicker side walls, with the pedal bar built into the right wall and running lights in the left. Engine flames grow with that rider's pedaling, and each bow prong carries a turret. Lasers appear only during the charge-up, as thick as each rider's pedaling, bending into the orb.
- **Mothership.** A huge drawn battleship across the top of the screen, running off the top edge, with the HP bar laid over it (the bar eases toward the real value, with a white trail for recent damage). It gathers scorch marks and flickering fires as its HP drops. Its main gun aims at your board, glows before an attack (the ring shows time left, small junk blocks show the rows coming), and recoils when it fires; junk blocks then fly into the boards and the rows appear when they land. When stunned its windows go dark and electricity crackles over it. When enraged its edges and windows turn red. When beaten it explodes and breaks in two, and the finish shows 토벌! or 도망쳤다… with the team's ships flying in.
- **Boards.** Incoming rows show hatched in red at the bottom of each board that will be hit, with `+N` on yours. A targeted rider gets a reticle. Line clears are the attacks (below). Help is a green `+` flying between boards. A downed board dims (yours under a revive ring with green arrows while the team pedals; a teammate's with circling stars) and its hull greys out.
- **Clear attacks.** Each clear is a short, escalating shot: energy runs up the hull walls from the cleared rows to the turrets (anticipation), then fires. A single fires one bolt, a double one from each prong, a triple adds the centre. A quad, a T-spin clear or a back-to-back clear converges both prongs into a focus above the drop point and fires a thick vertical beam with a brief full-screen flash. On impact the game freezes for a few frames (hit-stop, longer for bigger hits), the mothership flashes, recoils and shakes, a fireball and a flattened shockwave burst on the hull with sparks and hull chunks, and a scorch mark stays where it hit. Your own board kicks too. The damage number pops out with an overshoot, sized by the clear, and quick hits merge into one growing number (`N 콤보`); `×2` marks a stunned hit. The HP bar drops at once and leaves a white trail that drains a moment later. Shots turn gold while the boss is stunned and splash against the shield. Teammates' clears fire the same way from their own turrets, smaller.
- **Charge-up:** a red orb under the gun grows; a green ring around it fills with the team meter, and it bursts when full. **Shield:** a membrane around the hull split into segments; each broken one keeps a dot in the breaker's color.
- **Piece supply.** Pieces form inside a portal on the right (the ring fills as you pedal) and float to the drop point along a tractor beam that flows faster the harder you pedal.
- **Background.** Stars stream down, faster with pedaling, and the nearer ones stretch into warp lines above target cadence.

**Network.** The tablets don't connect to each other directly. They go through a small **relay** that only forwards messages within a room (`relay/relay.js`, no dependencies, about 230 lines). `node server.js` runs the relay on the same port as the game, so local play needs nothing extra. Run three browser windows on `http://localhost:5173` to try it. Use separate windows rather than tabs: hidden tabs keep the boss running but don't draw.

- The host broadcasts the full boss state twice a second, and new events (attacks, help, phase changes, end) immediately. Teammates send their state and any events the host hasn't acknowledged 4 times a second. Events carry sequence numbers, so a dropped connection loses nothing and counts nothing twice. The game keeps running locally while the connection is down.
- If the host's connection is gone for 4 s, the relay makes the longest-connected teammate host, and that tablet continues the boss from the last state it received.
- Pedaling still needs a secure page for Web Bluetooth, so for school use keep serving the game over HTTPS (GitHub Pages) and run the relay as its own service behind TLS: `node relay/relay.js` (`PORT`, default 8787). Put its `wss://` address in 설정 → 레이드 → 연결, or add `?relay=wss://…` to the page address. The relay sees only the labels the tablets send (grade, class, number) and game numbers. No names.

**Testing.** `node tools/raid-test.mjs` starts a relay and connects a host and two teammates over real WebSockets. Each tablet is played by a bot at 10× speed. Partway through, the host drops, and the test checks that a teammate takes over and both remaining tablets finish with matching damage counts (allowing for clears made during the takeover, which the new host replays from its last snapshot). The test runs the session on a simulated clock so teammates estimate raid time at the test's speed. `node tools/simulate.mjs` also plays the raid offline with three simulated teammates.

### 다리 (co-op on one shared board, prototype), `js/bridge/`

Everyone plays on one wide board: 6 columns per player (36 for 6 players, at least 10), 18 visible rows. Each player moves their own piece anywhere on the board; falling pieces pass through each other and only collide with landed blocks. Each player's blocks are all one color, different for each player (cyan, pink, amber, lime, violet, orange), whatever their shape, on the board, in hold and next, and after landing. Teammates' falling pieces are drawn see-through with a numbered tag in their color. Each player has a home zone (dotted borders, a color bar under the board) where their pieces appear. Zones only guide where pieces appear; any piece can go anywhere.

**Pedaling is the fall speed, and nothing else is.** Rows per second = 0.3 + 4.5 × gear (capped at 1.4), so about 4.8 rows/s at target. The **gear** follows your pedal ratio slowly (4 s time constant, roughly the average of the last 8 s), because a bike's flywheel and the cadence detection lag (about 1–1.5 s) make speeding up and slowing down for a single piece impossible. Steady pedaling gives a steady fall. The left panel shows the gear as one bar with no numbers: it fills at target cadence, glows above it, and goes red → yellow → green. There is no soft drop (down) and no hard drop, so you can't skip the pedaling. Hold works as usual.

**Topping out wipes your zone.** Your pieces appear only inside your zone. If there is no room for one there, or a landing leaves blocks in the hidden rows above a zone, the referee empties that zone's columns from top to bottom. That player keeps playing. The penalty is that the zone has to be filled again before those rows can clear for anyone. The blocks pour out and the zone flashes red; you see 구역 비움, and a teammate's wipe shows 비움! over their zone.

**Pace: the bridge.** Cleared lines become planks: 1 / 3 / 5 / 8 planks for 1–4 lines at once, plus 8 to start. The screen shows each cleared row becoming a plank: the row squeezes toward the middle and turns to wood (0.3 s), then flies in an arc to the end of the bridge (0.6 s), trailing sparks in the colors of the players who built it. The new planks appear on the bridge when it lands, so the goal (rows build the bridge) is visible without words. A walker crosses at 0.08 planks/s, speeding up by 0.0012 planks/s every second. If the walker reaches the end of the bridge and no plank arrives within 3 s, they fall and the game ends. Score = metres walked (1 plank = 1 m).

**Wide lines may keep a few gaps.** Teams of 1–2 must fill every cell; teams of 3–5 may leave one empty cell per row; teams of 6 may leave two (`GAPS_BY_TEAM`). Without this, simulated teams of 4–6 almost never cleared a 24–36-wide row: stray holes from teammates covering each other's wells stopped every line.

**How the sync would work over the network.** One referee owns the board (`referee.js`). A tablet shows its piece the moment it lands and sends the cells plus the board version it saw. The referee applies landings in the order they arrive and sends every change as a numbered step, so every tablet ends up with the same board (`client.js`). A landing that arrives late is moved down by any rows cleared since the version its sender saw. It then lands exactly where its player put it: any cell that overlaps a block a teammate landed first is dropped, and those cells fade out on the player's screen. Nothing is moved or rejected. **For now it all runs on one tablet** with simulated teammates (`bot.js`). They score placements like the raid bots (lines, total height, holes, bumpiness) but tuned for the wide shared board: holes weigh more (−2.5), since one buried hole blocks a row for the whole team; bumpiness weighs more too (−0.5), so they don't build towers; and partly filled wide rows earn a bonus. They pick spots they can actually slide to, and pick again when a teammate's block lands. `link.js` delays every message by the latency in 설정 (default 150 ms per hop, ±30%, in order per route like a WebSocket). Teammate-to-teammate messages cross the relay twice. The referee is written to move into the relay server or a host tablet unchanged.

**Hazards hit one player at a time** (prototype), to break the habit of just playing your own lane. The referee picks a hazard about 20 s in and then every 22–32 s, never the same player twice in a row, and warns everyone 3 s ahead: the target zone blinks with a countdown, and a callout says who gets what.
- **안개 (fog):** for 14 s, the bottom 9 rows of the target's zone are hidden under an opaque cloud **on that player's tablet only**, including their own falling piece and landing preview once inside it. Teammates see a light haze and "안개 · N번은 안 보여요", so they can call out what's under it. A fogged bot plans from what it can see (fogged cells look empty), so it misplaces pieces.
- **괴상한 조각 (weird piece):** the target's next piece becomes one of six big odd shapes (plus, U, W-steps, hollow ring, long hook, 7-cell T; `WEIRD_TYPES` in `js/engine.js`). They never come from the 7-bag, can't be held, and rotate with simple side-and-up kicks.

The hazard is chosen by the referee and sent to every tablet as a `hazard` message, so all tablets agree on who gets what. Turn it off with 설정 → 게임 방식 → 위험 요소.

Settings: 설정 → 게임 방식 → 팀 인원 (1–6, default 6), 연결 지연 흉내 (0–600 ms) and 위험 요소 (on by default). Tuning constants are `BRIDGE` in `js/bridge/rules.js`. `node tools/bridge-sim.mjs [games] [latency ms] [off]` plays every team size with bots (`off` turns hazards off). With hazards, all-bot teams of 3–6 last about 20–30% less (bots never help each other or call out, so this overstates the cost) and get about two zone wipes per game. Without hazards, at 150 ms, teams of 2–6 last about 3–3.5 minutes (32–42 m), with each bot placing about 13–15 pieces a minute. A few pieces per game lose a cell or two to an overlap (more on bigger teams), and teams of 5–6 get about one zone wipe per game.

## Structure

- `js/engine.js` — puzzle rules: the standard rotation system with wall kicks, 7-bag randomizer, hold, ghost piece, lock delay, junk rows. Scoring follows the guideline (all × level, which is always 1): lines 100/300/500/800; T-spins (3-corner rule, last move a rotation) 400/800/1200/1600 for 0–3 lines, mini T-spins 100/200/400; back-to-back ×1.5 when quads or line-clearing T-spins follow each other with no ordinary clear between; combo +50 × the combo count for each consecutive piece that clears lines. Seeded RNG so a game can be replayed later.
- `js/game.js` — one game: engine + mode + pedal stats.
- `js/pedal/` — the Cardio-P pedal over Web Bluetooth, copied from `exergaming-web-prototype` (`pedal-link.js`, `cadence-est.js`), plus simulation (`pedal.js`, `pedal-input.js`).
- **Spawn rows are drawn.** Pieces appear in the two hidden rows above the 20-row field and drop one row at once, as in the guideline. Every mode draws those two rows as a darker band on top of the board, with a line marking the top of the field, so a new piece is fully visible from the moment it appears. Blocks that reach the band are visible too. This changes only the drawing (the board is 22 rows tall on screen); the rules are unchanged.
- `js/renderer.js`, `js/draw.js` — canvas drawing in an esports-HUD style (modeled on what Korean elementary and middle schoolers play: Brawl Stars, Roblox, Valorant): a dark base, chamfered panels, one neon accent per state, flat beveled blocks, Korean HUD labels (점수, 다음, 페달 속도; English only for the Enter key and units like m). Line clears show a slanted 한 줄–네 줄 callout (T-스핀 두 줄 etc. in the T piece's purple) with points and any 백투백 / 콤보 bonus, plus a feed line per bonus, at the top of the left feed (never over the board). A feed on the left logs clears, combos, junk rows, boost or slowdown, and beating the personal best. The player card tracks progress toward that personal best. The perspective floor grid moves with pedaling. All art is drawn in code with this game's own color palette.
- Fonts are Chakra Petch (numbers and Latin letters) and Noto Sans KR from Google Fonts. Offline, the page falls back to system fonts.
- `js/storage.js` — settings and game log in localStorage, weekly class standings, CSV export.
- `js/raid/` — the raid: `boss.js` (the boss rules, run by the host; all state is one JSON object), `raid-scene.js` (flying effects, the overlay on your board, team state), `session.js` (relay connection, host/teammate roles, acknowledgements, host takeover, offline practice), `hud/space.js` (the raid screen) on `hud/base.js` (callouts, clock, HP bar, pedal bar, lasers, finish scene). A mode can take over both side panels with `drawHud`, the background with `drawBackdrop`, and the board frame with `drawBoardFrame`, each by returning true (`js/variants/base.js`).
- `relay/relay.js` — the raid relay (WebSocket, rooms, host takeover). `server.js` attaches it.
- `tools/simulate.mjs` — headless smoke test: a simple bot (`tools/bot.mjs`, the raid's `js/raid/bot-player.js`) plays both modes at several cadences (`node tools/simulate.mjs`).
- `tools/raid-test.mjs` — raid network test (see **레이드**).
- `tools/bridge-sim.mjs` — headless 다리 runs with an all-bot team for every size (see **다리**).

## Data

Each game is stored on the tablet with grade, class, student number, score, cadence statistics, a per-second RPM trace, and the kid's 1–3 rating. No names are stored. **Class standings** use, for each class, the average of every student's best score this week, kept separately per mode and grade. 설정 → 기록 → CSV 내보내기 exports everything, including a `playedAgain` column (the same student started another game within 10 minutes).

## Known gaps

- None of the numbers have been tuned with real kids yet.
- The leaderboard only covers the one tablet. There is no sync or server (the raid relay only forwards live raid messages and stores nothing).
- The raid relay isn't deployed anywhere yet. GitHub Pages can't host it, so raids from the Pages build only work as 혼자 연습 until a `wss://` relay is set up.
- Raid boss HP and attack timing are tuned against simple bots, not real kids.
- No PIN lock on settings yet.
- The controller mapping is assumed. Adjust `GAMEPAD` in `js/controls.js` once the handlebar controllers are identified.
- Rules follow the community Tetris Wiki guideline until The Tetris Company provides the official one.
- Auto-pause on idle pedaling only applies while a sensor is connected.
