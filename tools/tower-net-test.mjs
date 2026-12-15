// 마법사의 탑 네트워크 시험: node tools/tower-net-test.mjs [탑 1~5, 기본 0 = 끝없는 탑]
// 중계 서버를 띄우고, 방장 1 + 팀원 2 태블릿(각자 봇이 자기 자리를 한다) + 방장의 시뮬레이션 팀원 1 이 실제 WebSocket 으로 한 보드를 쌓는다.
// 시간은 약 10배 빠르게. 중간에 팀원A 의 연결을 끊고, 팀원B 가 보내는 메시지를 잠시 버려서 다시 맞추기(sync)가 되는지 본다.
// 끝나면 모든 태블릿의 보드가 심판의 보드와 같고, 모두 같은 결과로 끝났는지 본다.
import { createRequire } from 'module';
import http from 'http';
import { TowerSession } from '../js/bridge/net.js';
import { BridgeGame } from '../js/bridge/bridge-game.js';
import { BridgeBot } from '../js/bridge/bot.js';

const require = createRequire(import.meta.url);
const { attachRelay } = require('../relay/relay.js');
const level = Number(process.argv[2] || 0);
const STEP = 0.05;
const TARGET = 60;
let gameClock = 0;

const server = attachRelay(http.createServer());
await new Promise((resolve) => server.listen(0, resolve));
const url = `ws://localhost:${server.address().port}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (ok, message) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`); if (!ok) failures.push(message); };

const tablets = ['방장', '팀원A', '팀원B'].map((label) => ({ label, session: new TowerSession({ url, member: { label }, level }), game: null, bot: null }));
const [host, a, b] = tablets;
const pump = () => tablets.forEach((tablet) => tablet.session.update(STEP));

async function until(condition, label, seconds = 5) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    pump();
    if (condition()) return true;
    await sleep(20);
  }
  check(false, `timed out: ${label}`);
  return false;
}

host.session.createRoom();
await until(() => host.session.room, 'host gets a room');
a.session.joinRoom(host.session.room);
b.session.joinRoom(host.session.room);
await until(() => host.session.lobby.members.length === 3 && host.session.lobby.members.every((member) => !member.label.includes('…')), 'host sees both teammates');
host.session.addBot();
await until(() => [a, b].every((tablet) => tablet.session.memberList().length === 4), 'teammates see the lobby');
check(true, `lobby: 3 tablets + 1 bot in room ${host.session.room}, tower ${host.session.levelName()}`);

host.session.start();
await until(() => tablets.every((tablet) => tablet.session.pendingStart()), 'everyone gets the start');
for (const tablet of tablets) {
  const start = tablet.session.pendingStart();
  tablet.game = new BridgeGame({ targetRpm: TARGET, net: { session: tablet.session, start } }, start.seed, { headless: true, clock: () => gameClock });
  tablet.bot = new BridgeBot(tablet.game.me, { skill: 1, random: Math.random });
}
check(new Set(tablets.map((tablet) => tablet.game.meIndex)).size === 3, `seats: ${tablets.map((tablet) => `${tablet.label}=${tablet.game.meIndex}`).join(', ')}`);

// B 가 보내는 메시지를 버리는 동안 (블록이 사라졌다가 다시 맞추기로 되살아나야 한다)
let dropB = false;
const sendB = b.session.sendTo.bind(b.session);
b.session.sendTo = (to, data) => { if (!dropB) sendB(to, data); };

const referee = host.game.referee;
let checks = 0;
let mismatches = 0;
let syncs = 0;
const onMessage = referee.onMessage.bind(referee);
referee.onMessage = (from, message) => { if (message.t === 'sync') syncs++; onMessage(from, message); };
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

let step = 0;
while (tablets.some((tablet) => !tablet.game.over) && gameClock < 600_000) {
  gameClock += STEP * 1000;
  step++;
  pump();
  for (const tablet of tablets) {
    if (tablet.game.over) continue;
    tablet.game.update(STEP, tablet.bot.actions(STEP), tablet.bot.ratio() * TARGET);
  }
  // 30초: A 의 연결을 끊는다 (다시 붙는다). 50~56초: B 가 보내는 것을 버린다 (놓은 블록이 사라진다)
  if (step === 600) a.session.socket.close();
  if (step === 1000) dropB = true;
  if (step === 1120) dropB = false;
  // 같은 번호까지 받았고 기다리는 내 블록이 없으면 심판과 같은 보드여야 한다
  for (const tablet of [a, b]) {
    const me = tablet.game.me;
    if (me.version === referee.version && !me.pending.length && !me.buffered.size) {
      checks++;
      if (!same(me.grid, referee.grid)) mismatches++;
    }
  }
  if (step % 5 === 0) await sleep(5); // 약 10배 빠르게: 중계를 거칠 시간을 준다
}

const results = tablets.map((tablet) => tablet.game.overReason);
console.log(`  ${(gameClock / 1000).toFixed(0)}초 (게임 시간), 계단 ${referee.planks}, 줄 ${referee.stats.lines}, 블록 ${JSON.stringify(Object.values(referee.stats.pieces))}, 겹침 ${referee.stats.merged}, 위험 ${referee.stats.hazards || 0}`);
check(tablets.every((tablet) => tablet.game.over), `all tablets finished: ${results.join(', ')}`);
check(new Set(results).size === 1, 'everyone ended with the same result');
check(a.session.reconnects >= 1, `A reconnected (${a.session.reconnects}x)`);
check(syncs >= 2, `referee answered ${syncs} sync requests`);
check(checks > 100 && mismatches === 0, `teammate boards matched the referee ${checks - mismatches}/${checks} times`);
for (const tablet of [a, b]) check(same(tablet.game.me.grid, referee.grid), `${tablet.label}'s final board equals the referee's`);
check(tablets.every((tablet) => (referee.stats.pieces[tablet.game.me.id] || 0) > 10), `every person placed pieces: ${tablets.map((tablet) => referee.stats.pieces[tablet.game.me.id]).join(', ')}`);
const summaries = tablets.map((tablet) => tablet.game.summary());
check(summaries.every((summary) => summary.lines === referee.stats.lines), `team lines agree on every tablet (${summaries.map((summary) => summary.lines).join(', ')})`);

for (const tablet of tablets) tablet.session.leave();
server.close();
console.log(failures.length ? `\n${failures.length} failed` : '\nall ok');
process.exit(failures.length ? 1 : 0);
