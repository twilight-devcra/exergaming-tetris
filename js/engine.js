// 낙하 블록 퍼즐 규칙 (화면과 무관). 가이드라인을 따른다: 10×20 보드(+ 위쪽 숨은 2줄), 회전 시스템(SRS)과 벽 차기,
// 7개 묶음 무작위, 홀드, 고스트, 0.5초 고정 지연(이동·회전으로 15번까지 연장).
// 게임 진행(레벨, 변형 규칙, 점수 배율)은 js/game.js 가 정한다.

export const BOARD_WIDTH = 10;
export const VISIBLE_ROWS = 20;
export const HIDDEN_ROWS = 2;
export const BOARD_HEIGHT = VISIBLE_ROWS + HIDDEN_ROWS;

export const PIECE_TYPES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

// 회전 상태 0 의 칸 (x, y). y 는 아래로 갈수록 커진다. boxSize 안에서 시계 방향 회전 = (x, y) → (boxSize-1-y, x)
const PIECE_SHAPES = {
  I: { boxSize: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] },
  O: { boxSize: 4, cells: [[1, 0], [2, 0], [1, 1], [2, 1]] },
  T: { boxSize: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
  S: { boxSize: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
  Z: { boxSize: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
  J: { boxSize: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
  L: { boxSize: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
};

// 다리 모드의 괴상한 조각 (위험 요소): 7개 묶음에서는 나오지 않고, 심판이 한 사람에게 하나씩 준다 (js/bridge/rules.js WEIRD_TYPES)
const WEIRD_SHAPES = {
  plus: { boxSize: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]] },
  cup: { boxSize: 3, cells: [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1]] },
  stairs: { boxSize: 3, cells: [[0, 0], [0, 1], [1, 1], [1, 2], [2, 2]] },
  ring: { boxSize: 3, cells: [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]] },
  hook: { boxSize: 4, cells: [[0, 0], [0, 1], [0, 2], [0, 3], [1, 3], [2, 3]] },
  bigT: { boxSize: 5, cells: [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [2, 2], [2, 3]] },
};
export const WEIRD_TYPES = Object.keys(WEIRD_SHAPES);
export const isWeird = (type) => Object.hasOwn(WEIRD_SHAPES, type);
export const boxSizeOf = (type) => (PIECE_SHAPES[type] || WEIRD_SHAPES[type]).boxSize;

// 회전 상태마다 칸 목록을 미리 만든다
const ROTATED_CELLS = {};
for (const [type, shape] of Object.entries(WEIRD_SHAPES)) {
  const states = [shape.cells];
  for (let rotation = 1; rotation < 4; rotation++) states.push(states[rotation - 1].map(([x, y]) => [shape.boxSize - 1 - y, x]));
  ROTATED_CELLS[type] = states;
}
for (const type of PIECE_TYPES) {
  const { boxSize, cells } = PIECE_SHAPES[type];
  const states = [cells];
  for (let rotation = 1; rotation < 4; rotation++) {
    states.push(states[rotation - 1].map(([x, y]) => [boxSize - 1 - y, x]));
  }
  ROTATED_CELLS[type] = type === 'O' ? [cells, cells, cells, cells] : states;
}

export function pieceCells(type, rotation) {
  return ROTATED_CELLS[type][rotation];
}

// SRS 벽 차기. 표는 위키 표기(위가 +y)이고, 적용할 때 y 부호를 뒤집는다. 키 = '시작상태>끝상태'
export const KICKS_JLSTZ = {
  '0>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '1>0': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '1>2': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '2>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '2>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '3>2': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '3>0': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '0>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};
export const KICKS_I = {
  '0>1': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '1>0': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '1>2': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '2>1': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '2>3': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '3>2': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '3>0': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '0>3': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};

// 점수 (가이드라인, 모두 × 레벨 × 변형 배율)
// - 줄 지우기 100/300/500/800, T-스핀 0~3줄 400/800/1200/1600, 미니 T-스핀 0~2줄 100/200/400
// - 백투백: 어려운 지우기(네 줄, 줄을 지운 T-스핀)를 다른 지우기 없이 이어서 하면 그 지우기 점수 ×1.5
//   (보통 지우기는 사슬을 끊고, 줄을 못 지운 T-스핀과 지우지 않은 블록은 끊지 않는다)
// - 콤보: 블록을 놓을 때마다 줄을 지우면 이어진다. 이어진 횟수 × 50 (두 번째 지우기부터)
const LINE_POINTS = [0, 100, 300, 500, 800];
const SPIN_POINTS = { full: [400, 800, 1200, 1600], mini: [100, 200, 400] };
const BACK_TO_BACK = 1.5;
const COMBO_POINTS = 50;
// T 블록 3×3 상자의 네 모서리, 그리고 회전 상태마다 T 가 가리키는 쪽의 두 모서리
const T_CORNERS = [[0, 0], [2, 0], [2, 2], [0, 2]];
const T_FRONT = [[[0, 0], [2, 0]], [[2, 0], [2, 2]], [[2, 2], [0, 2]], [[0, 2], [0, 0]]];

// 가이드라인 낙하 속도: 한 줄 내려가는 데 걸리는 초 = (0.8 - (레벨-1)×0.007)^(레벨-1)
export function gravityRowsPerSecond(level) {
  const clamped = Math.max(1, Math.min(15, level));
  return 1 / Math.pow(0.8 - (clamped - 1) * 0.007, clamped - 1);
}

// 시드가 있는 난수 (같은 시드 = 같은 블록 순서. 나중에 리플레이 대전에 쓴다)
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export class Engine {
  constructor(seed = Date.now()) {
    this.random = seededRandom(seed);
    this.grid = Array.from({ length: BOARD_HEIGHT }, () => Array(BOARD_WIDTH).fill(null));
    this.bag = [];
    this.queue = [];
    this.refillQueue();
    this.piece = null;        // { type, rotation, x, y } 또는 null (다음 블록을 기다리는 중)
    this.holdType = null;
    this.holdUsed = false;
    this.gravityProgress = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lowestY = 0;
    this.score = 0;
    this.lines = 0;
    this.level = 1;            // 줄 점수에 곱한다 (게임이 매 프레임 정한다)
    this.pointsMultiplier = 1; // 줄 지우기 점수 배율
    this.combo = -1;           // 줄을 지운 블록이 이어진 횟수 - 1 (-1 = 이어지지 않음)
    this.backToBack = false;   // 마지막 지우기가 어려운 지우기였는가
    this.lastKick = null;      // 마지막 동작이 회전이면 쓴 벽 차기 번호 (0~4), 아니면 null (T-스핀 판정)
    this.over = false;
    this.overReason = '';
    this.events = [];          // 화면 효과·변형 규칙용. 게임이 프레임마다 비운다
  }

  refillQueue() {
    while (this.queue.length < 6) {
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

  cellsOf(piece) {
    return pieceCells(piece.type, piece.rotation).map(([x, y]) => [piece.x + x, piece.y + y]);
  }

  fits(piece) {
    for (const [x, y] of this.cellsOf(piece)) {
      if (x < 0 || x >= BOARD_WIDTH || y >= BOARD_HEIGHT) return false;
      if (y >= 0 && this.grid[y][x]) return false;
    }
    return true;
  }

  // 큐에서 다음 블록을 꺼낸다 (type 을 주면 그 블록). 놓을 수 없으면 게임 끝
  spawn(type = null) {
    if (this.over || this.piece) return false;
    const pieceType = type || this.queue.shift();
    this.refillQueue();
    return this.place(pieceType);
  }

  place(type) {
    const piece = { type, rotation: 0, x: 3, y: 0 };
    if (!this.fits(piece)) {
      this.end('blocked');
      return false;
    }
    this.piece = piece;
    // 가이드라인: 나오자마자 한 칸 내려간다 (자리가 있으면)
    const lowered = { ...piece, y: piece.y + 1 };
    if (this.fits(lowered)) this.piece = lowered;
    this.gravityProgress = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lowestY = this.piece.y;
    this.lastKick = null;
    this.events.push({ type: 'spawn', pieceType: type });
    return true;
  }

  end(reason) {
    if (this.over) return;
    this.over = true;
    this.overReason = reason;
    this.piece = null;
    this.events.push({ type: 'over', reason });
  }

  get grounded() {
    return !!this.piece && !this.fits({ ...this.piece, y: this.piece.y + 1 });
  }

  // 바닥에 닿은 채 움직이면 고정 지연을 다시 센다 (15번까지)
  afterManeuver() {
    if (this.piece.y > this.lowestY) {
      this.lowestY = this.piece.y;
      this.lockResets = 0;
    }
    if (this.lockResets < Engine.MAX_LOCK_RESETS) {
      this.lockTimer = 0;
      this.lockResets++;
    }
  }

  move(deltaX) {
    if (!this.piece) return false;
    const moved = { ...this.piece, x: this.piece.x + deltaX };
    if (!this.fits(moved)) return false;
    this.piece = moved;
    this.lastKick = null;
    this.afterManeuver();
    return true;
  }

  rotate(direction) {
    if (!this.piece || this.piece.type === 'O') return false;
    const from = this.piece.rotation;
    const to = (from + direction + 4) % 4;
    const kicks = (this.piece.type === 'I' ? KICKS_I : KICKS_JLSTZ)[`${from}>${to}`];
    for (const [index, [kickX, kickY]] of kicks.entries()) {
      const rotated = { ...this.piece, rotation: to, x: this.piece.x + kickX, y: this.piece.y - kickY };
      if (this.fits(rotated)) {
        this.piece = rotated;
        this.lastKick = index;
        this.afterManeuver();
        return true;
      }
    }
    return false;
  }

  ghostY() {
    if (!this.piece) return 0;
    let ghost = { ...this.piece };
    while (this.fits({ ...ghost, y: ghost.y + 1 })) ghost = { ...ghost, y: ghost.y + 1 };
    return ghost.y;
  }

  hardDrop() {
    if (!this.piece) return;
    const distance = this.ghostY() - this.piece.y;
    this.piece = { ...this.piece, y: this.piece.y + distance };
    if (distance > 0) this.lastKick = null;
    this.score += distance * 2;
    this.events.push({ type: 'hardDrop', distance });
    this.lock();
  }

  hold() {
    if (!this.piece || this.holdUsed) return false;
    const current = this.piece.type;
    this.piece = null;
    if (this.holdType) {
      const held = this.holdType;
      this.holdType = current;
      this.place(held);
    } else {
      this.holdType = current;
      this.spawn();
    }
    this.holdUsed = true;
    return true;
  }

  // 맨 아래 줄을 없앤다 (레이드에서 팀원이 방해 줄을 치워 줄 때). 점수는 없다
  removeBottomRow() {
    this.grid.pop();
    this.grid.unshift(Array(BOARD_WIDTH).fill(null));
    if (this.piece && !this.fits(this.piece)) this.piece = { ...this.piece, y: this.piece.y + 1 };
    this.events.push({ type: 'rowRemoved' });
  }

  // 아래에서 방해 줄을 밀어 올린다 (빈칸 하나). 맨 위 줄에 블록이 밀려 나가면 게임 끝
  addGarbage(count = 1) {
    for (let i = 0; i < count; i++) {
      if (this.grid[0].some(Boolean)) {
        this.end('garbage');
        return;
      }
      const gapColumn = Math.floor(this.random() * BOARD_WIDTH);
      this.grid.shift();
      this.grid.push(Array.from({ length: BOARD_WIDTH }, (_, column) => (column === gapColumn ? null : 'G')));
      if (this.piece && !this.fits(this.piece)) {
        const raised = { ...this.piece, y: this.piece.y - 1 };
        if (this.fits(raised)) this.piece = raised;
        else this.end('garbage');
      }
    }
    this.events.push({ type: 'garbage', count });
  }

  // T-스핀 판정 (3 모서리 규칙): T 블록의 마지막 동작이 회전이고, 3×3 상자의 네 모서리 중 셋 이상이 막혀 있으면
  // (벽·바닥 포함) T-스핀. T 가 가리키는 쪽 두 모서리가 다 막혔거나 마지막 벽 차기(5번째)로 들어갔으면 T-스핀, 아니면 미니
  tSpinKind() {
    const piece = this.piece;
    if (piece.type !== 'T' || this.lastKick === null) return null;
    const blocked = ([dx, dy]) => {
      const x = piece.x + dx;
      const y = piece.y + dy;
      return x < 0 || x >= BOARD_WIDTH || y >= BOARD_HEIGHT || (y >= 0 && !!this.grid[y][x]);
    };
    if (T_CORNERS.filter(blocked).length < 3) return null;
    return T_FRONT[piece.rotation].every(blocked) || this.lastKick === 4 ? 'full' : 'mini';
  }

  lock() {
    const spin = this.tSpinKind();
    const cells = this.cellsOf(this.piece);
    const type = this.piece.type;
    for (const [x, y] of cells) {
      if (y >= 0) this.grid[y][x] = type;
    }
    this.piece = null;
    this.holdUsed = false;
    this.events.push({ type: 'lock', cells });
    // 블록 전체가 보이는 칸 위에서 고정되면 끝 (lock out)
    if (cells.every(([, y]) => y < HIDDEN_ROWS)) {
      this.end('lockout');
      return;
    }
    this.clearLines(spin);
  }

  // spin = 'full' | 'mini' | null (방금 놓은 블록의 T-스핀)
  clearLines(spin = null) {
    const scale = this.level * this.pointsMultiplier;
    const fullRows = [];
    this.grid.forEach((row, rowIndex) => {
      if (row.every(Boolean)) fullRows.push(rowIndex);
    });
    const count = fullRows.length;
    if (!count) {
      this.combo = -1;
      // 줄을 못 지운 T-스핀도 점수가 있다 (백투백 사슬은 그대로)
      if (spin) {
        const points = Math.round(SPIN_POINTS[spin][0] * scale);
        this.score += points;
        this.events.push({ type: 'tspin', spin, points, multiplier: this.pointsMultiplier });
      }
      return;
    }
    this.grid = this.grid.filter((row, rowIndex) => !fullRows.includes(rowIndex));
    while (this.grid.length < BOARD_HEIGHT) this.grid.unshift(Array(BOARD_WIDTH).fill(null));
    const base = (spin && SPIN_POINTS[spin][count]) || LINE_POINTS[count];
    const difficult = count === 4 || !!spin;
    const backToBack = difficult && this.backToBack;
    this.backToBack = difficult;
    this.combo++;
    const points = Math.round((base * (backToBack ? BACK_TO_BACK : 1) + COMBO_POINTS * this.combo) * scale);
    this.score += points;
    this.lines += count;
    this.events.push({ type: 'clear', rows: fullRows, count, points, multiplier: this.pointsMultiplier,
      spin, backToBack, combo: this.combo, basePoints: Math.round(base * scale) });
  }

  // 낙하와 고정 지연을 진행한다. rowsPerSecond = 지금 낙하 속도, softDrop = 아래 키를 누르고 있는가
  tick(deltaSeconds, rowsPerSecond, softDrop) {
    if (!this.piece) return;
    const speed = softDrop ? Math.max(rowsPerSecond, Engine.SOFT_DROP_ROWS_PER_SECOND) : rowsPerSecond;
    this.gravityProgress += speed * deltaSeconds;
    while (this.gravityProgress >= 1 && this.piece) {
      this.gravityProgress -= 1;
      const lowered = { ...this.piece, y: this.piece.y + 1 };
      if (!this.fits(lowered)) {
        this.gravityProgress = 0;
        break;
      }
      this.piece = lowered;
      this.lastKick = null;
      if (softDrop) this.score += 1;
      if (this.piece.y > this.lowestY) {
        this.lowestY = this.piece.y;
        this.lockResets = 0;
        this.lockTimer = 0;
      }
    }
    if (this.piece && this.grounded) {
      this.lockTimer += deltaSeconds;
      if (this.lockTimer >= Engine.LOCK_DELAY_SECONDS || this.lockResets >= Engine.MAX_LOCK_RESETS) this.lock();
    }
  }
}

Engine.LOCK_DELAY_SECONDS = 0.5;
Engine.MAX_LOCK_RESETS = 15;
Engine.SOFT_DROP_ROWS_PER_SECOND = 20;
