// 관리 화면(admin.html)의 '플레이 기록': 중계에 모인 판 기록(js/session-log.js)을 표로 만든다. 화면과 무관한 계산만 (node 로 시험할 수 있다).
// 탑의 자세한 기록(detail)은 심판을 돌린 기기(혼자·방장)가 올린 것만 있다: 팀 표는 그것으로, 사람마다 기록은 detail.players 로.
// detail.frames 한 줄 = [초, 팀 줄, 높이, 물, 보드에 찬 칸, 구멍, 자리마다 놓은 블록 수…] (누적, js/bridge/referee.js)
import { BRIDGE_DEFAULTS, boardWidth } from './bridge/rules.js';
import { LEVELS } from './bridge/levels.js';
import { HAZARD_NAMES, hazardSummary, hazardSignature, soloPace } from './bridge/balance.js';

export const TOWER = 'cb';
export const RAID = 'v6e';
export const RACE = 'v3r';
const RECOVER_SECONDS = 6;
const F = { t: 0, lines: 1, planks: 2, water: 3, filled: 4, holes: 5, pieces: 6 };

export const towerName = (id) => (id ? LEVELS.find((level) => level.id === id)?.name || `탑 ${id}` : '끝없는 탑');
export const teamGroup = (size) => (size <= 1 ? '혼자' : size <= 3 ? '2–3명' : '4–6명');
const TEAM_GROUPS = ['혼자', '2–3명', '4–6명'];

// 위험 하나가 영향을 주는 시간 (알림부터, 끝나고 조금 더)
export function hazardWindow(kind) {
  const b = BRIDGE_DEFAULTS;
  const last = kind === 'fog' ? b.HAZARD_WARN + (b.FOG_SECONDS[0] + b.FOG_SECONDS[1]) / 2
    : kind === 'weird' ? b.HAZARD_WARN + b.WEIRD_SHOW_SECONDS
      : b.ROCK_HANG + 2;
  return last + RECOVER_SECONDS;
}

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const perMinute = (count, seconds) => (seconds > 0 ? (count / seconds) * 60 : null);

// 거르기: { days, sensorOnly, minSeconds, towerTuning (이 값으로 한 탑 판만, 없으면 모두) }
export function prepare(records, { days = 0, sensorOnly = false, minSeconds = 30, towerTuning = null } = {}) {
  const ratings = new Map();
  for (const record of records) {
    if (record.kind !== 'rating') continue;
    const old = ratings.get(record.ref);
    if (!old || (record.at || 0) >= old.at) ratings.set(record.ref, { at: record.at || 0, rating: record.rating });
  }
  const since = days ? Date.now() - days * 86400000 : 0;
  const tuningKey = towerTuning && JSON.stringify(sortKeys(towerTuning));
  const games = records.filter((record) => record.kind === 'game'
    && (record.startedAt || 0) >= since
    && (record.durationSec || 0) >= minSeconds
    && (!sensorOnly || String(record.pedalSource || '').startsWith('sensor'))
    && (!tuningKey || record.variantId !== TOWER || JSON.stringify(sortKeys(record.tuning || {})) === tuningKey))
    .map((record) => ({ ...record, rating: ratings.get(record.id)?.rating ?? null }));
  const balance = records.filter((record) => record.kind === 'balance' && (record.at || 0) >= since);
  return { games, balance };
}

function sortKeys(values) {
  return Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)));
}

export function overview(records, games) {
  const all = records.filter((record) => record.kind === 'game');
  const times = all.map((record) => record.startedAt).filter(Boolean);
  const count = (id) => games.filter((game) => game.variantId === id).length;
  return {
    total: all.length,
    shown: games.length,
    devices: new Set(all.map((record) => record.device)).size,
    from: times.length ? Math.min(...times) : null,
    to: times.length ? Math.max(...times) : null,
    tower: count(TOWER), raid: count(RAID), race: count(RACE),
    sensorShare: games.length ? games.filter((game) => String(game.pedalSource || '').startsWith('sensor')).length / games.length : 0,
    pedal: mean(games.map((game) => game.averageRpm / game.targetRpm).filter(Number.isFinite)),
    rating: mean(games.map((game) => game.rating).filter((rating) => rating != null)),
  };
}

// ---------- 마법사의 탑 ----------
const towerGames = (games) => games.filter((game) => game.variantId === TOWER && game.ranReferee && game.detail);

function fillShare(game) {
  const cells = (game.boardWidth || boardWidth(game.teamSize || 1)) * BRIDGE_DEFAULTS.VISIBLE_ROWS;
  return mean(game.detail.frames.map((frame) => frame[F.filled] / cells));
}

// 탑 × 인원: 성공, 시간, 높이, 줄·계단 빠르기, 보드 채움, 물과의 거리, 재미
export function towerTable(games) {
  const groups = new Map();
  for (const game of towerGames(games)) {
    const key = `${game.level || 0}|${teamGroup(game.teamSize)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(game);
  }
  const order = (key) => { const [level, group] = key.split('|'); return (Number(level) || 99) * 10 + TEAM_GROUPS.indexOf(group); };
  return [...groups.entries()].sort(([a], [b]) => order(a) - order(b)).map(([key, list]) => {
    const [level, group] = key.split('|');
    const seconds = list.reduce((sum, game) => sum + game.durationSec, 0);
    return {
      tower: towerName(Number(level)), level: Number(level), group,
      games: list.length,
      arrived: Number(level) ? list.filter((game) => game.arrived).length / list.length : null,
      stars: Number(level) ? mean(list.map((game) => game.stars || 0)) : null,
      seconds: mean(list.map((game) => game.durationSec)),
      height: mean(list.map((game) => game.score)),
      linesPerMin: perMinute(list.reduce((sum, game) => sum + game.lines, 0), seconds),
      stepsPerMin: perMinute(list.reduce((sum, game) => sum + game.score, 0), seconds),
      fill: mean(list.map(fillShare).filter((value) => value != null)),
      minLead: mean(list.map((game) => game.detail.minLead)),
      rings: mean(list.map((game) => game.detail.rings)),
      wipesPer10: perMinute(list.reduce((sum, game) => sum + game.detail.players.reduce((s, p) => s + p.wipes, 0), 0), seconds) * 10,
      humans: mean(list.map((game) => game.teamSize - (game.bots || 0))),
      rating: mean(list.map((game) => game.rating).filter((rating) => rating != null)),
    };
  });
}

// 자리마다 (사람 혼자 / 사람 팀 / 봇): 블록·칸·줄 빠르기, 구역 비움, 겹쳐 버린 칸, 받은 위험
export function seatTable(games) {
  const rows = new Map();
  for (const game of towerGames(games)) {
    game.detail.players.forEach((player, index) => {
      const key = game.detail.bots?.[index] ? '봇' : game.teamSize > 1 ? '사람 (팀)' : '사람 (혼자)';
      const row = rows.get(key) || { who: key, seats: 0, seconds: 0, pieces: 0, cells: 0, lines: 0, wipes: 0, dropped: 0, hazards: 0, teamLines: 0 };
      row.seats++;
      row.seconds += game.durationSec;
      for (const field of ['pieces', 'cells', 'lines', 'wipes', 'dropped', 'hazards']) row[field] += player[field] || 0;
      row.teamLines += game.lines / Math.max(1, game.teamSize);
      rows.set(key, row);
    });
  }
  return ['사람 (혼자)', '사람 (팀)', '봇'].filter((key) => rows.has(key)).map((key) => {
    const row = rows.get(key);
    return {
      who: key, seats: row.seats,
      piecesPerMin: perMinute(row.pieces, row.seconds),
      cellsPerMin: perMinute(row.cells, row.seconds),
      linesPerMin: perMinute(row.lines, row.seconds),       // 이 사람이 마지막 블록으로 지운 줄
      lineShare: row.teamLines ? row.lines / row.teamLines : null, // 팀 평균 몫과 견줌 (1 = 평균)
      wipesPer10: perMinute(row.wipes, row.seconds) * 10,
      droppedShare: row.cells + row.dropped ? row.dropped / (row.cells + row.dropped) : 0,
      hazardsPer10: perMinute(row.hazards, row.seconds) * 10,
    };
  });
}

// 위험 요소의 영향: 5초 구간마다 위험이 걸려 있었나를 보고, 걸린 사람의 블록 빠르기·팀 줄 빠르기·구멍 늘어남을 평소와 견준다.
// 사람 자리만 센다 (봇은 따로 시험한다). 바위는 모두에게 걸린 것으로 친다. 여러 판을 합친 값이라 대충 (판마다 빠르기가 다르다)
export function hazardImpact(games) {
  const blank = () => ({ seconds: 0, pieces: 0, seatSeconds: 0, lines: 0, holes: 0, filled: 0 });
  const clean = blank();
  const kinds = Object.fromEntries(Object.keys(HAZARD_NAMES).map((kind) => [kind, { ...blank(), events: 0 }]));
  for (const game of towerGames(games)) {
    const { frames, hazards, bots = [] } = game.detail;
    const windows = hazards.map(([t, kind, targets]) => ({ t, end: t + hazardWindow(kind), kind, targets }));
    for (const window of windows) if (kinds[window.kind]) kinds[window.kind].events++;
    const humans = game.detail.players.map((_, index) => index).filter((index) => !bots[index]);
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1];
      const b = frames[i];
      const dt = b[F.t] - a[F.t];
      if (dt <= 0) continue;
      const mid = a[F.t] + dt / 2;
      const active = windows.filter((window) => mid >= window.t && mid < window.end);
      const team = active.length ? [...new Set(active.map((window) => window.kind))].map((kind) => kinds[kind]).filter(Boolean) : [clean];
      for (const bucket of team) {
        bucket.seconds += dt;
        bucket.lines += b[F.lines] - a[F.lines];
        bucket.holes += b[F.holes] - a[F.holes];
        bucket.filled += b[F.filled] - a[F.filled];
      }
      for (const seat of humans) {
        const placed = (b[F.pieces + seat] || 0) - (a[F.pieces + seat] || 0);
        const on = active.filter((window) => window.kind === 'rock' || window.targets.includes(seat));
        const buckets = on.length ? [...new Set(on.map((window) => window.kind))].map((kind) => kinds[kind]).filter(Boolean) : [clean];
        for (const bucket of buckets) {
          bucket.pieces += placed;
          bucket.seatSeconds += dt;
        }
      }
    }
  }
  const rates = (bucket) => ({
    piecesPerMin: perMinute(bucket.pieces, bucket.seatSeconds),
    linesPerMin: perMinute(bucket.lines, bucket.seconds),
    holesPerMin: perMinute(bucket.holes, bucket.seconds),
    seconds: bucket.seconds,
  });
  return {
    clean: rates(clean),
    kinds: Object.entries(kinds).filter(([, bucket]) => bucket.events).map(([kind, bucket]) => ({ kind, name: HAZARD_NAMES[kind], events: bucket.events, ...rates(bucket) })),
  };
}

// 끝없는 탑: 분마다 (줄 빠르기, 보드 채움, 구멍, 물과의 거리, 남은 판 수)
export function endlessMinutes(games) {
  const list = towerGames(games).filter((game) => !game.level);
  const rows = [];
  for (let minute = 0; minute < 20; minute++) {
    const from = minute * 60;
    const to = from + 60;
    const alive = list.filter((game) => game.durationSec > from);
    if (!alive.length) break;
    let lines = 0;
    let seconds = 0;
    const fills = [];
    const holes = [];
    const leads = [];
    for (const game of alive) {
      const cells = (game.boardWidth || boardWidth(game.teamSize)) * BRIDGE_DEFAULTS.VISIBLE_ROWS;
      const inside = game.detail.frames.filter((frame) => frame[F.t] >= from && frame[F.t] <= to);
      if (inside.length < 2) continue;
      lines += inside.at(-1)[F.lines] - inside[0][F.lines];
      seconds += inside.at(-1)[F.t] - inside[0][F.t];
      fills.push(mean(inside.map((frame) => frame[F.filled] / cells)));
      holes.push(mean(inside.map((frame) => frame[F.holes])));
      leads.push(mean(inside.map((frame) => frame[F.planks] - frame[F.water])));
    }
    rows.push({ minute, games: alive.length, linesPerMin: perMinute(lines, seconds), fill: mean(fills), holes: mean(holes), lead: mean(leads) });
  }
  return rows;
}

// ---------- 레이드, 레이스 ----------
export function raidTable(games) {
  const groups = new Map();
  for (const game of games.filter((game) => game.variantId === RAID)) {
    const key = game.difficulty ?? 0;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(game);
  }
  return [...groups.entries()].sort(([a], [b]) => a - b).map(([difficulty, list]) => ({
    difficulty, games: list.length,
    won: list.filter((game) => game.raidResult === 'won').length / list.length,
    hpLeft: mean(list.map((game) => game.bossHpLeft).filter((value) => value != null)),
    teamSize: mean(list.map((game) => game.teamSize || 1)),
    damagePerMin: mean(list.map((game) => perMinute(game.score, game.durationSec))),
    linesPerMin: mean(list.map((game) => perMinute(game.lines, game.durationSec))),
    downs: mean(list.map((game) => game.downs || 0)),
    rating: mean(list.map((game) => game.rating).filter((rating) => rating != null)),
  }));
}

export function raceTable(games) {
  const groups = new Map();
  for (const game of games.filter((game) => game.variantId === RACE)) {
    if (!groups.has(game.grade)) groups.set(game.grade, []);
    groups.get(game.grade).push(game);
  }
  return [...groups.entries()].sort(([a], [b]) => a - b).map(([grade, list]) => ({
    grade, games: list.length,
    distance: mean(list.map((game) => game.score)),
    vsExpected: mean(list.map((game) => (game.expectedDistance ? game.score / game.expectedDistance : null)).filter((value) => value != null)),
    place: mean(list.map((game) => game.place).filter(Boolean)),
    linesPerMin: mean(list.map((game) => perMinute(game.lines, game.durationSec))),
    crashes: mean(list.map((game) => game.crashes || 0)),
    rating: mean(list.map((game) => game.rating).filter((rating) => rating != null)),
  }));
}

// ---------- 밸런스 측정 (관리자가 한 판) ----------
// 위험 요소 측정은 서버 위험 값이 같은 것끼리 모은다 (towerTuning = 지금 저장된 탑 값)
export function balanceRuns(balance, towerTuning = {}) {
  const sig = hazardSignature(towerTuning);
  const events = balance.filter((run) => run.sig === sig && run.hazardEvents).flatMap((run) => run.hazardEvents);
  const paces = balance.filter((run) => run.kind === 'pace').map((run) => ({ ...run, pace: soloPace(run) })).filter((run) => run.pace > 0);
  return {
    runs: balance.length,
    hazardRuns: balance.filter((run) => run.sig === sig && run.hazardEvents).length,
    hazards: hazardSummary(events),
    pace: mean(paces.map((run) => run.pace)),
    paceRuns: paces.length,
  };
}
