// 다리 (협동, 한 보드): 여러 명이 넓은 보드 하나에서 각자 자기 블록을 움직여 넓은 줄을 지운다.
// 지운 줄이 다리 판자가 되고, 쉬지 않고 걷는 친구가 그 다리를 건넌다. 다리 끝에 닿아 버티지 못하면 판이 끝난다.
// 이 파일: 보드 크기, 값, 블록 하나를 움직이는 규칙 (Pilot). 화면·연결과 무관해서 Node 에서도 돈다.
import { pieceCells, KICKS_I, KICKS_JLSTZ, PIECE_TYPES, seededRandom, isWeird, boxSizeOf } from '../engine.js';

export const BRIDGE = {
  COLS_PER_PLAYER: 6,      // 한 사람 몫의 칸 (6명이면 36칸)
  MIN_COLS: 10,
  VISIBLE_ROWS: 18,
  HIDDEN_ROWS: 2,
  // 낙하: 페달만 정한다. 초당 줄 = CREEP + PEDAL × 기어. 아래 키(빨리 내리기)도 세게 떨어뜨리기도 없다
  // 기어 = 페달 비율을 GEAR_SECONDS 시정수로 천천히 따라가는 값 (약 최근 8초의 평균). 페달은 관성이 있어 블록마다 늦추고 높일 수 없다
  GEAR_SECONDS: 4,
  CREEP_ROWS: 0.3,
  PEDAL_ROWS: 4.5,
  MAX_RATIO: 1.4,
  LOCK_DELAY: 0.5,
  MAX_LOCK_RESETS: 15,
  // 다리: 처음 판자, 지운 줄 수마다 판자 (여러 줄을 한 번에 지우면 더 많이)
  START_PLANKS: 8,
  PLANKS_FOR_LINES: [0, 1, 3, 5, 8],
  // 걷는 속도 (판자/초) = WALK_START + WALK_RAMP × 시간. 끝에 닿으면 EDGE_GRACE 초 버틴다
  WALK_START: 0.08,
  WALK_RAMP: 0.0012,
  EDGE_GRACE: 3,
  // 넓은 줄은 다 채우기 어렵다: 팀이 클수록 한 줄에 빈칸을 몇 개까지 남겨도 지워진다 (사람 수 → 빈칸)
  GAPS_BY_TEAM: [0, 0, 1, 1, 1, 1, 2],
  // 위험 요소: 한 사람(구역)에게만 온다. 심판이 고르고 WARN 초 전에 모두에게 알린다. 같은 사람에게 두 번 잇달아 오지 않는다
  HAZARD_FIRST: 20,          // 첫 위험까지 (초)
  HAZARD_EVERY: [22, 32],    // 그 뒤 간격 (초, 이 사이에서 고른다)
  HAZARD_WARN: 3,            // 미리 알림 (초)
  HAZARD_KINDS: ['fog', 'weird'],
  FOG_SECONDS: 14,           // 안개: 그 사람 태블릿에서만 자기 구역 아래쪽이 가려진다
  FOG_ROWS: 9,               //       가려지는 줄 수 (보이는 18줄 중 아래부터)
  WEIRD_SHOW_SECONDS: 10,    // 괴상한 조각: 다음 블록 하나가 큰 이상한 모양이 된다 (표시는 이만큼, 블록은 놓을 때까지)
};

// 안개가 덮는 줄: 보드 맨 아래 FOG_ROWS 줄
export const FOG_TOP = BRIDGE.VISIBLE_ROWS + BRIDGE.HIDDEN_ROWS - BRIDGE.FOG_ROWS;
// 괴상한 조각의 벽 차기: 제자리, 옆으로 한두 칸, 한 칸 위 (y 는 위키 표기: +y = 위)
const KICKS_WEIRD = [[0, 0], [-1, 0], [1, 0], [0, 1], [-2, 0], [2, 0], [0, 2]];

export const gapsAllowed = (players) => BRIDGE.GAPS_BY_TEAM[Math.max(0, Math.min(6, players))] ?? 0;
export const rowClears = (row, gaps) => row.filter((cell) => !cell).length <= gaps && row.some(Boolean);

export const boardWidth = (players) => Math.max(BRIDGE.MIN_COLS, BRIDGE.COLS_PER_PLAYER * players);
export const BOARD_ROWS = BRIDGE.VISIBLE_ROWS + BRIDGE.HIDDEN_ROWS;
export const emptyGrid = (width) => Array.from({ length: BOARD_ROWS }, () => Array(width).fill(null));
export const emptyRow = (width) => Array(width).fill(null);

// 사람마다 맡은 구역 (블록이 나오는 자리). 구역은 안내일 뿐, 블록은 보드 어디로든 갈 수 있다
// x 칸이 누구 구역인가 (사람 번호)
export function zoneIndexAt(x, players, width) {
  for (let index = 0; index < players; index++) if (x < zoneOf(index, players, width).end) return index;
  return players - 1;
}

export function zoneOf(index, players, width) {
  const start = Math.round((index * width) / players);
  const end = Math.round(((index + 1) * width) / players);
  return { start, end, center: (start + end) / 2 };
}

export const fallRowsPerSecond = (ratio) => BRIDGE.CREEP_ROWS + BRIDGE.PEDAL_ROWS * Math.max(0, Math.min(BRIDGE.MAX_RATIO, ratio));

export const cellsOf = (piece) => pieceCells(piece.type, piece.rotation).map(([x, y]) => [piece.x + x, piece.y + y]);

export function fitsGrid(grid, piece) {
  const width = grid[0].length;
  for (const [x, y] of cellsOf(piece)) {
    if (x < 0 || x >= width || y >= grid.length) return false;
    if (y >= 0 && grid[y][x]) return false;
  }
  return true;
}

// 지운 줄(rows, 지우기 전 번호) 때문에 y 줄이 몇 칸 내려가는가
export const shiftAfterClear = (y, rows) => rows.filter((row) => row > y).length;

// 한 사람의 블록: 7개 묶음, 홀드, 이동·회전(벽 차기), 페달 낙하, 고정 지연.
// grid 는 부딪히는 칸 (확정된 보드 + 내가 놓았지만 아직 확인받지 못한 칸). 다른 사람의 떨어지는 블록과는 부딪히지 않는다
export class Pilot {
  constructor(seed) {
    this.random = seededRandom(seed);
    this.bag = [];
    this.queue = [];
    this.refill();
    this.piece = null;
    this.holdType = null;
    this.holdUsed = false;
    this.gravity = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lowestY = 0;
  }

  refill() {
    while (this.queue.length < 5) {
      if (!this.bag.length) {
        this.bag = [...PIECE_TYPES];
        for (let i = this.bag.length - 1; i > 0; i--) {
          const j = Math.floor(this.random() * (i + 1));
          [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
        }
      }
      this.queue.push(this.bag.pop());
    }
  }

  // 내 구역 가운데에 블록을 내보낸다. 막혀 있으면 구역 안의 옆자리, 구역 안에 자리가 없으면 false (꼭대기까지 참)
  spawn(grid, zone, type = null) {
    const pieceType = type || this.queue.shift();
    this.refill();
    if (this.place(grid, zone, pieceType)) return true;
    if (!type) this.queue.unshift(pieceType); // 다음에 다시
    return false;
  }

  place(grid, zone, type) {
    const home = Math.round(zone.center - boxSizeOf(type) / 2);
    for (let offset = 0; offset < zone.end - zone.start; offset++) {
      for (const x of offset ? [home - offset, home + offset] : [home]) {
        const piece = { type, rotation: 0, x, y: 0 };
        if (cellsOf(piece).some(([cx]) => cx < zone.start || cx >= zone.end)) continue;
        if (!fitsGrid(grid, piece)) continue;
        const lowered = { ...piece, y: 1 };
        this.piece = fitsGrid(grid, lowered) ? lowered : piece;
        this.gravity = 0;
        this.lockTimer = 0;
        this.lockResets = 0;
        this.lowestY = this.piece.y;
        return true;
      }
    }
    return false;
  }

  hold(grid, zone) {
    if (!this.piece || this.holdUsed || isWeird(this.piece.type)) return false; // 괴상한 조각은 보관해서 피할 수 없다
    const current = this.piece.type;
    this.piece = null;
    const ok = this.holdType ? this.place(grid, zone, this.holdType) : this.spawn(grid, zone);
    this.holdType = current;
    this.holdUsed = true;
    return ok;
  }

  afterManeuver() {
    if (this.piece.y > this.lowestY) {
      this.lowestY = this.piece.y;
      this.lockResets = 0;
    }
    if (this.lockResets < BRIDGE.MAX_LOCK_RESETS) {
      this.lockTimer = 0;
      this.lockResets++;
    }
  }

  move(grid, deltaX) {
    if (!this.piece) return false;
    const moved = { ...this.piece, x: this.piece.x + deltaX };
    if (!fitsGrid(grid, moved)) return false;
    this.piece = moved;
    this.afterManeuver();
    return true;
  }

  rotate(grid, direction) {
    if (!this.piece || this.piece.type === 'O') return false;
    const from = this.piece.rotation;
    const to = (from + direction + 4) % 4;
    const kicks = isWeird(this.piece.type) ? KICKS_WEIRD : (this.piece.type === 'I' ? KICKS_I : KICKS_JLSTZ)[`${from}>${to}`];
    for (const [kickX, kickY] of kicks) {
      const rotated = { ...this.piece, rotation: to, x: this.piece.x + kickX, y: this.piece.y - kickY };
      if (fitsGrid(grid, rotated)) {
        this.piece = rotated;
        this.afterManeuver();
        return true;
      }
    }
    return false;
  }

  ghostY(grid) {
    if (!this.piece) return 0;
    let y = this.piece.y;
    while (fitsGrid(grid, { ...this.piece, y: y + 1 })) y++;
    return y;
  }

  // 낙하와 고정 지연. 고정되면 { type, cells } 를 돌려준다
  tick(grid, deltaSeconds, rowsPerSecond) {
    if (!this.piece) return null;
    this.gravity += rowsPerSecond * deltaSeconds;
    while (this.gravity >= 1 && this.piece) {
      this.gravity -= 1;
      const lowered = { ...this.piece, y: this.piece.y + 1 };
      if (!fitsGrid(grid, lowered)) {
        this.gravity = 0;
        break;
      }
      this.piece = lowered;
      if (lowered.y > this.lowestY) {
        this.lowestY = lowered.y;
        this.lockResets = 0;
        this.lockTimer = 0;
      }
    }
    const grounded = !fitsGrid(grid, { ...this.piece, y: this.piece.y + 1 });
    if (!grounded) return null;
    this.lockTimer += deltaSeconds;
    if (this.lockTimer < BRIDGE.LOCK_DELAY && this.lockResets < BRIDGE.MAX_LOCK_RESETS) return null;
    const locked = { type: this.piece.type, cells: cellsOf(this.piece) };
    this.piece = null;
    this.holdUsed = false;
    return locked;
  }

  // 보드가 바뀌어(다른 사람 블록이 먼저 놓임) 내 블록이 겹치면 위로 밀어 올린다. 못 올리면 블록을 잃는다
  resolve(grid) {
    if (!this.piece || fitsGrid(grid, this.piece)) return;
    for (let up = 1; up <= 4; up++) {
      const raised = { ...this.piece, y: this.piece.y - up };
      if (fitsGrid(grid, raised)) {
        this.piece = raised;
        return;
      }
    }
    this.piece = null;
    this.holdUsed = false;
  }
}
