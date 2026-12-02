// 화면 없이 각 변형을 끝까지 돌려 본다: node tools/simulate.mjs
// 간단한 봇이 블록을 놓는다 (가장 낮고 평평한 자리). 페달은 고정 RPM.
import { Game } from '../js/game.js';
import { VARIANTS } from '../js/variants/index.js';
import { pieceCells, BOARD_WIDTH } from '../js/engine.js';
globalThis.performance ??= { now: () => Date.now() };

function bestPlacement(engine) {
  const piece = engine.piece;
  let best = null;
  for (let rotation = 0; rotation < 4; rotation++) {
    for (let x = -2; x < BOARD_WIDTH; x++) {
      const candidate = { type: piece.type, rotation, x, y: piece.y };
      if (!engine.fits(candidate)) continue;
      let y = candidate.y;
      while (engine.fits({ ...candidate, y: y + 1 })) y++;
      const cells = pieceCells(piece.type, rotation).map(([cx, cy]) => [x + cx, y + cy]);
      const grid = engine.grid.map((row) => [...row]);
      for (const [cx, cy] of cells) if (cy >= 0) grid[cy][cx] = 'X';
      const full = grid.filter((row) => row.every(Boolean)).length;
      let holes = 0, height = 0;
      for (let col = 0; col < BOARD_WIDTH; col++) {
        let seen = false;
        for (let row = 0; row < grid.length; row++) {
          if (grid[row][col]) { if (!seen) height = Math.max(height, grid.length - row); seen = true; }
          else if (seen) holes++;
        }
      }
      const value = full * 10 - holes * 4 - height;
      if (!best || value > best.value) best = { value, rotation, x };
    }
  }
  return best;
}

const settings = { targetRpm: 60, startLevel: 1, levelSeconds: 18, maxSeconds: 300, revolutionsPerPiece: 2.5, revolutionsPerRidePiece: 1.5 };
for (const VariantClass of VARIANTS) {
  for (const rpm of [0, 45, 60, 75]) {
    const game = new Game(VariantClass, settings, 12345);
    const dt = 1 / 60;
    let decisionDelay = 0;
    let frames = 0;
    while (!game.over && frames < 60 * 400) {
      const actions = { moveSteps: 0, softDrop: false, rotateCW: false, rotateCCW: false, hardDrop: false, hold: false, helpers: [false, false, false] };
      const engine = game.engine;
      decisionDelay -= dt;
      if (engine.piece && decisionDelay <= 0) {
        const plan = bestPlacement(engine);
        if (plan) {
          if (engine.piece.rotation !== plan.rotation) actions.rotateCW = true;
          else if (engine.piece.x !== plan.x) actions.moveSteps = Math.sign(plan.x - engine.piece.x);
          else { actions.hardDrop = true; decisionDelay = 0.6; } // 사람처럼 블록마다 조금 생각한다
        }
      }
      if (VariantClass.id === 'v2' && game.variant.energy > 75) actions.helpers[2] = true;
      game.update(dt, actions, rpm, (rpm / 60) * dt);
      frames++;
    }
    const summary = game.summary();
    console.log(`${VariantClass.id} rpm=${String(rpm).padStart(2)} → ${summary.endReason.padEnd(8)} ${String(summary.durationSec).padStart(6)}s  score=${summary.score} lines=${summary.lines} level=${summary.level}`);
  }
}
