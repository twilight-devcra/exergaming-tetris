# 페달 블록 (working title)

A falling-block puzzle played on a stationary bike. The UI is in Korean.

| Mode | What it is | Code |
| --- | --- | --- |
| **레이스** | Solo 3-minute distance race against skill-matched riders | `js/variants/v3r-race.js` |
| **레이드** | Co-op boss raid in space, one tablet each | `js/variants/v6-raid.js`, `js/raid/` |
| **마법사의 탑** | Co-op on one shared board (prototype) | `js/bridge/` |

Older variants (V1–V5, other raid screens) are in git history.

## Quick start

- **Online:** https://twilight-devcra.github.io/exergaming-tetris/. Every push to `main` redeploys it (`.github/workflows/pages.yml`).
- **Locally:** no build step, no dependencies.
  ```bash
  node server.js   # http://localhost:5173 (game, relay and admin page)
  ```
- **Browser:** Chrome or Edge. The pedal (Web Bluetooth) needs `localhost` or HTTPS.
- **Login is skipped for now** (`SKIP_LOGIN` in `js/main.js`):
  - Every game is recorded as 초5 1반 1번, so the target cadence is the 5–6th-grade one (60 RPM by default).
  - Rooms and results show a device name, `플레이어 NN`, one per browser tab (it survives a reload).
  - 다음 사람 is hidden. Set `SKIP_LOGIN = false` to bring the screen back.

## Controls

| Action | Keyboard | Gamepad (standard mapping, assumed) |
| --- | --- | --- |
| Move | ← → | D-pad ← → / left stick |
| Soft drop | ↓ | D-pad ↓ |
| Hard drop | Space | D-pad ↑ / Y |
| Rotate | ↑ or X (clockwise), Z (counter-clockwise) | A / B |
| Hold | C or Shift | X |
| Pause | Esc | Start |

### Phones and tablets

- **Touch buttons**, half-transparent over the game during countdown and play:
  - ◀ ▶ bottom left (hold to repeat).
  - **밟기** and ⟳ bottom right. Each 밟기 tap is half a pedal revolution and turns auto-pedal off.
  - ⤓ above ⟳ (not in 마법사의 탑, which has no drop).
  - **페달 자동** pill top left: auto-pedal off / 70% / 100% / 130% of target.
- **Not on touch:** pause, counter-clockwise rotation, soft drop, hold.
- **Shown when:** 설정 → 페달 → 화면 터치 버튼: 터치 화면이면 (default: the main pointer is a finger, or `?touch` in the address), 항상, 끔.
- **Landscape only.** Held upright (short side under 600 px), the game shows 휴대폰을 가로로 돌려 주세요 and waits. A networked game keeps its connection running.
- **Fullscreen:** any tap outside fullscreen asks for it, and Android also locks landscape. On iPhone, add the page to the home screen (`manifest.webmanifest`).
- **Sizing:** buttons are `--tp` in `css/style.css` (50–68 px) and avoid notches. The canvas is `100dvh`, so the address bar doesn't cut off the bottom.

### Pedal simulator (PC)

The panel at the top left is on by default (switch it off in 설정). It's hidden on touch devices.

- **A / D alternately:** each press is half a revolution.
- **Auto-pedal:** off / 70% / 100% / 130% of target with the buttons, **P** to cycle, **[ ]** for ±5 RPM, or the slider.
- A connected sensor always wins over the simulator.

### Phone as a pedal (휴대폰 페달)

A phone's motion sensor stands in for the pedal sensor, for testing pedal ideas without a bike.

- **Pair:** click **휴대폰 연결** in the simulator panel. It shows a QR code, the phone page's address (`phone.html` next to the game) and a 4-digit code. Scan the QR code to open the page with the code filled in, or type the address and the code, then tap 연결 (with no code, the page only tests the sensor). The QR code comes from `js/qr.js` (byte mode, error correction M, versions 1–10), so the game still has no dependencies.
- **Locally:** phones only allow the motion sensor on HTTPS pages, so `node server.js` also serves HTTPS on the next port (`https://<WiFi address>:5174`, `HTTPS_PORT`). The certificate is self-signed: `server.js` makes it with `openssl` in `.relay/dev-cert/` (remade when the WiFi address is new), and each phone taps past a security warning once. Its WebSocket connections go to the same relay, so the phone and the game meet in one room over the WiFi. With the game at `http://localhost:5173`, the QR code uses that HTTPS address (`/lan.json`). Without `openssl`, there's no HTTPS and the phone pedal only works on GitHub Pages.
- **Move:**
  - **On a bike:** the phone on the thigh (pocket or band). One up-and-down of the thigh is one revolution.
  - **Without a bike:** hold the phone and draw small circles, one per revolution.
  - Keep the screen on; the page asks the phone to keep it awake.
- **Detection** (`js/pedal/motion-cadence.js`): reads the rhythm, not single swings. The phone builds one signal, takes the last 2.5–4 s (3.5 repeats of the current rhythm), and finds the delay at which the signal best matches itself (autocorrelation). That delay is one swing; RPM = 60 000 ÷ (delay × swings per revolution). Any repeating shape works: smooth swings, circles, wrist twists, or the sharp, ringing pulses of feet tapping with the phone in a pocket. Counting single swings failed on those, flipping between one and two per revolution.
  - **Signal:** without calibration, the accelerometer axis (with gravity) that swings the most. With calibration, the main direction of movement across all six readings (see below). A slow average (1.5 s) is taken off, and the matching uses a smoothed copy (80 ms), so the ringing after a foot lands doesn't decide it.
  - **Choosing the rhythm:** matches at 2–6× a shorter, almost as good match are skipped. Among the rest, the one within ±35% of the previous rhythm wins if it matches at least 60% as well as the best; otherwise the shortest match within 80% of the best (60% while a rhythm is being followed, since during a pace change a rhythm common to the old and new paces matches best). The match curve is averaged over 1.5 s so chance matches don't win.
  - **Fast reading:** the wide window only decides which rhythm it is (the anchor), and lags a pace change by seconds. Around the anchor (0.55–1.7×, so never half or double), the phone compares the last stretch with the one before it to measure the latest revolution, measuring twice: first with the shortest plausible revolution, then with the length found. The median of the last 3 readings is shown. The anchor moves only when the wide window agrees with the old anchor or the fast reading, or after 2.5 s of steady disagreement; during a pace change the wide window briefly prefers a rhythm common to the old and new paces.
  - **Response** (simulated, 45 ↔ 75 RPM, average of 5): the phone shows 90% of a change after 1.6–2.5 s for circles and 3.0–3.4 s for feet with the phone in a pocket (pulses need about two revolutions at the new pace). Before the fast reading it took 3.4–5.6 s. With the 1 s gear, the falling speed is 90% there after 4.4–5.8 s (8–11 s before both changes).
  - **Guards:** it reads only after 3 s of movement, and reads 0 when the last 1.5 s moved less than the standing-still threshold. A jump of more than 35% must repeat on the next reading; a jump of 1.8× or more must hold for 1.5 s (up) or 3 s (down). If no rhythm is found, it keeps the last value for 1.5 s.
  - **Test:** `node tools/motion-test.mjs [--summary]` runs six simulated motions through calibration and 40 → 60 → 90 → 60 RPM. With five random variations each (660 readings), it gets 17 wrong; the original swing-counting detector got 82.
  - **Without calibration:** the strongest accelerometer axis. A wrist twist (mostly rotation) and two equal pulses per revolution read wrong without it.
  - **With calibration** (동작 맞추기, run from the game PC; the phone can stay locked): the player repeats their motion to a beat (60 per minute, with a click sound, one beat = one revolution) for 12 s, after a 3-beat count-in. `calibrateMotion()` drops the first 2 s and takes the main direction of movement across all six readings (acceleration x y z and rotation rate, rotation × 0.05). It finds the rhythm the same way as the live reading, so it knows the swings per revolution (1–3), and records the motion's size; movement under 30% of that counts as standing still. It then reads the same recording back as the live reading would, and reports that RPM next to the beat. Motions it rejects: too small, irregular, slower than the beat, or off the beat. The result is saved on the phone (`pedalblocks.phoneCalibration`).
- **Fast step (빠르게)**, right after the beat step or alone with **빠르게만 다시**: after a 3-beat count-in, the player does the same motion for 10 s at the fastest pace they can keep comfortably (the wording says not to strain). The PC takes the median of the phone's readings after the first 4 s. It must be at least 15% above the beat, or the previous value stays. The phone saves it (`pedalblocks.phoneFastRpm`) and reports it in every reading as `fast`. While the phone is the pedal (and no real pedal sensor is connected), the fast pace replaces the grade band's target RPM (`pedalTarget()` in main.js, also applied mid-game). RPM is never transformed: every screen shows what the phone reads. So in the tower the pedal bar fills, and blocks fall at their fastest, exactly at the fast pace. Phone motion is easier than pedalling, so the grade target was passed too easily. Earlier versions scaled the phone's RPM instead; the number on screen then wasn't the real RPM.
- **Old phone pages:** an open phone tab keeps running the code it loaded, even after an update, and the game PC is usually reloaded more often. Every phone reading carries `v` (`PHONE_PROTOCOL` in `phone-link.js`; raise it when the messages change). If it differs, the PC shows 휴대폰 페이지가 예전 것이에요 in orange and blocks calibration. Every 10 s it also sends `{ p: 'reload' }`. Pages from this version on reload themselves, reconnect with the same code and lock again (kept in `sessionStorage`); the motion sensor starts without a tap in Chrome, and iPhones ask for 연결 to be tapped again. `server.js` sends `Cache-Control: no-cache`, so a reload always gets the current files.
- **Split of work:** the phone page only connects, locks and shows the current RPM. Everything to watch is on the PC: the simulator panel shows the phone's swing size (orange under the standing-still threshold), whether it's calibrated, and **동작 맞추기 (보정)**. That opens a window with the phone's RPM, the beat circle and click, and the result. The PC tells the phone when to start recording (`{ p: 'calibrate', op: 'start' }`), and the phone records, calibrates and sends back only a summary; the raw readings and the calibration stay on the phone.
- **Touch lock** (화면 잠금): a locked screen stops the browser's sensors, so the page can't run that way. Instead it keeps the screen on (wake lock), goes full screen, covers itself in black with a dim RPM, and ignores every touch. Holding 2 s unlocks it.
- **Link** (`js/pedal/phone-link.js`): the phone works out RPM itself and sends only that number; the raw sensor data never leaves it. The PC creates a hidden relay room of kind `phone-pedal` (no `info`, so it's not in room lists). The phone joins it and sends its RPM every 250 ms. The relay needed no changes.
- **Which relay:** the same as the game's (`relayUrlFor`): the public relay on GitHub Pages, otherwise the server the page came from. `?relay=` overrides it on both pages.
- **In the game:** the phone comes after a real sensor and before auto-pedal and the A/D keys, while it's paired. With no RPM for 1.5 s it reads 0. Game records save the source as `phone`.

## Menus and settings

- **시작** opens the room screen (방 고르기):
  - **방 만들기:** pick 보스 레이드 or 마법사의 탑, get a room.
  - **열린 방 / 방 번호로 들어가기:** join a room; you get its mode.
  - **혼자 하기:** 레이스, 레이드 연습, 탑 연습 (no connection).
- **After a solo game,** 방 고르기 on the result screen goes back to the room screen.
- **Last mode** is saved as `variantId`. An old `?mode=` address still sets it.
- **설정** has four tabs (게임 방식, 페달, 레이드, 기록). Every number has a slider.
- **Shared pedal settings** (target RPM per grade band, revolutions per piece, auto-pause) are in 설정 → 페달, with defaults in `js/storage.js`.

### Themes

설정 → 게임 방식 → 화면 테마. Menus are styled in `css/themes.css` (`<html data-theme>`), the canvas by `setCanvasTheme` in `js/draw.js`.

| Theme | Look |
| --- | --- |
| **기본** | Dark e-sports HUD, the only one with glow |
| **클린 프로** | Light menus, one red accent, no glow |
| **블록 장난감** | Thick navy outlines, pressable buttons, outlined text (for the co-op modes) |

- Each theme has a light canvas palette (레이스, 마법사의 탑) and a dark one for dark scenery (레이드 sets `darkScene`).
- Glow is `LOOK.glow`. Raid attack effects glow in every theme.
- 블록 장난감: the race intro marks rivals and 나 with a colored inner ring, and the race road is dark slate.

## Shared rules

- **Pedaling builds pieces.** Up to 3 are ready (`js/variants/v3-supply.js`).
- **Conveyor.** Pieces travel to the drop point along an overhead strip that runs faster the harder you pedal, and enter only on arrival (`v3c-conveyor.js`). Both files are base classes for the modes.
- **No level.** Fall speed stays at level 1 and line points are never multiplied.
- **Spawn rows are drawn.** Pieces appear in the two hidden rows above the 20-row field. Every mode draws them as a darker band on top of the board, so a new piece is visible at once. Only the drawing changes.
- **Scoring** (`js/engine.js`, the guideline):
  - Lines 100 / 300 / 500 / 800.
  - T-spins 400 / 800 / 1200 / 1600 for 0–3 lines (3-corner rule, last move a rotation); minis 100 / 200 / 400.
  - Back-to-back ×1.5 when quads or line-clearing T-spins follow each other.
  - Combo +50 × count for each consecutive clearing piece.
  - Seeded RNG, so a game can be replayed.

## 레이스 (race)

A 3-minute distance race against 9 skill-matched riders. `js/variants/v3r-race.js`.

### Distance

- **Pedaling:** 5 m per revolution, counted up to 130% of target RPM.
- **Boost:** each clear adds its points × 0.14 m, bonuses included.

  | Clear | Boost |
  | --- | --- |
  | Single / double / triple / quad | 14 / 42 / 70 / 112 m |
  | Back-to-back quad, T-spin double | 168 m |
  | Each combo step | +7 m |
  | T-spin without lines | small |

- **Boost speed:** spent as a spurt that starts at full speed and slows evenly to zero, lasting 1 s + 1 s per 60 m (3 s at most).
- **Tuning target:** a rider at target cadence with a quad every 12–15 s gets about 30% of their distance from pedaling.
- **Crash:** topping out clears the bottom 10 rows, stops you for 3 s and breaks the combo and back-to-back chain.
- **Course:** junk rows are the course's hazard (interval and rows per segment). Everyone races the same course and piece order all week.

### Opponents

- **Your skill** = weighted average of your last 5 finished races. A first race assumes target pedaling plus a back-to-back quad every 13.5 s (about 3,080 m at 60 RPM).
- **Field:** built so that matching your skill finishes 2nd of 10.
  - 앞 라이벌: 7% ahead.
  - 뒤 라이벌: 3% behind.
  - The rest: 6–25% behind.
- **Who fills a slot:** another student's best run this week in your grade, if it's within 1.5% of the slot's goal; otherwise a simulated rider with a nickname and class (mostly simulated for now).
- **Simulated riders** have their own cadence, early or late form, quad boosts and the odd crash, so places change during the race.

### Screen

- **Before:** a starting-grid intro shows every rider's slot and average and introduces the two rivals (6 s; Enter or a tap skips).
- **Track:** an 800 m rectangular loop drawn around the board.
  - Rivals in color, the 6 nearest riders in grey.
  - Your dot has a 나 tag (크래시 while stopped).
  - The rider just ahead shows the gap in metres.
- **Standings:** order and laps. Your place pops lime when you gain a place, red when you lose one.
- **Events:** passing or being passed by a rival gives a big notice and rings your dot. Each lap gives a notice with the lap time and a light that runs once around the loop. Boost shows `>>>` behind your dot.
- **Nothing over the board:** clear callouts go to the left feed.
- **After:** a 완주! splash reveals the standings from last to first, then the result screen (15 s, or Enter).

## 레이드 (co-op boss raid)

Several riders, each on their own tablet, fight one mothership. Code: `js/variants/v6-raid.js` (id `v6e`, kept so old records match) and `js/raid/`.

- **Only line clears deal damage.**
- **Pedaling** builds pieces, powers the phase-2 charge-up and speeds up revives.
- **The boss** attacks with junk rows and other hazards.

### Rooms

- **Make:** one tablet creates a room and gets a 4-digit code.
- **Join:** tap the room under **열린 방**, or type the code under **방 번호로 들어가기**. The code is the only way into a raid already running.
- **Room list** (`js/room-list.js`, refreshed every 2 s): waiting rooms of every mode, with host name, mode, people, difficulty or tower, and code.
- **One person, one room:**
  - 방 나가기 removes you at once (and hands the host role on).
  - Making or joining another room leaves the old one.
  - A tablet that vanishes (reload, closed window) is removed after 30 s if anyone else is still connected.
- **레이드 연습** (혼자 하기) plays on one tablet with no connection, optionally with simulated teammates.

### Host and simulated teammates

- **The host** (whoever made the room) runs the boss. Each tablet plays its own board, sends damage to the host and gets boss state back.
- **Simulated teammates** fill small groups. The host's tablet runs a real board for each (`js/raid/bot-player.js`).
  - **Placement score:** lines +0.76, total height −0.51, holes −0.36, bumpiness −0.18, bomb cells cleared +1.2.
  - **Pace:** pedaling rises and falls (0.4 pieces/s at target), about 0.7 s to think per piece, a worse spot 15% of the time.
  - **Same rules as riders:** they take every attack, get helped and go down.
  - **Strength:** about 2,700 damage in 3 minutes at difficulty 3 (2,000 at 8). A bot-only team usually loses.
  - Their boards travel in the boss state (200 characters each), so a new host continues them.

### Damage and HP

- **Damage = the clear's points**, bonuses included (single 100, quad 800). Pedaling deals none.
- **Timing:** each clear carries its raid time, so the host applies the stun or shield in effect at that moment even if the clear arrives late.
- **Boss HP:** 3,240 per rider (about 18 points/s over 3 minutes). It grows if someone joins in phase 1.
- **Silent tablets:** after 6 s silent, a rider's remaining share comes off the boss. It goes back on if they return.

### Difficulty 1–15

- **Who picks:** the host, in the lobby with − / +. 설정 → 레이드 → 난이도 sets the start level for new rooms. Level 3 = the defaults below.
- **HP is the same at every level.** Difficulty makes the damage harder to reach.
- **Low levels:** 1 = junk rows only, 2 adds meteors, 3 adds the jam and bombs.
- **Higher levels:** more and harder attacks, faster meteors, shorter fuses, longer jams, shorter warnings, earlier enrage, stricter charge-up, shorter stun, tighter shield, longer rests. Big steps are staggered across levels.
- **Formula:** `difficultyTuning` in `js/raid/boss.js`. Each raid saves its level in `difficulty`.
- **Bot teams reach** about 104% of the needed damage at level 1, 80% at 2–3, 70% at 5–7, 60% at 9, 45% at 11, 33–38% at 13–15 (±1.5 points of noise).

### Boss (level 3 defaults)

- **Tuning:** 설정 → 레이드, one sub-menu per group (체력과 시간, 공격, 2단계 충전 공격, 3단계 보호막, 쓰러짐과 시뮬레이션 팀원). Changes show in yellow on top of the level, and one button clears them. The host's values apply, fixed at the start. List and limits: `RAID_TUNING` in `js/raid/boss.js`.
- **Attack timing:** every 18 / 14 / 10 s by phase, every 8 s after the **enrage** at 2:30. Each has a 3 s warning (the main gun glows, icons show what's coming).
- **Attack kinds** (rules in `js/raid/hazards.js`; each can be switched off, which turns it into junk rows):

  | Attack | Phase | Effect |
  | --- | --- | --- |
  | Junk rows | 1+ | 1 row to everyone (2 in phase 3) |
  | Targeted | 1+ | 3 rows to the rider with the lowest stack |
  | Meteors (운석) | 1+ | 3 meteors at your tallest columns, falling over 3 s |
  | Supply jam (고장) | 2+ | No new piece until you pedal 5 revolutions (clears after 12 s) |
  | Bombs (폭탄) | 3 | 2 top blocks become bombs with a 20 s fuse |

  - **Meteors:** columns are marked red down to where they'll stop. Each line you clear while they fall shoots one down. A meteor stops one cell above the stack as a junk cell with a gap under it. The falling piece blocks it, and one that would stop in the top two rows burns up.
  - **Bombs:** clearing a bomb's row defuses it for 300 bonus damage, and that shot fires one tier bigger. A bomb that runs out pushes up 1 junk row.
- **Phase 2 (66% HP), charge-up:** the team's average pedaling (% of each target) fills a meter. Full within 12 s (10 s at 100%) stuns the boss for 6 s (damage ×2). Missing it sends 2 junk rows to everyone.
- **Phase 3 (33% HP), shield:** damage ×0.3 until clears by *different* riders break up to 3 pips (fewer in small groups). It fades after 25 s.
- **Help:** clearing 2+ lines removes one junk row from the teammate with the highest stack.
- **Down:** topping out clears the bottom 10 rows and rests you for 5 s (shorter the harder the team pedals). Nobody is eliminated.
- **Results** show the team's work (riders, help) beside each rider's own damage. There's no ranking between riders.

### Screen

`js/raid/hud/space.js`, with flying effects in `js/raid/raid-scene.js`.

- **Show, don't explain.** No feed, hints, score table, labels or player card. The only words are the clock and short callouts: 2단계 / 3단계, 밟아!, 기절!, 보호막, 깨짐!, 폭주!, 네 줄! / T-스핀!
- **Ships:** every board is a spaceship.
  - Teammates' boards stand beside yours, bottom-aligned, showing their real stack (4 updates/s).
  - The hull has a forked bow with a turret on each prong, wings and engines. Flames grow with pedaling.
  - Your pedal bar is built into the right wall.
- **Mothership** across the top, with the HP bar over it (white trail for recent damage).
  - It gathers scorch marks and fires as HP drops.
  - Its main gun aims at you, glows before attacks and recoils when it fires.
  - Stunned: dark windows, electricity. Enraged: red. Beaten: explodes and breaks in two (토벌! or 도망쳤다…).
- **Boards:** incoming rows hatched red (`+N` on yours), a reticle on a targeted rider, a green `+` for help. Downed boards dim and grey out (yours with a revive ring).
- **Clear attacks** escalate:
  - A single fires one bolt, a double one per prong, a triple adds the centre.
  - A quad, T-spin or back-to-back fires a thick beam with a screen flash.
  - Hits freeze the game for a few frames, shake the mothership and leave a scorch.
  - Damage numbers pop and merge (`N 콤보`), and `×2` marks stunned hits. Shots turn gold while stunned and splash off the shield.
- **Charge-up:** a red orb grows under the gun, ringed by the team meter. Lasers, as thick as each rider's pedaling, bend into it. **Shield:** a segmented membrane; broken segments keep a dot in the breaker's color.
- **Supply:** pieces form in a portal on the right and float to the drop point on a tractor beam.
- **Background:** stars stream down faster with pedaling, and stretch into warp lines above target.

### Network

- **Relay:** tablets talk through a small relay that only forwards messages within a room (`relay/relay.js`, no dependencies). `node server.js` runs it on the game's port.
- **Try it locally:** open three browser *windows* (not tabs: hidden tabs don't draw) on `http://localhost:5173`. Other devices on the Wi-Fi use the address `node server.js` prints.
- **Messages:**
  - The host sends full boss state twice a second, events immediately.
  - Teammates send their state and unacknowledged events 4 times a second.
  - Sequence numbers mean a dropped connection loses or double-counts nothing. Play continues locally while offline.
- **Host takeover:** after 4 s without the host, the relay makes the longest-connected teammate host. It continues from the last state.
- **Standalone relay:** `node relay/relay.js` (`PORT`, default 8787; `HOST`; `GET /status` returns `{"rooms": n}`). Serve the game over HTTPS for Web Bluetooth and the relay behind TLS. The relay sees only grade/class/number labels and game numbers.
- **Public relay:** the development PC, through Tailscale Funnel at `wss://desktop-dj0jrtb.tail4413e8.ts.net` (`PUBLIC_RELAY` in `js/raid/session.js`).
  - The Pages build uses it by default. 설정 → 레이드 → 연결 or `?relay=wss://…` overrides it. A page served by `node server.js` uses its own relay.
  - **Setup:** run `tools/relay-host/install.ps1` once (admin PowerShell). It clones `main` to `C:\relay\exergaming-tetris` and registers a boot task for `relay-host.ps1`.
  - **What the task does:** keeps the relay running on 127.0.0.1 and fetches `main` every 3 minutes. If `relay/` changed, it restarts the relay once no room is live (waiting at most 3 hours).
  - Funnel is set once with `tailscale funnel --bg 8787`. Log: `C:\relay\relay-host.log`. The PC must stay on and awake.

### Tests

- `node tools/raid-test.mjs`: a relay, a host and two teammates over real WebSockets, played by bots at 10×. The host drops partway; the test checks the takeover and that both remaining tablets end with matching damage.
- `node tools/simulate.mjs`: plays the raid offline with three simulated teammates (and the race).

## 마법사의 탑 (co-op on one board, prototype)

Everyone clears lines on one wide board, and each line becomes a step up a tower to the wizard's castle, ahead of rising water. Code: `js/bridge/`. The code still says bridge / plank (older names), and records use the id `cb`.

### Board

- **Size:** 6 columns per player (at least 10; 36 for 6 players), 18 visible rows.
- **Pieces:**
  - Each player moves their own piece anywhere.
  - Falling pieces pass through each other and only hit landed blocks.
  - Teammates' falling pieces are see-through with a numbered tag.
- **Colors:** each player's blocks are one color (cyan, pink, amber, lime, violet, orange).
- **Zones:** each player has a home zone (dotted borders, color bar under the board) where their pieces appear. Pieces can go anywhere.
- **Full rows:** teams of 1–3 must fill every cell; teams of 4–5 may leave 1 gap per row, teams of 6 may leave 2 (`GAPS_BY_TEAM`). Without this, bot teams almost never cleared 24–36-wide rows.

### Falling: pedaling only

- **Fall speed:** 0.3 + 4.5 × gear rows/s, at most 4.8 (at target).
- **Gear:** follows your pedal ratio with a 1 s time constant (`GEAR_SECONDS`, about the last 2 s; on the admin page as 페달 반응 시간), since the flywheel and cadence detection make per-piece speed changes impossible. It was 2 s; with the phone pedal, a change of pace took 8–11 s to reach 90% of the new falling speed. It's capped at 1 (`MAX_RATIO`): target is the top falling speed, so pedalling harder than target (or mashing A/D) does nothing. It was 1.4, which rewarded going above target.
- **Gear bar:** the left panel shows it with no numbers. It's full at target (the top speed), going red → yellow → green.
- **No soft drop, hard drop or hold.**

### Zone wipes

- **When:** your piece has no room in your zone, or a landing leaves blocks in the hidden rows above a zone.
- **What happens:** the referee empties that zone's columns, and you keep playing. Cells left hanging in neighbouring zones fall as connected groups, lowest first (`settleFloating()`), and any lines they complete clear.
- **The cost:** the zone must be refilled before those rows can clear.
- **Screen:** your wipe flashes red with 구역 비움; a teammate's shows 비움!

### Steps and water

- **Steps per clear:** 1 / 3 / 5 / 8 for 1–4 lines. 1 step = 1 m = the score.
- **The team** stands together on the top step and climbs as soon as a step lands.
- **Water:**
  - Starts 5 steps below the team (`START_PLANKS`, about 50 s).
  - Rises at 0.10 steps/s (0.06 solo, whose 10-wide board is slower to fill), never faster over time.
- **No banking:** the water speeds up by +0.015/s for each step beyond 15 ahead, up to 0.25/s (`trainSpeed()`). A struggling team always gets the base speed.
- **Ceiling:** pedal-limited falling caps a team at about 15 pieces per player per minute, about 9 lines/min (0.15/s).
- **Caught:** when the water reaches the team, a 3 s ring appears. A new step saves them; otherwise the game ends. Nobody is underwater during play.

### Towers and endless

The host picks in the room; 탑 연습 picks on the tower screen. `js/bridge/levels.js`.

| Tower | Height | Hazards |
| --- | --- | --- |
| 버섯 탑 | 10 m | fog |
| 덩굴 탑 | 18 m | + weird pieces |
| 바위 탑 | 26 m | + rocks |
| 눈꽃 탑 | 34 m | all, up to 2 players hit at once |
| 마법사의 성 | 42 m | all, up to 3 at once, strongest |
| 끝없는 탑 | — | all, strength grows with time |

- **On a tower, hazards ramp with height,** up to the tower's `peak` (1 = endless at 5 minutes) and `maxTargets`, so the hardest stretch is just below the top.
- **Win:** reach the castle.
- **Stars:** 1 for reaching the top, 2 within height ÷ 0.09 s, 3 within height ÷ 0.12 s.
- **Records:** the tower screen shows each student's best stars and fastest climb per tower, and their best endless height. Class standings count endless only.

### Hazards

The referee picks them and sends a `hazard` message to every tablet. The curve is `hazardPlan()` in `js/bridge/rules.js`. Turn hazards off with 설정 → 게임 방식 → 위험 요소 (the host's setting applies in a room).

- **Timing:** the first comes about 20 s in, with a 3 s warning (the target zone blinks; a callout says who gets what).
- **Endless ramp:** over 5 minutes, gaps shrink from 22–32 s to 8–12 s. Every 3 minutes one more player is hit at once, always sparing one.
- **Targets:** players hit together get the same kind and one callout ("1·3번에게 안개"). The referee avoids repeat targets. Rock waves don't count as hitting anyone.

| Hazard | Effect |
| --- | --- |
| **안개 (fog)** | Bottom 9–13 rows of the target's zone hidden for 14–20 s, **on their tablet only**. Solo: a random left or right half (`cols`). Teammates see a light haze and "안개 · N번은 안 보여요". |
| **괴상한 조각 (weird piece)** | The target's next piece is one of six big odd shapes (`WEIRD_TYPES` in `js/engine.js`): no hold, simple kicks. |
| **바위 (rocks)** | Board-wide: small stones hang over the board for 8 s, then drop one by one and stick. |

- **Rocks in detail:**
  - Each rock is 3–4 connected cells (at most 3 × 3, `rockShape()`), spread with a free column between them (`rockCluster()`).
  - Count: 1.5 → 3 plus 0.5 → 0.9 per extra 6 columns (`ROCK_BASE`, `ROCK_PER_ZONE`). Endless with 6 players: 4 → 8.
  - While hanging they collide with nothing, shake in their last 2 s and show dashed landing outlines in drop order.
  - They drop 0.25 s apart at 30 rows/s. Their cells count toward lines, and they can bury holes or wipe a zone.

### Screen

- **HUD line** above the board: height climbed (and the castle's height on a tower), and 물까지, the steps to the water.
- **Tower:**
  - It's 6 cells wide and stands at the right edge, full height. For teams of 5–6 it costs about 11% of the cell size.
  - Cleared rows turn to wood and fly to their step; the steps switchback up a stone tower.
  - Faint outlines show the steps still to build, the next three dashed red.
- **Tower view** (`towerGeometry()`): the castle is always at the top, and the camera keeps the team 6 steps above the bottom. If the rest of the climb doesn't fit, a cloud band hides the middle ("↑ N m", or "↑ 끝없이"). It fades over the last 2 m, so the stairs meet the balcony.
- **Wizard** (`js/bridge/tower-art.js`): on the balcony, he points his staff and shouts each spell ("뿌옇게 되어라!", "이상해져라!", "바위야, 떨어져라!") with a beam to the target. He laughs when the water wins and panics near the top.
- **Intro** (7 s, tap or Enter skips; `drawIntroScene()`): 다 같이 줄을 채워 탑을 올라요! with a looping picture of a row becoming a step. In a networked game skipping only lengthens your countdown.
- **Victory** (7.5 s): the team climbs onto the balcony and jumps ("영차!" … "쿵!"). The wizard falls into the water ("푸하!") and his hat lands on your climber. Then 꼭대기! with time and stars.

### Sync and bots

- **One referee owns the board** (`referee.js`).
  - A tablet shows its piece on landing and sends the cells with the board version it saw.
  - The referee applies landings in arrival order and sends each change as a numbered step (`client.js`).
- **Late landings** move down by rows cleared since; cells that overlap a teammate's earlier block are dropped and fade. Nothing is moved or rejected.
- **Bots** (`bot.js`) fill empty seats. Placement weights:
  - Holes −2.5 (a buried hole blocks a row for everyone).
  - Bumpiness −0.5.
  - A bonus for partly filled wide rows.
  - −0.12 per column outside their lane, ranging up to 4 columns out.
- **Bots and hazards:**
  - Under fog, a bot plans from what it can see, avoids its fogged cells (−1.5 each) and works up to 6 columns into neighbours' lanes.
  - While rocks hang, it scores each placement after dropping the rocks, so they sit flush (0.7 holes per rock instead of 1.2).
- **Simulated latency** in 혼자 연습: `link.js` delays messages by 설정's latency (default 150 ms per hop, ±30%, in order).

### Playing over the network

`js/bridge/net.js`.

- **Rooms:** the same room screen and relay as the raid. 6 seats: the host first, then joiners in order, then bots. Anyone past 6 waits.
- **Who runs what:** the host's tablet runs the referee and bots. Every other tablet runs only its own seat. `NetLink` has `FakeLink`'s shape (`'*'` = everyone, `'ref'` = host).
- **Resync:** a tablet asks for the whole board (`sync`) after reconnecting, when a step is missing for 1 s, or when a piece is unconfirmed for 3 s. It then resends pieces the referee never got.
- **The host keeps running** while paused or hidden.
- **Not handled yet:**
  - If the host drops for 6 s or the relay names a new host, the game ends for everyone (`host-lost`).
  - A teammate who leaves leaves their zone unplayed.
  - Nobody can join mid-game.

### Settings and tools

- **Settings:** 설정 → 게임 방식 → 팀 인원 (1–6, default 6), 연결 지연 흉내 (0–600 ms), 위험 요소. Tuning constants: `BRIDGE` in `js/bridge/rules.js`.
- `node tools/bridge-sim.mjs [games] [latency ms] [on|off] [tower 1–5]`: all-bot teams of every size (`off` = no hazards; a tower number reports tops and stars).
- `node tools/tower-net-test.mjs [tower 1–5]`: a relay, a host, two teammates and a host bot at 10×. It cuts one connection, drops another's messages for 6 s, and checks every board matches the referee's.

**Bot results** (150 ms, 4 games each, so rough):

| Team | Towers (with hazards) | Endless, hazards | Endless, no hazards |
| --- | --- | --- | --- |
| 1 | 버섯 1/4, 덩굴 4/4, 바위 2/4 | — | outlasts the 10-min cap |
| 2–3 | 버섯 half or more, 덩굴 a quarter, nothing higher | 2–3 min | 2: outlast the cap; 3: about 5 min |
| 4–6 | 버섯–바위 nearly always (2–3 stars), 눈꽃 3/4, castle only teams of 6 (half) | 5–9 min | outlast the 10-min cap |

- **Pace:** each bot places about 13–17 pieces a minute.
- **Weakest:** teams of 3, the widest board that needs full rows.
- **Overstated cost:** bots never help each other or call out under fog, so hazards cost them more than they would a real team.

## 서버 난이도 (admin page)

`admin.html` sets difficulty values for everyone on one relay.

- **Address:** `https://twilight-devcra.github.io/exergaming-tetris/admin.html` (public relay) or `http://localhost:5173/admin.html`. It connects like the game (`?relay=wss://…` works).
- **What it changes:** 마법사의 탑 only:
  - Water: speed, start distance, speed-up when ahead, top speed, grace.
  - Steps per 1–4 lines and gaps for teams of 4–6.
  - Fall speed.
  - Hazards: timing, ramp, warning, fog, rocks.

  The raid has its own difficulty 1–15 and host tuning.
- **Schema:** `TOWER_TUNING` in `js/bridge/rules.js` (label, unit, note, range, step). Adding a value adds it to the page with no relay restart. More modes go in `MODES` in `admin.html`.
- **The page** shows the water speed per minute (team and solo), the connected devices and every room, refreshed every 5 s. Unsaved changes are orange, non-defaults blue.

### Admin key

- **Where:** the relay creates it in `.relay/admin-key.txt` (relay PC: `C:\relay\exergaming-tetris\.relay\admin-key.txt`). `ADMIN_KEY` in the environment overrides it.
- **Changing it:** edit the file. It's read on every admin message, with no restart; an empty or missing file keeps the current key. Open dashboards ask for the new key on their next refresh.
- `node server.js` prints a link with the key; the page remembers it per browser.
- **Protection:** 5 wrong keys close the connection. `server.js` doesn't serve dot-paths, so the key file stays private.

### How values travel

- **Save:** sends `{ t: 'admin', op: 'set' }`. The relay stores non-default values in `.relay/tuning.json` (it survives restarts and `git reset`) and sends `{ t: 'tuning', values }` to every device.
- **Devices** get the values on connecting (the room list's connection is enough), keep the last ones in localStorage (`pedalblocks.serverTuning`, `js/tuning.js`) and clamp them to the schema.
- **A game never changes once started.** The tower host puts its values in the start message (`start.tuning`). Every tablet resets `BRIDGE` to defaults and applies them (`applyTowerTuning()`).
- **Solo practice** uses the device's last values. The tools use defaults, or `settings.towerTuning`.

### Balance test (밸런스 측정)

A short solo test play that recommends the tower values. Code: `js/bridge/balance.js`.

- **Open it:** the tower card's **테스트 플레이로 추천값 구하기** button. It stores the saved server values on the device and opens `index.html?balance`. Kids' menus don't show it.
- **Two tests:**
  - **기본 측정** (2 min): measures how fast you build steps.
  - **위험 요소 측정** (4 min 30 s): measures what each hazard costs (see below).
- **Both:** solo, 10-wide board, no bots, no latency, water never rises, not saved to game records. Pedal at target, because fall speed follows the pedal (auto-pedal 100% on a PC).
- **Result screen:** run stats, then warnings if the run was under 60 s, the pedal was outside 85–120%, or no line was cleared.
- **Knobs** (kept on the device):
  - **실력:** ×0.6 to ×3 the average student. Your pace ÷ this = the average pace.
  - **빠듯함:** five steps, 아주 여유 있게 to 아주 빠듯하게.

**How each value is set.** The table updates as the knobs move.

| Value | Rule |
| --- | --- |
| Water speed | Average solo pace × `TEAM_FROM_SOLO` (1.17) × 55–102% by tightness |
| Start distance | Average time to the first step × 2.2–1.05 cushion |
| Speed-up when ahead, top speed | Same ratio to water speed as the defaults |
| Grace | 5 s → 2 s by tightness |
| Hazards | Defaults × tightness: times ×1.4 → ×0.8, strength ×0.7 → ×1.2 (보통 = defaults) |
| Steps per line, gaps, fall speed, weird notice | Current server values (the run used them) |

- **Pace:** steps per second. Cells in rows with no covered hole count too, so a run that ends mid-quad isn't penalised.
- **`TEAM_FROM_SOLO`:** bot team pace (teams of 2–6, default hazards) ÷ bot solo pace, measured the same way. Re-measure it after rule changes with `node tools/balance-sim.mjs calibrate`.
- **Noise:** a 2-minute run varies by about ±20%. A bot gets about 0.075 water at 보통/보통 (the default is 0.10).

**Buttons:**
- **관리 화면에 넣기:** opens `admin.html#suggest=…` with the values as unsaved (orange) changes. Nothing applies until 저장하고 적용.
- **값 복사:** copies the list and the JSON.
- **다시 측정 / 다른 측정 / 나가기:** run the same test again, go back to the test choice, or go to the title screen.

### Hazard test (위험 요소 측정)

- **Schedule:** 20 s without hazards, then fog → weird piece → rocks every 28 s, three of each (`HAZARD_TEST`). Strength is the start of the ramp, with the server's hazard values.
- **Cost of one hazard:** the work done from its warning until 6 s after it ends, compared with the hazard-free pace, shown as seconds lost. Work = lines cleared + cells in rows with no covered hole ÷ 10. Steps are too lumpy over 20 s, and placed cells hardly change because the pedal sets the fall speed. Stretches with a zone wipe are left out of the baseline.
- **Also shown:** holes added and zone wipes.
- **Pooling:** one hazard varies by ±14–20 s, so one run can't separate the kinds. Every hazard is saved on the device (`pedalblocks.hazardEvents`, last 600) with the server's hazard values. The table pools runs with the current values and shows mean ± error. A verdict needs the mean to exceed twice the error. **위험 측정 기록 지우기** clears the saved runs.
- **Recommendations:** still shown, using the hazard-free pace.

Bot, 48 hazards of each kind:

| Hazard | Time lost | Holes added |
| --- | --- | --- |
| Rocks | 9 ± 2 s | 1.6 |
| Fog (half board) | −3 ± 2.5 s | 0.9 |
| Weird piece | 2 ± 3 s | 0.1 |

Only rocks clearly cost the bot anything. Real players forget what's under the fog, so expect them to differ.

**Bot runs:** `node tools/balance-sim.mjs [runs] [skill 0–6] [tightness 0–4]` for the basic test, `node tools/balance-sim.mjs hazards [runs]` for the hazard test.

### Play records (플레이 기록)

Every finished game is sent to the relay for balance tuning. Code: `js/session-log.js` (device), `relay/relay.js` (storage), `js/session-stats.js` (tables).

- **What's sent:** the game record without class, number, name, per-second RPM or race distance trace. Grade stays. Ratings follow as separate records (`kind: 'rating'`), balance tests as `kind: 'balance'`.
- **When:** the device queues records (`pedalblocks.sessionQueue`, last 300) and sends them after each game and on start. Only records the relay acknowledges leave the queue, so offline games go later.
- **Stored:** `.relay/sessions.jsonl`, one record per line, de-duplicated by id. The relay accepts up to 600 records a minute per connection, 32 KB each, and stops at 200 MB.
- **Tower detail:** the device that ran the referee (solo, or the host) adds `detail` (`telemetry()` in `js/bridge/referee.js`):
  - Per seat: pieces, cells, lines, zone wipes, merged cells, hazards received, bot or not.
  - Every 5 s: seconds, team lines, height, water, filled cells, holes, pieces per seat.
  - Every hazard: time, kind, targets. Plus the closest the water came and how often it reached the team.
  - Every tablet also records bots, hazards on, hazards on it, and the tower values in force.
- **Admin page card** (after the key; 새로 고침 reloads):
  - Filters: period, sensor-only, the tower values saved now, games under 30 s.
  - 마법사의 탑 per tower and team size: success, stars, time, height, lines and steps per minute, board fill, closest water, water reached, zone wipes, rating.
  - Per seat (solo players, team players, bots): pieces, cells and lines per minute, share of team lines, wipes, merged cells, hazards.
  - Hazard impact: target's pieces per minute, team lines per minute and holes per minute during each kind's window (warning to 6 s after), against hazard-free stretches. Pooled across games, so rough.
  - Endless per minute: lines per minute, board fill, holes, steps to the water, games still going.
  - Raid per difficulty, race per grade, and pooled balance tests from every device.
- **Buttons:** JSON 내려받기 saves the loaded records (the last 5,000). 보관하고 비우기 renames the file to `sessions-<date>.jsonl` and starts a new one.

## Code map

| Path | What |
| --- | --- |
| `js/engine.js` | Puzzle rules: SRS with wall kicks, 7-bag, hold, ghost, lock delay, junk rows, scoring, seeded RNG |
| `js/game.js` | One game: engine + mode + pedal stats |
| `js/main.js` | Screens and app flow |
| `js/variants/` | Modes (`base.js`, supply and conveyor base classes, race, raid) |
| `js/renderer.js`, `js/draw.js` | Canvas drawing: dark esports-HUD style, Korean labels, the left feed, the moving floor grid |
| `js/theme.js`, `css/themes.css` | Themes |
| `js/pedal/` | Cardio-P pedal over Web Bluetooth (`pedal-link.js`, `cadence-est.js`, from `exergaming-web-prototype`) and the simulator (`pedal.js`, `pedal-input.js`) |
| `js/storage.js` | Settings, game log, weekly class standings, CSV export |
| `js/raid/` | Raid: `boss.js` (rules, run by the host), `hazards.js`, `raid-scene.js`, `session.js` (relay, roles, takeover, offline), `bot-player.js`, `hud/` |
| `js/bridge/` | 마법사의 탑: `rules.js`, `referee.js`, `client.js`, `bot.js`, `net.js`, `link.js`, `levels.js`, `bridge-game.js`, `bridge-draw.js`, `tower-art.js`, `balance.js` |
| `js/room-list.js` | The 열린 방 list |
| `js/tuning.js`, `admin.html` | Server difficulty values and their page |
| `js/session-log.js`, `js/session-stats.js` | Play records: queue and send, then the admin tables |
| `relay/relay.js` | Relay: rooms, host takeover, room list, server values, admin key. `server.js` attaches it |
| `tools/` | `simulate.mjs`, `raid-test.mjs`, `bridge-sim.mjs`, `tower-net-test.mjs`, `balance-sim.mjs`, `relay-host/` |

- **Drawing:** all art is drawn in code. A mode can take over the side panels (`drawHud`), background (`drawBackdrop`) or board frame (`drawBoardFrame`) by returning true (`js/variants/base.js`).
- **Fonts:** Chakra Petch (numbers, Latin) and Noto Sans KR from Google Fonts, falling back to system fonts offline.

## Data

- **Stored on the tablet** for each game (an anonymous copy also goes to the relay, see Play records): grade, class, number, score, cadence stats, a per-second RPM trace and the kid's 1–3 rating. No names.
- **Class standings:** per class, the average of every student's best score this week, kept separately per mode and grade.
- **Export:** 설정 → 기록 → CSV 내보내기, with a `playedAgain` column (the same student started another game within 10 minutes).

## Known gaps

- No numbers are tuned with real kids yet (including raid HP and attack timing, tuned against bots).
- Game records live on one tablet. The relay keeps only anonymous play records and server values, so class standings don't sync.
- The public relay is up only while the development PC is on. Without it, rooms from the Pages build can't connect (혼자 하기 still works).
- No PIN lock on settings.
- The gamepad mapping is assumed (`GAMEPAD` in `js/controls.js`).
- Rules follow the community Tetris Wiki guideline until The Tetris Company provides the official one.
- Auto-pause on idle pedaling only works with a sensor connected.
