// 밸런스 측정(js/bridge/balance.js)을 봇으로 해 본다.
//   node tools/balance-sim.mjs [판 수] [실력 칸 0~6] [빠듯함 칸 0~4]
//     관리자가 하는 것과 같은 판 (혼자, 2분, 물·위험 없음)을 봇이 하고, 잰 것과 마지막 판의 추천 값을 찍는다.
//   node tools/balance-sim.mjs calibrate [판 수] [초]
//     TEAM_FROM_SOLO 를 다시 잰다: 봇이 혼자 (밸런스 측정 그대로) 쌓는 빠르기 대 팀 2~6명이 (위험 요소 기본값으로) [초] 동안 쌓는 빠르기
import { BridgeGame } from '../js/bridge/bridge-game.js';
import { BridgeBot } from '../js/bridge/bot.js';
import { BRIDGE_DEFAULTS, TOWER_TUNING } from '../js/bridge/rules.js';
import { tuningId, fieldDefault } from '../js/tuning.js';
import { BALANCE_SECONDS, SKILL_STOPS, SKILL_DEFAULT, TIGHT_STOPS, TIGHT_DEFAULT, TEAM_FROM_SOLO, measureBalance, recommendTower, soloPace } from '../js/bridge/balance.js';

const STEP = 1 / 30;
const TARGET = 60;

// 물 없이 seconds 초 동안 봇만으로 한 판. 반환: 끝난 판
function play({ team, hazards, seconds, seed }) {
  const game = new BridgeGame({ targetRpm: TARGET, bridgeTeam: team, bridgeLatencyMs: team > 1 ? 150 : 0, bridgeHazards: hazards, bridgeLevel: 0,
    balance: { seconds } }, seed, { headless: true });
  const me = new BridgeBot(game.me, { skill: 1, random: Math.random });
  while (!game.over) game.update(STEP, me.actions(STEP), me.ratio() * TARGET, 0);
  return game;
}

if (process.argv[2] === 'calibrate') {
  const runs = Number(process.argv[3] || 8);
  const seconds = Number(process.argv[4] || 240);
  const rate = (team, hazards) => {
    let planks = 0;
    let time = 0;
    for (let run = 0; run < runs; run++) {
      const game = play({ team, hazards, seconds, seed: 9000 + run * 13 + team });
      planks += game.referee.planks;
      time += game.elapsed;
    }
    return planks / time;
  };
  // 혼자는 관리자가 하는 그대로 잰다 (2분, soloPace): 처음 몇십 초가 느린 것까지 같은 셈으로
  let solo = 0;
  for (let run = 0; run < runs; run++) solo += soloPace(measureBalance(play({ team: 1, hazards: false, seconds: BALANCE_SECONDS, seed: 700 + run * 17 }))) / runs;
  const teams = [2, 3, 4, 5, 6].map((team) => ({ team, calm: rate(team, false), hazards: rate(team, true) }));
  console.log(`혼자 (밸런스 측정 ${BALANCE_SECONDS}초): 초당 ${solo.toFixed(4)}계단`);
  for (const row of teams) console.log(`팀 ${row.team}: 위험 없이 ${row.calm.toFixed(4)}, 위험 있게 ${row.hazards.toFixed(4)} (혼자의 ${(row.hazards / solo).toFixed(2)}배)`);
  const mean = (key) => teams.reduce((sum, row) => sum + row[key], 0) / teams.length;
  console.log(`팀 평균 ÷ 혼자 = ${(mean('hazards') / solo).toFixed(2)} (위험 없이 ${(mean('calm') / solo).toFixed(2)}). 지금 TEAM_FROM_SOLO = ${TEAM_FROM_SOLO}`);
} else {
  const runs = Number(process.argv[2] || 4);
  const skill = Number(process.argv[3] ?? SKILL_DEFAULT);
  const tight = Number(process.argv[4] ?? TIGHT_DEFAULT);
  let measure = null;
  for (let run = 0; run < runs; run++) {
    measure = measureBalance(play({ team: 1, hazards: false, seconds: BALANCE_SECONDS, seed: 500 + run * 31 }));
    console.log(`판 ${run + 1}: ${measure.seconds}초 블록 ${measure.pieces} 줄 ${measure.lines} [${measure.clearSizes.join('/')}] 계단 ${measure.planks}`
      + ` 첫 계단 ${measure.firstPlankAt ?? '-'}초 쌓아 둔 칸 ${measure.stackCells} 구멍 ${measure.holes} 비움 ${measure.wipes}`
      + ` 페달 ${(measure.pedalRatio * 100).toFixed(0)}% → 분당 ${(soloPace(measure) * 60).toFixed(1)}계단`);
  }
  const { values, why, numbers } = recommendTower(measure, skill, tight, {});
  console.log(`\n실력 ${SKILL_STOPS[skill].label} (×${SKILL_STOPS[skill].factor}), ${TIGHT_STOPS[tight].label} (물 = 보통 빠르기의 ${Math.round(numbers.pace * 100)}%)`);
  console.log(`보통 학생: 혼자 분당 ${(numbers.averageSolo * 60).toFixed(1)}계단, 팀 분당 ${(numbers.averageTeam * 60).toFixed(1)}계단, 첫 계단 ${numbers.firstAt.toFixed(0)}초`);
  for (const field of TOWER_TUNING) {
    if (field.group) {
      console.log(`-- ${field.group}`);
      continue;
    }
    const id = tuningId(field);
    const base = fieldDefault(BRIDGE_DEFAULTS, field);
    console.log(`${values[id] === base ? ' ' : '*'} ${field.label}: ${base} → ${values[id]} ${field.unit || ''} (${why[id]})`);
  }
}
