// 레이드 네트워크 시험: node tools/raid-test.mjs
// 중계 서버를 띄우고, 방장 1 + 팀원 2 태블릿(각자 봇이 판을 한다)이 실제 WebSocket 으로 레이드를 한다.
// 시간은 10배 빠르게 (보스 180초 = 약 18초). 중간에 방장 태블릿을 끊어서 다른 태블릿이 이어받는지 본다.
import { createRequire } from 'module';
import http from 'http';
import { Bot } from './bot.mjs';
import { Game } from '../js/game.js';
import { RaidVariant } from '../js/variants/v6-raid.js';
import { RaidSession } from '../js/raid/session.js';

const require = createRequire(import.meta.url);
const { attachRelay } = require('../relay/relay.js');
const SPEED = 10;
const TICK_MS = 50;
const STEP = 0.05;

const server = attachRelay(http.createServer());
await new Promise((resolve) => server.listen(0, resolve));
const url = `ws://localhost:${server.address().port}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };

async function until(condition, label, seconds = 5, tick = () => {}) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    tick();
    if (condition()) return true;
    await sleep(TICK_MS);
  }
  check(false, `timed out: ${label}`);
  return false;
}

const tablets = ['방장', '팀원A', '팀원B'].map((label, index) => ({
  label, session: new RaidSession({ url, member: { label, grade: 5 } }), game: null, bot: new Bot(0.5), alive: true, index,
}));
const [host, a, b] = tablets;
const pumpLobby = () => tablets.forEach((tablet) => tablet.alive && tablet.session.update(TICK_MS / 1000));

host.session.createRoom();
await until(() => host.session.room, 'host gets a room', 5, pumpLobby);
check(host.session.isHost, `host created room ${host.session.room}`);
a.session.joinRoom(host.session.room);
b.session.joinRoom(host.session.room);
await until(() => host.session.memberList().length === 3, 'host sees both teammates', 5, pumpLobby);
await until(() => a.session.memberList().length === 3 && b.session.memberList().length === 3, 'teammates get snapshots', 5, pumpLobby);
check(true, 'lobby: 3 tablets in the room');

const bad = new RaidSession({ url, member: { label: 'x', grade: 5 } });
bad.joinRoom('0000');
await until(() => bad.status === 'error', 'wrong code is refused', 5);
check(bad.error === 'no-room', 'joining a missing room reports no-room');

host.session.addBot();
host.session.start();
await until(() => tablets.every((tablet) => tablet.session.view?.status === 'running'), 'all tablets see the start', 5, pumpLobby);
for (const tablet of tablets) {
  tablet.game = new Game(RaidVariant, { targetRpm: 60, startLevel: 1, levelSeconds: 18, maxSeconds: 300, revolutionsPerPiece: 1.5, revolutionsPerRidePiece: 1.5, raid: tablet.session }, 100 + tablet.index);
}
check(true, 'raid started on all tablets');

// 10배 빠르게: 실제 50ms 마다 0.05초짜리 걸음 10번
let killedAt = null;
let newHost = null;
let attacksSeen = 0;
const rpm = 66;
const stepAll = () => {
  for (let i = 0; i < SPEED; i++) {
    for (const tablet of tablets) {
      if (!tablet.alive) continue;
      tablet.session.update(STEP);
      const game = tablet.game;
      if (game.over) continue;
      if (tablet.session.raidTime() < 0) continue;
      const before = game.engine.events.length;
      game.update(STEP, tablet.bot.actions(game.engine, STEP), rpm, (rpm / 60) * STEP);
      attacksSeen += game.frameEvents.filter((event) => event.type === 'garbage').length;
      void before;
    }
  }
};
await until(() => (host.session.boss?.state.t ?? 0) >= 70, 'raid reaches t=70', 20, stepAll);
const beforeKill = structuredClone(host.session.boss.state);
check(attacksSeen > 0, `boss attacks reached tablets as junk rows (${attacksSeen} so far)`);
const ackA = beforeKill.members[a.session.me];
check(ackA && ackA.damage > 0, `host counted teammate A's damage (${Math.round(ackA?.damage || 0)})`);

// 방장이 사라진다
host.alive = false;
host.session.leave();
killedAt = Date.now();
await until(() => (newHost = [a, b].find((tablet) => tablet.session.isHost && tablet.session.boss)), 'a teammate takes over as host', 8, stepAll);
check(!!newHost, `${newHost?.label} took over ${((Date.now() - killedAt) / 1000).toFixed(1)}s after the host dropped`);
if (newHost) {
  const t = newHost.session.boss.state.t;
  check(t >= 70, `boss resumed from the snapshot at t=${t.toFixed(1)} (hp ${Math.round(newHost.session.boss.state.hp)}/${Math.round(newHost.session.boss.state.maxHp)})`);
}

await until(() => [a, b].every((tablet) => tablet.game.over), 'raid ends on both remaining tablets', 30, stepAll);
const finalState = (newHost || a).session.view;
for (const tablet of [a, b]) {
  const summary = tablet.game.summary();
  check(['won', 'lost'].includes(summary.raidResult), `${tablet.label}: ${summary.raidResult}, boss ${summary.bossHpLeft}% left, damage ${summary.score} (local estimate ${Math.floor(tablet.game.variant.damage)}), heals ${summary.heals}, helped ${summary.helped}`);
  const counted = finalState.members[tablet.session.me]?.damage || 0;
  const local = tablet.game.variant.damage;
  check(Math.abs(counted - local) / Math.max(1, local) < 0.1, `${tablet.label}: host's count matches the tablet's own within 10% (${Math.round(counted)} vs ${Math.round(local)})`);
}
check(finalState.status === 'won' || finalState.status === 'lost', `raid finished: ${finalState.status} at t=${finalState.t.toFixed(0)}`);

for (const tablet of tablets) tablet.session.leave();
bad.leave();
server.close();
console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
process.exit(failures.length ? 1 : 0);
