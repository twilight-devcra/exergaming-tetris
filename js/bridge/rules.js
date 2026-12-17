// 다리 (협동, 한 보드): 여러 명이 넓은 보드 하나에서 각자 자기 블록을 움직여 넓은 줄을 지운다.
// 지운 줄이 다리 판자가 되고, 쉬지 않고 걷는 친구가 그 다리를 건넌다. 다리 끝에 닿아 버티지 못하면 판이 끝난다.
// 이 파일: 보드 크기, 값, 블록 하나를 움직이는 규칙 (Pilot). 화면·연결과 무관해서 Node 에서도 돈다.
import { pieceCells, KICKS_I, KICKS_JLSTZ, PIECE_TYPES, seededRandom, isWeird, boxSizeOf } from '../engine.js';
import { applyValues, cleanValues } from '../tuning.js';

export const BRIDGE = {
  COLS_PER_PLAYER: 6,      // 한 사람 몫의 칸 (6명이면 36칸)
  MIN_COLS: 10,
  VISIBLE_ROWS: 18,
  HIDDEN_ROWS: 2,
  // 낙하: 페달만 정한다. 초당 줄 = CREEP + PEDAL × 기어. 아래 키(빨리 내리기)도 세게 떨어뜨리기도 없다
  // 기어 = 페달 비율을 GEAR_SECONDS 시정수로 따라가는 값 (약 최근 2초의 평균). 페달은 관성이 있어 블록마다 늦추고 높일 수 없다.
  // 2초였다: 휴대폰 페달로 해 보니 박자를 바꾼 것이 낙하에 보이기까지 너무 오래 걸려 1초로 (관리 화면에서 바꾼다)
  // 따라가는 페달 비율은 MAX_RATIO 에서 자른다: 그보다 빨리 밟아도 (A/D 키를 마구 눌러도) 기어가 MAX 위로 쌓여 오래 버티지 않는다.
  // 1.4 였다: 목표보다 빨리 밟으면 더 빨리 떨어졌다. 이제 목표가 끝이다 (막대가 꽉 차면 가장 빠르다): 더 세게 밟을 까닭이 없게
  GEAR_SECONDS: 1,
  CREEP_ROWS: 0.3,
  PEDAL_ROWS: 4.5,
  MAX_RATIO: 1,
  LOCK_DELAY: 0.5,
  MAX_LOCK_RESETS: 15,
  // 다리: 처음 판자, 지운 줄 수마다 판자 (여러 줄을 한 번에 지우면 더 많이)
  START_PLANKS: 5,          // 처음에 물이 팀보다 몇 계단 아래인가 (모든 탑과 끝없는 탑이 같다)
  PLANKS_FOR_LINES: [0, 1, 3, 5, 8],
  // 걷는 속도 (판자/초): 내내 같다 (빨라지면 판 길이가 정해져 버린다). 끝에 닿으면 EDGE_GRACE 초 버틴다
  // 페달 낙하로는 한 사람이 분에 블록 15개쯤이 끝이라 팀은 분에 9줄쯤 (0.15/초)이 끝이다. 걷기는 그보다 느리다.
  // 보드가 한 사람 몫(6칸)보다 넓으면 (혼자서 10칸) 그만큼 느리게: walkSpeed()
  WALK_SPEED: 0.10,
  // 물이 차오르는 빠르기: 팀이 물보다 LEAD_FREE 칸 넘게 앞서 있으면 넘는 칸마다 LEAD_GAIN 씩 빨라진다 (MAX 까지): 계단을 마냥 쌓아 둘 수 없다.
  // 못 따라오는 팀에게는 늘 기본 빠르기다 (더 어려워지지 않는다)
  LEAD_FREE: 15,
  LEAD_GAIN: 0.015,
  MAX_SPEED: 0.25,
  EDGE_GRACE: 3,
  // 넓은 줄은 다 채우기 어렵다: 팀이 클수록 한 줄에 빈칸을 몇 개까지 남겨도 지워진다 (사람 수 → 빈칸, 0 = 사람 없음 자리)
  GAPS_BY_TEAM: [0, 0, 0, 0, 1, 1, 2],
  // 위험 요소: 구역(사람)마다 온다. 심판이 고르고 WARN 초 전에 모두에게 알린다. 같은 사람에게 두 번 잇달아 오지 않는다
  // 시간이 갈수록 어려워지는 것은 위험 요소다: HAZARD_RAMP 초 동안 간격이 줄고 안개가 길고 높아진다 (…_LATE 까지),
  // 그리고 HAZARD_MORE_EVERY 초마다 한 번에 걸리는 사람이 한 명씩 는다 (한 명은 늘 빼고). 그래서 판은 끝없이 어려워진다
  HAZARD_FIRST: 20,          // 첫 위험까지 (초)
  HAZARD_RAMP: 300,
  HAZARD_EVERY: [22, 32],    // 위험 사이 간격 (초, 이 사이에서 고른다): 처음
  HAZARD_EVERY_LATE: [8, 12],//                                          RAMP 뒤
  HAZARD_MORE_EVERY: 180,
  HAZARD_WARN: 3,            // 미리 알림 (초)
  HAZARD_KINDS: ['fog', 'weird', 'rock'],
  FOG_SECONDS: [14, 20],     // 안개: 그 사람 태블릿에서만 자기 구역 아래쪽이 가려진다 (처음, RAMP 뒤)
  FOG_ROWS: [9, 13],         //       가려지는 줄 수 (보이는 18줄 중 아래부터; 처음, RAMP 뒤)
  WEIRD_SHOW_SECONDS: 10,    // 괴상한 조각: 다음 블록 하나가 큰 이상한 모양이 된다 (표시는 이만큼, 블록은 놓을 때까지)
  // 바위 (보드 전체, 한 사람을 고르지 않는다): 보드 꼭대기에 작은 바위 여러 개가 흩어져 ROCK_HANG 초 매달려 있다가
  // (모두가 보고 자리를 미리 다듬는다) 하나씩 ROCK_STAGGER 초 간격으로 ROCK_FALL_ROWS 줄/초로 떨어져 보드에 박힌다.
  // 매달린 동안은 아무것과도 부딪히지 않는다. 구역 경계에 걸치기도 한다. 줄을 채우는 칸이기도 하다.
  // 바위 수 = ROCK_BASE + (보드 폭 / 6칸 − 1) × ROCK_PER_ZONE (둘 다 처음 → RAMP 뒤). 세질수록 늘고, 보드가 넓을수록 많다.
  // 좁은 보드에 다 안 들어가면 들어가는 만큼만 (바위 사이 한 칸)
  ROCK_HANG: 8,
  ROCK_FALL_ROWS: 30,
  ROCK_STAGGER: 0.25,
  ROCK_BASE: [1.5, 3],
  ROCK_PER_ZONE: [0.5, 0.9],
  ROCK_CELLS: [3, 4],        // 바위 하나의 칸 수 (이 사이에서 고른다)
  ROCK_MAX_WIDTH: 3,
  ROCK_MAX_HEIGHT: 3,
};

export const BRIDGE_DEFAULTS = structuredClone(BRIDGE);

// ---------- 서버 난이도 값 (관리 화면 admin.html → 중계 → 모든 태블릿) ----------
// 방장 태블릿이 판을 시작할 때 서버 값을 출발 소식(start.tuning)에 실어 모두 같은 값으로 판을 한다. 혼자 연습은 이 기기에 받아 둔 값.
// 스키마 모양은 js/tuning.js
export const TOWER_TUNING = [
  { group: '물' },
  { key: 'WALK_SPEED', label: '물이 차오르는 속도', unit: '계단/초', note: '혼자 할 때는 보드가 넓어서 0.6배로 느려져요', min: 0.02, max: 0.3, step: 0.005 },
  { key: 'START_PLANKS', label: '시작할 때 물까지 거리', unit: '계단', note: '모든 탑과 끝없는 탑', min: 1, max: 40, step: 1 },
  { key: 'LEAD_FREE', label: '물이 빨라지기 시작하는 거리', unit: '계단', note: '팀이 물보다 이만큼 넘게 앞서면 물이 빨라져요', min: 3, max: 60, step: 1 },
  { key: 'LEAD_GAIN', label: '더 앞선 1계단마다 빨라지는 정도', unit: '계단/초', min: 0, max: 0.05, step: 0.001 },
  { key: 'MAX_SPEED', label: '물 최고 속도', unit: '계단/초', min: 0.05, max: 0.6, step: 0.01 },
  { key: 'EDGE_GRACE', label: '물이 발밑에 닿은 뒤 버티는 시간', unit: '초', min: 0, max: 10, step: 0.5 },
  { group: '계단과 블록' },
  { key: 'PLANKS_FOR_LINES', index: 1, label: '1줄 지울 때 얻는 계단', unit: '계단', min: 0, max: 5, step: 1 },
  { key: 'PLANKS_FOR_LINES', index: 2, label: '2줄 동시에 지울 때 얻는 계단', unit: '계단', min: 0, max: 10, step: 1 },
  { key: 'PLANKS_FOR_LINES', index: 3, label: '3줄 동시에 지울 때 얻는 계단', unit: '계단', min: 0, max: 15, step: 1 },
  { key: 'PLANKS_FOR_LINES', index: 4, label: '4줄 동시에 지울 때 얻는 계단', unit: '계단', min: 0, max: 20, step: 1 },
  { key: 'GAPS_BY_TEAM', index: 4, label: '빈칸이 있어도 줄이 지워지는 개수 (4명)', unit: '칸', min: 0, max: 4, step: 1 },
  { key: 'GAPS_BY_TEAM', index: 5, label: '빈칸이 있어도 줄이 지워지는 개수 (5명)', unit: '칸', min: 0, max: 4, step: 1 },
  { key: 'GAPS_BY_TEAM', index: 6, label: '빈칸이 있어도 줄이 지워지는 개수 (6명)', unit: '칸', min: 0, max: 4, step: 1 },
  { key: 'CREEP_ROWS', label: '기본 낙하 속도', unit: '줄/초', note: '페달을 밟지 않아도 이 속도로 떨어져요', min: 0, max: 3, step: 0.05 },
  { key: 'PEDAL_ROWS', label: '페달로 더해지는 낙하 속도', unit: '줄/초', note: '목표 RPM으로 밟을 때 기본 속도에 더해져요', min: 0.5, max: 12, step: 0.1 },
  { key: 'GEAR_SECONDS', label: '페달 반응 시간', unit: '초', note: '낙하 속도가 바뀐 페달을 따라가는 시간 (이만큼 지나면 63%). 짧을수록 빨리 반응하고, 페달 값의 흔들림도 더 보여요', min: 0.3, max: 4, step: 0.1 },
  { group: '위험 요소 (마법사)' },
  { key: 'HAZARD_FIRST', label: '첫 위험 요소가 나오기까지', unit: '초', min: 3, max: 180, step: 1 },
  { key: 'HAZARD_EVERY', index: 0, label: '위험 요소 간격 최소 (초반)', unit: '초', min: 4, max: 120, step: 1 },
  { key: 'HAZARD_EVERY', index: 1, label: '위험 요소 간격 최대 (초반)', unit: '초', min: 6, max: 120, step: 1 },
  { key: 'HAZARD_EVERY_LATE', index: 0, label: '위험 요소 간격 최소 (후반)', unit: '초', note: '후반 = 난이도가 가장 높아졌을 때', min: 4, max: 120, step: 1 },
  { key: 'HAZARD_EVERY_LATE', index: 1, label: '위험 요소 간격 최대 (후반)', unit: '초', min: 6, max: 120, step: 1 },
  { key: 'HAZARD_RAMP', label: '난이도가 가장 높아지기까지 걸리는 시간', unit: '초', note: '끝없는 탑 (탑은 높이에 따라 어려워져요)', min: 30, max: 1200, step: 10 },
  { key: 'HAZARD_MORE_EVERY', label: '동시에 걸리는 인원이 1명씩 느는 간격', unit: '초', note: '끝없는 탑', min: 30, max: 1200, step: 10 },
  { key: 'HAZARD_WARN', label: '위험 요소 예고 시간', unit: '초', min: 1, max: 10, step: 0.5 },
  { key: 'FOG_SECONDS', index: 0, label: '안개 지속 시간 (초반)', unit: '초', min: 3, max: 60, step: 1 },
  { key: 'FOG_SECONDS', index: 1, label: '안개 지속 시간 (후반)', unit: '초', min: 3, max: 60, step: 1 },
  { key: 'FOG_ROWS', index: 0, label: '안개가 가리는 줄 수 (초반)', unit: '줄', min: 2, max: 14, step: 1 },
  { key: 'FOG_ROWS', index: 1, label: '안개가 가리는 줄 수 (후반)', unit: '줄', min: 2, max: 14, step: 1 },
  { key: 'WEIRD_SHOW_SECONDS', label: '괴상한 조각 안내 표시 시간', unit: '초', min: 2, max: 30, step: 1 },
  { key: 'ROCK_HANG', label: '바위가 떨어지기 전 대기 시간', unit: '초', min: 2, max: 20, step: 0.5 },
  { key: 'ROCK_BASE', index: 0, label: '바위 수 (초반)', unit: '개', note: '1인 보드 기준', min: 0, max: 8, step: 0.5 },
  { key: 'ROCK_BASE', index: 1, label: '바위 수 (후반)', unit: '개', note: '1인 보드 기준', min: 0, max: 8, step: 0.5 },
  { key: 'ROCK_PER_ZONE', index: 0, label: '인원 1명당 추가되는 바위 (초반)', unit: '개', min: 0, max: 3, step: 0.1 },
  { key: 'ROCK_PER_ZONE', index: 1, label: '인원 1명당 추가되는 바위 (후반)', unit: '개', min: 0, max: 3, step: 0.1 },
];

export const cleanTowerTuning = (values) => cleanValues(TOWER_TUNING, BRIDGE_DEFAULTS, values);
// BRIDGE 를 기본값 + values 로 맞춘다 (태블릿 하나에 판 하나라 전역으로 둔다). 판을 시작할 때, 보드를 만들기 전에 부른다
export const applyTowerTuning = (values) => applyValues(BRIDGE, TOWER_TUNING, BRIDGE_DEFAULTS, values);

// 바위 칸 (보드 칸에 적는 값). 사람 번호('0'~'5')와 겹치지 않는다
export const ROCK = 'R';

// 바위 모양: 한 칸에서 시작해 옆 칸을 무작위로 붙여 간다 (울퉁불퉁하게 이어진 덩어리). 왼쪽 위가 (0, 0)
export function rockShape(size, random, maxWidth = BRIDGE.ROCK_MAX_WIDTH, maxHeight = BRIDGE.ROCK_MAX_HEIGHT) {
  const cells = [[Math.floor(maxWidth / 2), maxHeight - 1]];
  const has = (x, y) => cells.some(([cx, cy]) => cx === x && cy === y);
  while (cells.length < size) {
    const frontier = [];
    for (const [x, y] of cells) {
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx >= 0 && nx < maxWidth && ny >= 0 && ny < maxHeight && !has(nx, ny)) frontier.push([nx, ny]);
      }
    }
    if (!frontier.length) break;
    cells.push(frontier[Math.floor(random() * frontier.length)]);
  }
  const minX = Math.min(...cells.map(([x]) => x));
  const minY = Math.min(...cells.map(([, y]) => y));
  return cells.map(([x, y]) => [x - minX, y - minY]);
}

// 바위 칸들이 이 보드 자리에 들어가는가 (보드 위로 튀어나온 칸은 괜찮다)
export function rockFits(grid, cells, x, y) {
  return cells.every(([cx, cy]) => {
    const gx = x + cx;
    const gy = y + cy;
    return gx >= 0 && gx < grid[0].length && gy < grid.length && (gy < 0 || !grid[gy][gx]);
  });
}

// 떠 있는 칸 떨어뜨리기: 구역을 비우면 (한 구역의 칸만 지운다) 옆 구역에 걸쳐 있던 블록이 공중에 남는다.
// 바닥(맨 아래 줄)까지 칸으로 이어지지 않은 덩어리(상하좌우로 붙은 칸 묶음)는 모양 그대로 막힐 때까지 떨어진다.
// 아래쪽 덩어리부터. grid 를 바꾸고, 옮긴 것을 차례대로 [{ cells (옮기기 전), dy }] 로 돌려준다 (같은 차례로 다시 하면 같은 보드)
export function settleFloating(grid) {
  const height = grid.length;
  const width = grid[0].length;
  const moves = [];
  for (let pass = 0; pass < 8; pass++) {
    const seen = grid.map((row) => row.map(() => false));
    const flood = (startX, startY) => {
      const cells = [];
      const stack = [[startX, startY]];
      seen[startY][startX] = true;
      while (stack.length) {
        const [x, y] = stack.pop();
        cells.push([x, y]);
        for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || seen[ny][nx] || !grid[ny][nx]) continue;
          seen[ny][nx] = true;
          stack.push([nx, ny]);
        }
      }
      return cells;
    };
    for (let x = 0; x < width; x++) if (grid[height - 1][x] && !seen[height - 1][x]) flood(x, height - 1);
    const floating = [];
    for (let y = height - 1; y >= 0; y--) for (let x = 0; x < width; x++) if (grid[y][x] && !seen[y][x]) floating.push(flood(x, y));
    if (!floating.length) break;
    // 아래쪽 덩어리부터 (위 덩어리가 그 위에 내려앉게)
    floating.sort((a, b) => Math.max(...b.map(([, y]) => y)) - Math.max(...a.map(([, y]) => y)));
    for (const cells of floating) {
      const dy = applyFall(grid, cells, null);
      if (dy) moves.push({ cells, dy });
    }
  }
  return moves;
}

// 덩어리 하나를 떨어뜨린다: dy 를 주면 그만큼, 없으면 막힐 때까지. 떨어진 줄 수를 돌려준다
export function applyFall(grid, cells, dy) {
  const owners = cells.map(([x, y]) => grid[y][x]);
  for (const [x, y] of cells) grid[y][x] = null;
  if (dy === null) {
    dy = 0;
    while (cells.every(([x, y]) => y + dy + 1 < grid.length && !grid[y + dy + 1][x])) dy++;
  }
  cells.forEach(([x, y], i) => { grid[y + dy][x] = owners[i]; });
  return dy;
}

// 바위 무리: count 개를 [from, to) 칸 안에 겹치지 않게 흩어 놓는다 (사이 간격은 무작위). 돌려주는 것 [{ cells, x }] (매단 자리)
export function rockCluster(count, from, to, random) {
  const rocks = [];
  let used = 0;
  for (let i = 0; i < count; i++) {
    const [low, high] = BRIDGE.ROCK_CELLS;
    const cells = rockShape(low + Math.floor(random() * (high - low + 1)), random);
    const width = Math.max(...cells.map(([x]) => x)) + 1;
    if (used + width + (rocks.length ? 1 : 0) > to - from) break; // 자리가 모자라면 그만 (바위 사이는 한 칸 이상 띄운다)
    used += width + (rocks.length ? 1 : 0);
    rocks.push({ cells, width });
  }
  // 남는 칸을 바위 사이와 양 끝에 무작위로 나눈다
  const gaps = Array(rocks.length + 1).fill(0);
  for (let left = to - from - used; left > 0; left--) gaps[Math.floor(random() * gaps.length)]++;
  let x = from + gaps[0];
  return rocks.map((rock, i) => {
    const placed = { cells: rock.cells, x };
    x += rock.width + 1 + gaps[i + 1];
    return placed;
  });
}

// 바위가 지금 떨어지면 어디에 멈추는가 (y). 맨 위에서도 막혀 있으면 0
export function rockLandingY(grid, cells, x) {
  let y = 0;
  while (rockFits(grid, cells, x, y + 1)) y++;
  return y;
}

// 위험의 세기: p = 세기 (0 = 처음, 1 = 끝없이 모드 RAMP 뒤, 1보다 크면 더 세게), extra = 한 번에 더 걸리는 사람 수.
// 돌려주는 것: 다음 위험까지 간격 [낮음, 높음], 안개 초·줄, 걸리는 사람 수, 바위 칸 수
// 끝없이 모드는 시간으로 (endlessHazardPlan), 노선은 간 거리로 (심판이 정한다)
export const endlessHazardPlan = (t, players) => hazardPlan(Math.min(1, t / BRIDGE.HAZARD_RAMP), Math.floor(t / BRIDGE.HAZARD_MORE_EVERY), players);
export function hazardPlan(p, extra, players, width = boardWidth(players)) {
  p = Math.max(0, Math.min(1.5, p));
  const mix = ([early, late]) => early + (late - early) * p;
  return {
    fogSeconds: Math.round(mix(BRIDGE.FOG_SECONDS)),
    every: [Math.max(4, mix([BRIDGE.HAZARD_EVERY[0], BRIDGE.HAZARD_EVERY_LATE[0]])), Math.max(6, mix([BRIDGE.HAZARD_EVERY[1], BRIDGE.HAZARD_EVERY_LATE[1]]))],
    fogRows: Math.min(14, Math.round(mix(BRIDGE.FOG_ROWS))),
    targets: Math.max(1, Math.min(players - 1, 1 + extra)),
    rockCount: Math.round(mix(BRIDGE.ROCK_BASE) + (width / BRIDGE.COLS_PER_PLAYER - 1) * mix(BRIDGE.ROCK_PER_ZONE)),
  };
}

// 안개가 덮는 줄: 보드 맨 아래 rows 줄 (이 줄부터 아래)
export const fogTop = (rows) => BRIDGE.VISIBLE_ROWS + BRIDGE.HIDDEN_ROWS - rows;
// 안개가 덮는 칸 (열): 보통은 걸린 사람의 구역. 혼자 할 때는 구역이 보드 전체라 심판이 반쪽(왼쪽 또는 오른쪽)만 정한다 (hazard.cols)
export const fogArea = (hazard, zone) => (hazard.cols ? { start: hazard.cols[0], end: hazard.cols[1], center: (hazard.cols[0] + hazard.cols[1]) / 2 } : zone);
// 괴상한 조각의 벽 차기: 제자리, 옆으로 한두 칸, 한 칸 위 (y 는 위키 표기: +y = 위)
const KICKS_WEIRD = [[0, 0], [-1, 0], [1, 0], [0, 1], [-2, 0], [2, 0], [0, 2]];

export const gapsAllowed = (players) => BRIDGE.GAPS_BY_TEAM[Math.max(0, Math.min(6, players))] ?? 0;
export const rowClears = (row, gaps) => row.filter((cell) => !cell).length <= gaps && row.some(Boolean);

export const boardWidth = (players) => Math.max(BRIDGE.MIN_COLS, BRIDGE.COLS_PER_PLAYER * players);
export const walkSpeed = (players) => BRIDGE.WALK_SPEED * Math.min(1, (BRIDGE.COLS_PER_PLAYER * players) / boardWidth(players));
// 오르는 빠르기: lead = 앞에 남은 계단, done = 꼭대기까지 계단을 다 쌓았다
export function trainSpeed(players, lead, done = false) {
  const base = walkSpeed(players);
  const max = BRIDGE.MAX_SPEED * (base / BRIDGE.WALK_SPEED);
  if (done) return max;
  return Math.min(max, base + Math.max(0, lead - BRIDGE.LEAD_FREE) * BRIDGE.LEAD_GAIN);
}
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
  }
}
