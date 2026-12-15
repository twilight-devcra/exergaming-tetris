// 설정과 판 기록을 이 태블릿의 localStorage 에 저장한다. 이름은 저장하지 않는다 (학년·반·번호만).
const SETTINGS_KEY = 'pedalblocks.settings';
const GAMES_KEY = 'pedalblocks.games';

// 학년(1~9, 7~9 = 중1~3)을 학년 묶음으로
export const GRADE_BANDS = [
  { id: 'g12', label: '초 1–2학년', grades: [1, 2] },
  { id: 'g34', label: '초 3–4학년', grades: [3, 4] },
  { id: 'g56', label: '초 5–6학년', grades: [5, 6] },
  { id: 'ms', label: '중학생', grades: [7, 8, 9] },
];
export const bandOf = (grade) => GRADE_BANDS.find((band) => band.grades.includes(grade)) || GRADE_BANDS[0];
export const gradeLabel = (grade) => (grade <= 6 ? `초${grade}` : `중${grade - 6}`);

export const DEFAULT_SETTINGS = {
  variantId: 'v3r',
  theme: 'broadcast',         // 화면 테마: broadcast (기본) | pro (클린 프로) | chunky (블록 장난감). js/theme.js
  bands: {
    g12: { targetRpm: 50 },
    g34: { targetRpm: 55 },
    g56: { targetRpm: 60 },
    ms: { targetRpm: 65 },
  },
  revolutionsPerPiece: 1.5,   // 블록 하나에 필요한 바퀴 수
  autoPauseSeconds: 8,        // 센서 연결 중 이만큼 안 밟으면 일시정지 (0 = 끔)
  showSimulator: true,        // PC 테스트용 페달 시뮬레이터 표시
  touchControls: 'auto',      // 화면 터치 버튼: auto (터치 화면이면) | on | off
  raidRelay: '',              // 레이드 중계 주소 (wss://...). 비우면 이 페이지를 연 서버
  raidDifficulty: 3,          // 레이드 난이도 1~15 (방을 만들 때 처음 값, 대기실에서 방장이 바꾼다)
  raidTuning: {},
  bridgeTeam: 6,              // 다리: 팀 인원 (나 + 시뮬레이션 팀원)
  bridgeHazards: true,        // 다리: 위험 요소 (한 사람에게 안개, 괴상한 조각). js/bridge/rules.js HAZARD_*
  bridgeLatencyMs: 150,       // 다리: 연결 지연 흉내 (태블릿 ↔ 중계 한 번, ms)             // 레이드 보스 값 중 난이도 값에서 손댄 것만 ({ 'KEY' | 'KEY.단계': 값 }, js/raid/boss.js RAID_TUNING)
};

function readJson(key, fallback) {
  try {
    const text = localStorage.getItem(key);
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장 공간이 없으면 이번 기록만 잃는다 */ }
}

export function loadSettings() {
  const saved = readJson(SETTINGS_KEY, {});
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    bands: Object.fromEntries(Object.entries(DEFAULT_SETTINGS.bands)
      .map(([id, defaults]) => [id, { ...defaults, ...(saved.bands || {})[id] }])),
  };
}

export const saveSettings = (settings) => writeJson(SETTINGS_KEY, settings);
export const loadGames = () => readJson(GAMES_KEY, []);

export function saveGame(record) {
  const games = loadGames();
  games.push(record);
  writeJson(GAMES_KEY, games);
}

export function updateGame(id, changes) {
  const games = loadGames();
  const game = games.find((candidate) => candidate.id === id);
  if (!game) return;
  Object.assign(game, changes);
  writeJson(GAMES_KEY, games);
}

export const clearGames = () => writeJson(GAMES_KEY, []);

// 이번 주 월요일 0시 (현지 시각)
export function weekStart(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start.getTime();
}

const studentKey = (game) => `${game.grade}-${game.classNo}-${game.studentNo}`;

export function personalBest(variantId, player) {
  return loadGames()
    .filter((game) => game.variantId === variantId && studentKey(game) === studentKey(player))
    .reduce((best, game) => Math.max(best, game.score), 0);
}

// 같은 학년 반끼리 이번 주 순위. 반 점수 = 그 반 학생마다의 이번 주 최고 점수의 평균
// (많이 한 반이 아니라 잘한 반이 이긴다). 변형마다 따로 센다. keep: 더 걸러 낼 판 (예: 마법사의 탑은 끝없는 탑만)
export function classStandings(variantId, grade, keep = () => true) {
  const since = weekStart();
  const bestByStudent = new Map();
  for (const game of loadGames()) {
    if (game.variantId !== variantId || game.grade !== grade || game.startedAt < since || !keep(game)) continue;
    const key = studentKey(game);
    bestByStudent.set(key, Math.max(bestByStudent.get(key) || 0, game.score));
  }
  const classes = new Map();
  for (const [key, best] of bestByStudent) {
    const classNo = Number(key.split('-')[1]);
    const entry = classes.get(classNo) || { classNo, total: 0, students: 0 };
    entry.total += best;
    entry.students++;
    classes.set(classNo, entry);
  }
  return [...classes.values()]
    .map((entry) => ({ ...entry, average: Math.round(entry.total / entry.students) }))
    .sort((first, second) => second.average - first.average);
}

export function gamesCsv() {
  const columns = ['id', 'startedAt', 'variantId', 'grade', 'classNo', 'studentNo', 'score', 'lines', 'level', 'durationSec',
    'endReason', 'averageRpm', 'targetRpm', 'shareAtTarget', 'pedalSource', 'rating', 'playedAgain',
    'puzzleScore', 'courseId', 'place', 'fieldSize', 'crashes', 'expectedDistance', // 여기까지 여섯 칸은 레이스만 (puzzleScore 는 V6 도)
    'raidResult', 'teamSize', 'bossHpLeft', 'heals', 'helped', 'pips', 'downs', 'defused', 'difficulty', 'raidRoom', // 레이드만 (teamSize 는 다리도)
    'boardWidth', 'myPieces', 'myLines', 'merged', 'wipes', 'latencyMs']; // 다리만
  const games = loadGames();
  // 다시 했는가: 같은 학생이 10분 안에 다음 판을 시작했으면 1
  const rows = games.map((game, index) => {
    const next = games.slice(index + 1).find((later) => studentKey(later) === studentKey(game));
    const playedAgain = next && next.startedAt - game.startedAt < 10 * 60 * 1000 ? 1 : 0;
    const values = { ...game, startedAt: new Date(game.startedAt).toISOString(), playedAgain };
    return columns.map((column) => (values[column] ?? '')).join(',');
  });
  return [columns.join(','), ...rows].join('\n');
}
