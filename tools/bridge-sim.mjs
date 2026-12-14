// 마법사의 탑(다리) 모드를 화면 없이 끝까지 돌려 본다: node tools/bridge-sim.mjs [판 수] [지연 ms] [on | off = 위험 요소 끔] [노선 1~5, 없으면 끝없이]
// 모든 자리(나 포함)를 봇이 한다. 팀 2~6명마다 버틴 시간, 걸은 거리, 줄, 팀원 블록과 겹친 블록, 꼭대기까지 차서 비운 구역을 본다.
import { BridgeGame } from '../js/bridge/bridge-game.js';
import { BridgeBot } from '../js/bridge/bot.js';

const runs = Number(process.argv[2] || 6);
const latencyMs = Number(process.argv[3] ?? 150);
const hazards = process.argv[4] !== 'off';
const level = Number(process.argv[5] || 0);
const STEP = 1 / 30;
const TARGET = 60;

for (let team = 1; team <= 6; team++) {
  const rows = [];
  for (let run = 0; run < runs; run++) {
    const seed = 1000 + run * 97 + team;
    const game = new BridgeGame({ targetRpm: TARGET, bridgeTeam: team, bridgeLatencyMs: latencyMs, bridgeHazards: hazards, bridgeLevel: level }, seed, { headless: true });
    const me = new BridgeBot(game.me, { skill: 1, random: Math.random });
    while (!game.over && game.elapsed < 600) game.update(STEP, me.actions(STEP), me.ratio() * TARGET, 0);
    const refStats = game.referee.stats;
    const pieces = Object.values(refStats.pieces).reduce((a, b) => a + b, 0);
    const merged = game.clients.reduce((sum, client) => sum + client.stats.merged, 0);
    rows.push({ arrived: game.overReason === 'arrived' ? 1 : 0, stars: game.summary().stars, seconds: game.elapsed, meters: game.meters(), lines: refStats.lines, clears: refStats.clears, pieces, merged, wipes: refStats.wipes, hazards: refStats.hazards || 0 });
  }
  const mean = (key) => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
  const width = new BridgeGame({ targetRpm: TARGET, bridgeTeam: team }, 1, { headless: true }).width;
  console.log(`팀 ${team} (${width}칸): ${mean('seconds').toFixed(0)}초 (${Math.min(...rows.map((r) => r.seconds)).toFixed(0)}~${Math.max(...rows.map((r) => r.seconds)).toFixed(0)})`
    + `  ${mean('meters').toFixed(0)}m  줄 ${mean('lines').toFixed(1)} (지우기 ${mean('clears').toFixed(1)})`
    + (level ? `  꼭대기 ${(mean('arrived') * 100).toFixed(0)}%  별 ${mean('stars').toFixed(1)}` : '')
    + `  블록/분/사람 ${(mean('pieces') / (mean('seconds') / 60) / team).toFixed(1)}  겹침 ${mean('merged').toFixed(1)}  비움 ${mean('wipes').toFixed(1)}  위험 ${mean('hazards').toFixed(1)}`);
}
