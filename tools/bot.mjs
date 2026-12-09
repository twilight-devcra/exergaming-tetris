// 시험용 봇: 블록을 가장 낮고 평평한 자리에 놓는다 (tools/simulate.mjs, tools/raid-test.mjs)
import { pieceCells, BOARD_WIDTH } from '../js/engine.js';
globalThis.performance ??= { now: () => Date.now() };

export function bestPlacement(engine) {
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

// 한 프레임의 조작. 사람처럼 블록마다 thinkSeconds 만큼 생각한다
export class Bot {
  constructor(thinkSeconds = 0.6) {
    this.thinkSeconds = thinkSeconds;
    this.delay = 0;
  }

  actions(engine, deltaSeconds) {
    const actions = { moveSteps: 0, softDrop: false, rotateCW: false, rotateCCW: false, hardDrop: false, hold: false, helpers: [false, false, false] };
    this.delay -= deltaSeconds;
    if (engine.piece && this.delay <= 0) {
      const plan = bestPlacement(engine);
      if (plan) {
        if (engine.piece.rotation !== plan.rotation) actions.rotateCW = true;
        else if (engine.piece.x !== plan.x) actions.moveSteps = Math.sign(plan.x - engine.piece.x);
        else { actions.hardDrop = true; this.delay = this.thinkSeconds; }
      }
    }
    return actions;
  }
}
