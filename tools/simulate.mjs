// 화면 없이 각 변형을 끝까지 돌려 본다: node tools/simulate.mjs
// 간단한 봇이 블록을 놓는다 (가장 낮고 평평한 자리). 페달은 고정 RPM.
// V6 레이드는 연결 없이 (혼자 연습) 시뮬레이션 팀원 3명과 한다.
import { Bot } from './bot.mjs';
import { Game } from '../js/game.js';
import { VARIANTS } from '../js/variants/index.js';
import { RaidSession } from '../js/raid/session.js';

for (const VariantClass of VARIANTS) {
  for (const rpm of [0, 45, 60, 75]) {
    const settings = { targetRpm: 60, startLevel: 1, levelSeconds: 18, maxSeconds: 300, revolutionsPerPiece: 2.5, revolutionsPerRidePiece: 1.5 };
    let raid = null;
    if (VariantClass.id === 'v6') {
      raid = new RaidSession({ member: { label: '봇 선수', grade: 5 } });
      raid.startOffline();
      for (let i = 0; i < 3; i++) raid.addBot();
      raid.start();
      raid.update(3.01); // 카운트다운
      settings.raid = raid;
    }
    const game = new Game(VariantClass, settings, 12345);
    const bot = new Bot();
    const dt = 1 / 60;
    let frames = 0;
    while (!game.over && frames < 60 * 400) {
      const actions = bot.actions(game.engine, dt);
      if (VariantClass.id === 'v2' && game.variant.energy > 75) actions.helpers[2] = true;
      raid?.update(dt);
      game.update(dt, actions, rpm, (rpm / 60) * dt);
      frames++;
    }
    const summary = game.summary();
    const extra = raid ? `  raid=${summary.raidResult} bossLeft=${summary.bossHpLeft}% heals=${summary.heals} downs=${summary.downs}` : '';
    console.log(`${VariantClass.id} rpm=${String(rpm).padStart(2)} → ${summary.endReason.padEnd(8)} ${String(summary.durationSec).padStart(6)}s  score=${summary.score} lines=${summary.lines} level=${summary.level}${extra}`);
  }
}
