// 밸런스 측정 (마법사의 탑): 관리자가 혼자 짧게 한 판 하고, 그 기록과 손잡이 두 개(내 실력이 보통 학생의 몇 배인가, 얼마나 빠듯하게)로
// 관리 화면(admin.html)의 탑 값을 추천한다. 화면은 js/main.js (#screen-balance), 판은 bridge-game.js (settings.balance).
// 판: 혼자 (10칸 보드), 봇·지연·위험 요소 없음, 물은 차오르지 않는다 (끝까지 잰다). 계단을 쌓는 빠르기만 깨끗하게 잰다:
// 2분에 위험 요소 너덧 번은 운에 따라 너무 크게 흔들린다. 위험 요소와 팀으로 할 때의 차이는 TEAM_FROM_SOLO 에 들어 있다.
// 계단·블록 값(낙하, 줄마다 계단, 빈칸)은 서버 값 그대로 재고 추천도 그대로 둔다: 재는 빠르기가 그 값 위에서 나오기 때문이다.
import { BRIDGE, BRIDGE_DEFAULTS, TOWER_TUNING, walkSpeed, cleanTowerTuning } from './rules.js';
import { tuningId, fieldDefault } from '../tuning.js';

export const BALANCE_SECONDS = 120;
// 이보다 짧게 끝내면 결과가 거칠다고 알린다
export const BALANCE_MIN_SECONDS = 60;

// 위험 요소 측정: 처음 LEAD 초는 위험 없이, 그 뒤 CYCLE 초마다 한 번씩 안개 → 괴상한 조각 → 바위를 세 바퀴.
// 위험마다 '영향 구간'(알림 + 지속 + 회복 RECOVER 초) 동안 한 일을 위험 없는 구간의 빠르기와 견준다: 몇 초어치 손해인가.
// 한 일은 줄 단위 (지운 줄 + 구멍 없는 줄의 내 칸 ÷ 보드 폭): 계단은 4줄에 8개처럼 덩어리로 들어와 몇 초 구간에서는 너무 흔들린다.
// (놓은 칸 수만 세면 더 매끈하지만 낙하가 페달에 묶여 있어 위험이 거의 드러나지 않는다: 위험은 빠르기보다 보드를 망친다.)
// 위험 한 번의 손해는 봇으로 재면 ±14~20초, 구멍은 ±2.5~3.4칸쯤 흔들린다 (종류마다 48번의 평균: 안개(반쪽) −3±2.5초 · 구멍 0.9,
// 괴상한 조각 2±3초 · 0.1, 바위 9±2초 · 1.6). 한 판(종류마다 3번)으로는 가리지 못한다: 이 기기에 모든 판의 위험을 모아 평균과 오차를 보인다 (hazardSummary).
// 세기는 처음 세기 (hazardPlan(0)), 값은 서버 값. 혼자라 안개는 보드 반쪽만 덮는다 (js/bridge/referee.js)
export const HAZARD_TEST = { lead: 20, cycle: 28, order: ['fog', 'weird', 'rock', 'fog', 'weird', 'rock', 'fog', 'weird', 'rock'], recover: 6 };
export const HAZARD_TEST_SECONDS = HAZARD_TEST.lead + HAZARD_TEST.cycle * HAZARD_TEST.order.length;
export const hazardTestSchedule = () => HAZARD_TEST.order.map((kind, i) => ({ at: HAZARD_TEST.lead + HAZARD_TEST.cycle * i, kind }));
export const HAZARD_NAMES = { fog: '안개', weird: '괴상한 조각', rock: '바위' };

// 판(settings.balance)의 설정: kind = 'pace' (기본 측정) 또는 'hazards' (위험 요소 측정)
export const balanceSettings = (kind) => (kind === 'hazards'
  ? { kind, seconds: HAZARD_TEST_SECONDS, schedule: hazardTestSchedule() }
  : { kind: 'pace', seconds: BALANCE_SECONDS });

// 위험 하나의 영향 구간 (초, 알림부터). 다음 위험 전에 위험 없는 구간이 5초는 남게 자른다
function hazardWindow(kind) {
  const last = kind === 'fog' ? BRIDGE.HAZARD_WARN + BRIDGE.FOG_SECONDS[0]
    : kind === 'weird' ? BRIDGE.HAZARD_WARN + BRIDGE.WEIRD_SHOW_SECONDS
      : BRIDGE.ROCK_HANG + 1;
  return Math.min(HAZARD_TEST.cycle - 5, last + HAZARD_TEST.recover);
}

// 보드 모양: 가장 높은 줄, 구멍 (위가 막힌 빈칸), 아직 지울 수 있는 줄(구멍 없는 줄)에 내가 쌓아 둔 칸 (바위 빼고)
export function boardShape(grid, width) {
  let holes = 0;
  let top = grid.length;
  const blocked = new Set();
  for (let x = 0; x < width; x++) {
    let covered = false;
    for (let y = 0; y < grid.length; y++) {
      if (grid[y][x]) {
        covered = true;
        top = Math.min(top, y);
      } else if (covered) {
        holes++;
        blocked.add(y);
      }
    }
  }
  let cells = 0;
  grid.forEach((row, y) => { if (!blocked.has(y)) cells += row.filter((cell) => cell && cell !== 'R').length; });
  return { holes, cells, height: grid.length - top };
}

// 손잡이 1: 내 실력 = 보통 학생의 몇 배 (내 빠르기 ÷ 이 값 = 보통 학생의 빠르기)
export const SKILL_STOPS = [
  { factor: 0.6, label: '보통보다 많이 못해요' },
  { factor: 0.8, label: '보통보다 조금 못해요' },
  { factor: 1, label: '보통이에요' },
  { factor: 1.25, label: '보통보다 조금 잘해요' },
  { factor: 1.6, label: '보통보다 잘해요' },
  { factor: 2, label: '보통의 두 배쯤 잘해요' },
  { factor: 3, label: '보통의 세 배쯤 잘해요' },
];
export const SKILL_DEFAULT = 2;

// 밸런스 측정으로 잰 혼자 빠르기 → 팀(2~6명, 위험 요소 기본값)이 쌓는 빠르기. 봇으로 잰 값 (node tools/balance-sim.mjs calibrate):
// 위험 없이 팀은 혼자의 약 1.5배 (한 사람이 줄의 6칸만 채우면 되니 이론으로는 10/6 = 1.67배, 겹침·구멍으로 덜하다),
// 위험 요소가 팀 빠르기를 깎아 약 1.18배. 팀 2~3명은 0.7~0.8배, 4~6명은 1.3~1.6배로 고르지 않다 (물은 2~6명이 같다). 규칙을 바꾸면 다시 잰다
export const TEAM_FROM_SOLO = 1.17;

// 손잡이 2: 얼마나 빠듯하게.
// pace = 물 속도 ÷ 보통 학생이 계단을 쌓는 빠르기, cushion = 첫 계단까지 걸린 시간의 몇 배를 물이 닿기 전에 주는가,
// grace = 물이 발밑에 닿은 뒤 버티는 초, lead = 물이 빨라지기 시작하는 거리 (물 속도로 몇 초 거리),
// hazardTime = 위험 요소 시간 값(간격, 예고, 바위 대기, 세지는 데 걸리는 시간)에 곱하기, hazardSize = 위험 세기(안개 시간·줄, 바위 수)에 곱하기.
// 위험 요소는 기본값에 곱한다 (보통 = 기본값): 재는 판에 위험이 없어 측정과 상관없이 손잡이로만 정한다
export const TIGHT_STOPS = [
  { label: '아주 여유 있게', pace: 0.55, cushion: 2.2, grace: 5, lead: 220, hazardTime: 1.4, hazardSize: 0.7 },
  { label: '여유 있게', pace: 0.7, cushion: 1.8, grace: 4, lead: 185, hazardTime: 1.2, hazardSize: 0.85 },
  { label: '보통', pace: 0.82, cushion: 1.5, grace: 3, lead: 150, hazardTime: 1, hazardSize: 1 },
  { label: '빠듯하게', pace: 0.92, cushion: 1.25, grace: 2.5, lead: 125, hazardTime: 0.9, hazardSize: 1.1 },
  { label: '아주 빠듯하게', pace: 1.02, cushion: 1.05, grace: 2, lead: 100, hazardTime: 0.8, hazardSize: 1.2 },
];
export const TIGHT_DEFAULT = 2;

const HAZARD_TIME_KEYS = ['HAZARD_FIRST', 'HAZARD_EVERY', 'HAZARD_EVERY_LATE', 'HAZARD_RAMP', 'HAZARD_MORE_EVERY', 'HAZARD_WARN', 'ROCK_HANG'];
const HAZARD_SIZE_KEYS = ['FOG_SECONDS', 'FOG_ROWS', 'ROCK_BASE', 'ROCK_PER_ZONE'];

// 끝난 판(BridgeGame, settings.balance)에서 잰 것
export function measureBalance(game) {
  const trace = game.balanceTrace;
  const seconds = Math.max(1, game.elapsed);
  const clearSizes = [0, 0, 0, 0];
  for (const clear of trace.clears) clearSizes[Math.min(4, clear.rows) - 1]++;
  const width = game.width;
  const shape = boardShape(game.referee.grid, width);
  const stats = game.referee.stats;
  const measure = {
    kind: game.settings.balance.kind || 'pace',
    seconds: Math.round(seconds * 10) / 10,
    pieces: game.me.stats.pieces,
    lines: stats.lines,
    clearSizes,
    planks: game.referee.planks,
    firstPlankAt: trace.clears.length ? Math.round(trace.clears[0].t * 10) / 10 : null,
    wipes: game.me.stats.wipes,
    pedalRatio: game.stats.rpmTimeSum / seconds / game.targetRpm,
    stackCells: shape.cells,
    stackHeight: shape.height,
    holes: shape.holes,
    width,
    planksForLines: [...BRIDGE.PLANKS_FOR_LINES],
    hazards: stats.hazards || 0,
  };
  if (measure.kind === 'hazards') {
    measure.hazardReport = measureHazards(trace, measure);
    // 추천에 쓰는 빠르기 = 위험 없는 구간의 빠르기를 계단으로 (위험 요소는 TEAM_FROM_SOLO 에 이미 들어 있다)
    const perLine = measure.lines ? measure.planks / measure.lines : measure.planksForLines[1];
    if (measure.hazardReport.cleanPace > 0) measure.pace = measure.hazardReport.cleanPace * perLine;
  }
  return measure;
}

// 위험 요소 측정: 0.5초마다 찍은 보드(trace.snaps)에서 '한 일' = 지운 줄 + 구멍 없는 줄의 내 칸 ÷ 보드 폭.
// 위험 영향 구간의 한 일을 위험 없는 구간의 빠르기와 견준다.
// 반환: { cleanPace (줄/초), cleanSeconds, events: [...], kinds: { fog: { count, lostSeconds, holes, wipes }, ... } }
export function measureHazards(trace, measure) {
  const work = (snap) => snap.lines + snap.cells / measure.width;
  const events = trace.hazards.map((hazard) => ({ ...hazard, end: hazard.t + hazardWindow(hazard.kind), work: 0, holes: 0, wipes: 0 }));
  const during = (t) => events.find((event) => t >= event.t && t < event.end);
  let cleanWork = 0;
  let cleanSeconds = 0;
  const snaps = trace.snaps;
  for (let i = 1; i < snaps.length; i++) {
    const event = during(snaps[i - 1].t);
    const done = work(snaps[i]) - work(snaps[i - 1]);
    if (event) {
      event.work += done;
      event.holes += snaps[i].holes - snaps[i - 1].holes;
    } else if (!trace.wipes.some((t) => t > snaps[i - 1].t && t <= snaps[i].t)) {
      // 위험 없는 구간의 빠르기 (구역이 비워진 순간은 빼고: 한 번에 수십 칸이 사라져 기준이 크게 흔들린다)
      cleanWork += done;
      cleanSeconds += snaps[i].t - snaps[i - 1].t;
    }
  }
  for (const wipe of trace.wipes) {
    const event = during(wipe);
    if (event) event.wipes++;
  }
  const cleanPace = cleanSeconds > 0 ? Math.max(0, cleanWork / cleanSeconds) : 0;
  const finished = events.filter((event) => event.end <= measure.seconds + 0.01);
  for (const event of finished) {
    event.window = event.end - event.t;
    // 손해 = 위험이 없었으면 했을 일 − 한 일 (줄), 그것을 내 빠르기로 몇 초어치인가
    event.lost = cleanPace * event.window - event.work;
    event.lostSeconds = cleanPace > 0 ? event.lost / cleanPace : 0;
  }
  const kinds = {};
  for (const kind of Object.keys(HAZARD_NAMES)) {
    const mine = finished.filter((event) => event.kind === kind);
    if (!mine.length) continue;
    const mean = (key) => mine.reduce((sum, event) => sum + event[key], 0) / mine.length;
    kinds[kind] = { count: mine.length, window: mean('window'), lost: mean('lost'), lostSeconds: mean('lostSeconds'), holes: mean('holes'), wipes: mean('wipes') };
  }
  return { cleanPace, cleanSeconds, events: finished, kinds };
}

// 계단 쌓는 빠르기 (계단/초, 혼자 보드). 끝날 때 구멍 없는 줄에 쌓아 둔 칸도 셈한다: 4줄을 만드는 중에 끝나도 그 일이 빠지지 않게
// (지운 줄 하나에 평균 몇 계단이었는지로 바꾼다. 아직 한 줄도 못 지웠으면 1줄 계단 값). 구멍이 막은 줄은 셈하지 않는다
export function soloPace(measure) {
  if (measure.pace !== undefined) return measure.pace;
  const perLine = measure.lines ? measure.planks / measure.lines : measure.planksForLines[1];
  const pending = (measure.stackCells / measure.width) * perLine;
  return (measure.planks + pending) / measure.seconds;
}

const decimals = (step) => (String(step).split('.')[1] || '').length;
const fit = (field, value) => {
  const stepped = Math.round(value / field.step) * field.step;
  return Number(Math.max(field.min, Math.min(field.max, stepped)).toFixed(decimals(field.step)));
};

// 추천 값: { values: { 'KEY' | 'KEY.i': 값 } (스키마의 모든 값), why: { id: 'measured' | 'knob' | 'kept' }, numbers: 화면에 보일 계산 }
// current = 지금 서버 값 (기본값과 다른 것만, js/tuning.js 모양)
export function recommendTower(measure, skillIndex, tightIndex, current = {}) {
  const skill = SKILL_STOPS[skillIndex] ?? SKILL_STOPS[SKILL_DEFAULT];
  const tight = TIGHT_STOPS[tightIndex] ?? TIGHT_STOPS[TIGHT_DEFAULT];
  const field = (key, index) => TOWER_TUNING.find((item) => item.key === key && item.index === index);
  const currentValue = (item) => current[tuningId(item)] ?? fieldDefault(BRIDGE_DEFAULTS, item);

  // 물 속도(WALK_SPEED)는 팀 기준이다. 혼자 연습의 물은 그 soloShare 배 (보드가 넓어서, walkSpeed)
  const soloShare = walkSpeed(1) / BRIDGE.WALK_SPEED;
  const mine = soloPace(measure);
  const averageSolo = mine / skill.factor;
  const averageTeam = averageSolo * TEAM_FROM_SOLO;
  const values = {};
  const why = {};
  const set = (item, value, reason) => {
    values[tuningId(item)] = fit(item, value);
    why[tuningId(item)] = reason;
  };
  set(field('WALK_SPEED'), averageTeam * tight.pace, 'measured');
  const walk = values.WALK_SPEED;
  const firstAt = (measure.firstPlankAt ?? measure.seconds) * skill.factor; // 보통 학생이 첫 계단을 쌓을 때쯤
  set(field('START_PLANKS'), Math.max(1, firstAt * tight.cushion * walk), 'measured');
  set(field('EDGE_GRACE'), tight.grace, 'knob');
  set(field('LEAD_FREE'), walk * tight.lead, 'measured');
  // 앞설 때 빨라지는 정도와 최고 속도는 기본값과 같은 비율로 물 속도를 따라간다
  set(field('LEAD_GAIN'), walk * (BRIDGE_DEFAULTS.LEAD_GAIN / BRIDGE_DEFAULTS.WALK_SPEED), 'measured');
  set(field('MAX_SPEED'), Math.max(walk, walk * (BRIDGE_DEFAULTS.MAX_SPEED / BRIDGE_DEFAULTS.WALK_SPEED)), 'measured');
  for (const item of TOWER_TUNING) {
    if (!item.key || values[tuningId(item)] !== undefined) continue;
    const base = fieldDefault(BRIDGE_DEFAULTS, item);
    if (HAZARD_TIME_KEYS.includes(item.key)) set(item, base * tight.hazardTime, 'knob');
    else if (HAZARD_SIZE_KEYS.includes(item.key)) set(item, base * tight.hazardSize, 'knob');
    else set(item, currentValue(item), 'kept'); // 계단과 블록: 재는 판도 이 값이었다
  }
  // 간격 최소 ≤ 최대
  for (const key of ['HAZARD_EVERY', 'HAZARD_EVERY_LATE']) {
    if (values[`${key}.0`] > values[`${key}.1`]) values[`${key}.1`] = values[`${key}.0`];
  }
  return {
    values,
    why,
    numbers: {
      mine, averageSolo, averageTeam, soloShare, pace: tight.pace,
      soloWater: walk * soloShare, firstAt, waterSeconds: values.START_PLANKS / walk,
    },
  };
}

// 여러 판의 위험(events: { kind, lostSeconds, holes, wipes })을 종류마다 모은다: 평균과 표준 오차 (평균이 얼마나 흔들리는가).
// sure = 손해의 평균이 오차의 두 배보다 크다 (0 과 구별된다)
export function hazardSummary(events) {
  const kinds = {};
  for (const kind of Object.keys(HAZARD_NAMES)) {
    const mine = events.filter((event) => event.kind === kind);
    if (!mine.length) continue;
    const stat = (key) => {
      const values = mine.map((event) => event[key]);
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      const spread = values.length > 1 ? Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1)) : Infinity;
      return { mean, error: spread / Math.sqrt(values.length) };
    };
    const lost = stat('lostSeconds');
    kinds[kind] = { count: mine.length, lost, holes: stat('holes'), wipes: stat('wipes').mean, sure: Math.abs(lost.mean) > 2 * lost.error };
  }
  return kinds;
}

// 위험 요소 값만 (서버 값 중 '위험 요소' 묶음): 같은 값으로 잰 판끼리만 모은다
export function hazardSignature(values = {}) {
  const keys = new Set();
  let inHazards = false;
  for (const field of TOWER_TUNING) {
    if (field.group) inHazards = field.group.startsWith('위험');
    else if (inHazards) keys.add(field.key);
  }
  const mine = Object.entries(cleanTowerTuning(values)).filter(([id]) => keys.has(id.split('.')[0])).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(mine);
}
