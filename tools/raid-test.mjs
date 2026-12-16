// 레이드 네트워크 시험: node tools/raid-test.mjs
// 중계 서버를 띄우고, 방장 1 + 팀원 2 태블릿(각자 봇이 판을 한다)이 실제 WebSocket 으로 레이드를 한다.
// 시간은 10배 빠르게 (보스 180초 = 약 18초). 중간에 방장 태블릿을 끊어서 다른 태블릿이 이어받는지 본다.
import { createRequire } from 'module';
import http from 'http';
import { Bot } from './bot.mjs';
import { Game } from '../js/game.js';
import { RaidVariant } from '../js/variants/v6-raid.js';
import { RaidSession } from '../js/raid/session.js';
import { RAID } from '../js/raid/boss.js';
import { RoomList } from '../js/room-list.js';

const require = createRequire(import.meta.url);
const { attachRelay } = require('../relay/relay.js');
const SPEED = 10;
// 게임 시계 (ms): 실제보다 SPEED 배 빠르게 간다. 팀원 태블릿이 레이드 시각을 어림할 때 이것을 쓴다
let gameClock = 0;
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
  label, session: new RaidSession({ url, member: { label, grade: 5 }, clock: () => gameClock }), game: null, bot: new Bot(0.5), alive: true, index,
}));
const [host, a, b] = tablets;
const pumpLobby = () => { gameClock += TICK_MS; tablets.forEach((tablet) => tablet.alive && tablet.session.update(TICK_MS / 1000)); };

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

// 방 목록: 대기 중인 방은 보이고 (방장 이름, 사람 수), 다른 모드의 목록에는 없다
const roomList = new RoomList(url, 'raid').start();
const towerList = new RoomList(url, 'tower').start();
await until(() => roomList.rooms.some((room) => room.code === host.session.room && room.players === 3), 'room list shows the waiting room', 5, pumpLobby);
const listed = roomList.rooms.find((room) => room.code === host.session.room);
check(listed?.name === '방장' && listed?.detail.startsWith('난이도'), `room list: ${JSON.stringify(listed)}`);
check(towerList.ready && towerList.rooms.length === 0, 'tower room list does not show raid rooms');
towerList.stop();
check(listed?.kind === 'raid', 'room list carries the room mode');
check(await roomList.lookup(host.session.room) === 'raid' && await roomList.lookup('0000') === null, 'lookup tells a room code\'s mode, null for no room');

// 한 사람은 한 방에만: 나가면 바로 빠지고, 다른 방을 만들면 앞의 방에서 빠진다
const visitor = new RaidSession({ url, member: { label: '손님', grade: 5 } });
const pumpAll = () => { pumpLobby(); visitor.update(TICK_MS / 1000); };
visitor.joinRoom(host.session.room);
await until(() => host.session.memberList().some((member) => member.label === '손님'), 'host sees the visitor', 5, pumpAll);
visitor.leave();
await until(() => !host.session.memberList().some((member) => member.label === '손님'), 'a member who leaves disappears from the host at once', 2, pumpAll);
check(!host.session.relayMembers.some((member) => member.id === visitor.me), 'relay drops a member who leaves (not just marks them disconnected)');
const mover = new RaidSession({ url, member: { label: '이사', grade: 5 } });
const pumpMover = () => { pumpLobby(); mover.update(TICK_MS / 1000); };
mover.joinRoom(host.session.room);
await until(() => host.session.memberList().some((member) => member.label === '이사'), 'host sees the mover', 5, pumpMover);
mover.leave();
mover.createRoom(); // 같은 태블릿이 새 방을 만든다
await until(() => mover.room && mover.room !== host.session.room && !host.session.memberList().some((member) => member.label === '이사'), 'moving to a new room leaves the old one', 5, pumpMover);
check(true, 'one person is in one room at a time');
mover.leave();

host.session.addBot();
host.session.start();
await until(() => tablets.every((tablet) => tablet.session.view?.status === 'running'), 'all tablets see the start', 5, pumpLobby);
for (const tablet of tablets) {
  tablet.game = new Game(RaidVariant, { targetRpm: 60, revolutionsPerPiece: 1.5, raid: tablet.session }, 100 + tablet.index);
}
check(true, 'raid started on all tablets');
await until(() => !roomList.rooms.length, 'room list drops a room once its raid starts', 5, pumpLobby);
check(true, 'room list: a running raid is not listed');
roomList.stop();

// 10배 빠르게: 실제 50ms 마다 0.05초짜리 걸음 10번
let killedAt = null;
let newHost = null;
let attacksSeen = 0;
const rpm = 66;
const stepAll = (speed = SPEED) => {
  for (let i = 0; i < speed; i++) {
    gameClock += STEP * 1000;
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
// 나가기(leave)가 아니라 끊김: 중계에 알리지 않고 연결만 닫는다 (태블릿이 꺼졌다)
host.session.wantOpen = false;
host.session.socket.onclose = null;
host.session.socket.close();
const seqAtKill = Object.fromEntries([a, b].map((tablet) => [tablet.label, tablet.session.seq]));
killedAt = Date.now();
// 넘겨받는 동안은 실제 빠르기로 (중계가 4초를 기다린다: 10배로 돌리면 게임 속 40초가 되어 버린다)
await until(() => (newHost = [a, b].find((tablet) => tablet.session.isHost && tablet.session.boss)), 'a teammate takes over as host', 8, () => stepAll(1));
const seqAtTakeover = Object.fromEntries([a, b].map((tablet) => [tablet.label, tablet.session.seq]));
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
  // 방장이 바뀌는 동안 지운 줄은 새 방장이 이전 스냅샷부터 다시 돌린 시간에 들어가, 그때의 배율(기절·보호막)이
  // 이 태블릿이 본 것과 다를 수 있다. 그 줄들의 점수만큼과, 끝 무렵 한 번(10% 또는 네 줄 800) 은 봐준다
  const duringTakeover = tablet.session.history.filter((event) => event.seq > seqAtKill[tablet.label] && event.seq <= seqAtTakeover[tablet.label])
    .reduce((sum, event) => sum + event.points * (RAID.STUN_MULTIPLIER - RAID.SHIELD_LEAK), 0);
  const slack = Math.max(0.1 * local, 800) + duringTakeover;
  check(Math.abs(counted - local) <= slack, `${tablet.label}: host's count matches the tablet's own within ${Math.round(slack)} (${Math.round(counted)} vs ${Math.round(local)})`);
}
check(finalState.status === 'won' || finalState.status === 'lost', `raid finished: ${finalState.status} at t=${finalState.t.toFixed(0)}`);

for (const tablet of tablets) tablet.session.leave();
bad.leave();
server.close();
console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
process.exit(failures.length ? 1 : 0);
