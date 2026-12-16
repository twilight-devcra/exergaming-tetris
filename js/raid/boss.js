// 레이드 보스: 방장 태블릿이 돌리는 판정 (화면·네트워크와 무관). 모든 상태가 JSON 한 덩어리라
// 그대로 다른 태블릿에 보내고(스냅샷), 방장이 바뀌면 받은 스냅샷에서 이어서 돌린다.
//
// 피해: 줄 지우기만 (피해 = 줄 점수, 보너스 포함). 페달은 블록을 만들고(블록 공급), 충전 공격을 막고, 쓰러진 친구를 빨리 일으킨다.
// 보스 행동 (방해 줄 = 공격):
// - 공격: 몇 초마다 예고(WARN_SECONDS) 뒤 모두에게 방해 줄. 세 번에 한 번은 가장 여유 있는(가장 낮게 쌓은) 한 명에게 몰아서.
// - 2단계(체력 66%): 충전 공격. 팀 평균 페달이 목표를 넘겨 게이지를 채우면 보스가 기절(피해 ×2), 못 채우면 모두 방해 줄.
// - 3단계(체력 33%): 보호막. 서로 다른 사람이 줄을 지워 칸을 깨야 한다 (그동안 피해가 줄어든다).
// - 끝 30초: 폭주 (공격이 잦아진다).
// - 2줄 이상 지우면 가장 많이 쌓인 팀원의 방해 줄 하나를 치워 준다 (도움).
// 팀원이 꼭대기까지 쌓으면 쓰러짐 (태블릿이 판정, 잠깐 쉬었다가 다시). 탈락은 없다.

import { BotPlayer, validBoard } from './bot-player.js';

export const RAID = {
  SECONDS: 180,
  COUNTDOWN: 3,
  CADENCE_CAP: 1.3,          // 팀 평균 페달(충전 공격)은 목표 RPM 의 이 배까지만 센다
  DAMAGE_PER_POINT: 1,       // 줄 점수 1점당 피해 (네 줄 800점 → 800)
  HP_PER_RIDER: 3240,        // 보스 체력 = 인원마다 이만큼 (한 명이 3분에 약 3,200점 낸다고 보고: 아이들과 다시 맞출 것)
  PHASE2_AT: 0.66,           // 체력이 이 비율 아래로 내려가면 2단계 (충전 공격)
  PHASE3_AT: 0.33,           // 3단계 (보호막)
  FIRST_ATTACK: 15,
  ATTACK_SECONDS: [18, 14, 10], // 단계마다 공격 간격
  ENRAGE_AT: 150,            // 이 시각부터 폭주
  ENRAGE_ATTACK_SECONDS: 8,
  WARN_SECONDS: 3,
  ALL_ROWS: [1, 1, 2],       // 단계마다 모두에게 보내는 줄
  TARGET_ROWS: 3,            // 한 명에게 몰아서 보내는 줄
  CHARGE_WINDOW: 12,         // 충전 공격: 이 시간 안에
  CHARGE_SECONDS: 10,        // 팀 평균이 목표(100%)면 이만큼 걸려 게이지가 찬다
  CHARGE_FAIL_ROWS: 2,
  STUN_SECONDS: 6,
  STUN_MULTIPLIER: 2,
  SHIELD_PIPS: 3,
  SHIELD_LEAK: 0.3,          // 보호막 중 피해 배율
  SHIELD_MAX_SECONDS: 25,    // 못 깨도 이만큼 지나면 사라진다
  STALE_SECONDS: 6,          // 이만큼 소식이 없는 사람은 팀 평균에서 뺀다
  LOG_KEEP: 30,
  DOWN_ROWS: 10,             // 쓰러지면 덜어내는 아래 줄 (봇과 태블릿 모두)
  DOWN_SECONDS: 5,
  // 방해 줄 말고 다른 공격 (js/raid/hazards.js). ATTACK_* = 1 이면 씀, 0 이면 그 차례에 방해 줄
  ATTACK_JAM: 1,
  ATTACK_BOMB: 1,
  ATTACK_METEOR: 1,
  JAM_REVOLUTIONS: 5,        // 고장: 이만큼 밟아야 블록 공급이 다시 돈다
  JAM_MAX_SECONDS: 12,       // 고장: 못 고쳐도 이만큼 지나면 풀린다
  BOMB_COUNT: 2,             // 폭탄 칸: 한 사람에게
  BOMB_SECONDS: 20,          // 폭탄 칸: 이 안에 그 줄을 지우면 해체
  BOMB_ROWS: 1,              // 폭탄 칸: 터지면 하나에 방해 줄
  BOMB_BONUS: 300,           // 폭탄 칸: 해체하면 하나에 보스 피해
  METEOR_COUNT: 3,           // 운석: 한 사람에게
  METEOR_FALL_SECONDS: 3,    // 운석: 떨어지는 시간 (이 동안 줄을 지우면 쏘아 떨어뜨린다)
  BOT_PIECES_PER_SECOND: 0.4, // 시뮬레이션 팀원: 페달 목표에서 초당 블록 (봇이 잘 두게 된 뒤 맞춘 값: 봇만으로는 대개 못 이긴다)
  BOT_MISTAKES: 0.15,         // 시뮬레이션 팀원: 덜 좋은 자리에 놓는 확률
};

// ---------- 설정에서 바꿀 수 있는 값 ----------
// 방장 태블릿의 설정(settings.raidTuning: 바꾼 값만)이 판을 시작할 때 보스 상태(state.tune)에 실려
// 모든 태블릿과 새 방장이 같은 값을 쓴다. index = 단계별 배열의 몇 번째
export const RAID_TUNING = [
  { group: '체력과 시간' },
  { key: 'HP_PER_RIDER', label: '보스 체력 (한 명당)', min: 500, max: 20000, step: 100 },
  { key: 'SECONDS', label: '제한 시간 (초)', min: 60, max: 600, step: 10 },
  { key: 'PHASE2_AT', label: '2단계 시작 (남은 체력 비율)', min: 0.1, max: 0.95, step: 0.01 },
  { key: 'PHASE3_AT', label: '3단계 시작 (남은 체력 비율)', min: 0.05, max: 0.9, step: 0.01 },
  { group: '공격 (방해 줄)' },
  { key: 'FIRST_ATTACK', label: '첫 공격 (초)', min: 3, max: 120, step: 1 },
  { key: 'ATTACK_SECONDS', index: 0, label: '공격 간격 1단계 (초)', min: 3, max: 120, step: 1 },
  { key: 'ATTACK_SECONDS', index: 1, label: '공격 간격 2단계 (초)', min: 3, max: 120, step: 1 },
  { key: 'ATTACK_SECONDS', index: 2, label: '공격 간격 3단계 (초)', min: 3, max: 120, step: 1 },
  { key: 'ALL_ROWS', index: 0, label: '모두에게 줄 1단계', min: 0, max: 6, step: 1 },
  { key: 'ALL_ROWS', index: 1, label: '모두에게 줄 2단계', min: 0, max: 6, step: 1 },
  { key: 'ALL_ROWS', index: 2, label: '모두에게 줄 3단계', min: 0, max: 6, step: 1 },
  { key: 'TARGET_ROWS', label: '한 명에게 몰아서 줄', min: 0, max: 8, step: 1 },
  { key: 'WARN_SECONDS', label: '공격 예고 (초)', min: 1, max: 10, step: 0.5 },
  { key: 'ENRAGE_AT', label: '폭주 시작 (초)', min: 0, max: 600, step: 10 },
  { key: 'ENRAGE_ATTACK_SECONDS', label: '폭주 공격 간격 (초)', min: 3, max: 60, step: 1 },
  { group: '다른 공격' },
  { key: 'ATTACK_JAM', label: '고장 (블록 공급 멈춤) 쓰기', min: 0, max: 1, step: 1 },
  { key: 'JAM_REVOLUTIONS', label: '고장: 고치는 데 필요한 바퀴', min: 1, max: 20, step: 1 },
  { key: 'JAM_MAX_SECONDS', label: '고장: 저절로 풀리는 시간 (초)', min: 3, max: 30, step: 1 },
  { key: 'ATTACK_BOMB', label: '폭탄 칸 쓰기', min: 0, max: 1, step: 1 },
  { key: 'BOMB_COUNT', label: '폭탄 칸: 한 사람에게', min: 1, max: 5, step: 1 },
  { key: 'BOMB_SECONDS', label: '폭탄 칸: 터질 때까지 (초)', min: 5, max: 60, step: 1 },
  { key: 'BOMB_ROWS', label: '폭탄 칸: 터지면 하나에 줄', min: 0, max: 4, step: 1 },
  { key: 'BOMB_BONUS', label: '폭탄 칸: 해체하면 하나에 피해', min: 0, max: 2000, step: 50 },
  { key: 'ATTACK_METEOR', label: '운석 쓰기', min: 0, max: 1, step: 1 },
  { key: 'METEOR_COUNT', label: '운석: 한 사람에게', min: 1, max: 8, step: 1 },
  { key: 'METEOR_FALL_SECONDS', label: '운석: 떨어지는 시간 (초)', min: 1, max: 8, step: 0.5 },
  { group: '2단계: 충전 공격' },
  { key: 'CHARGE_WINDOW', label: '막을 시간 (초)', min: 4, max: 40, step: 1 },
  { key: 'CHARGE_SECONDS', label: '팀이 목표로 밟을 때 차는 시간 (초)', min: 2, max: 40, step: 1 },
  { key: 'CHARGE_FAIL_ROWS', label: '못 막으면 줄', min: 0, max: 6, step: 1 },
  { key: 'STUN_SECONDS', label: '기절 시간 (초)', min: 1, max: 20, step: 1 },
  { key: 'STUN_MULTIPLIER', label: '기절 중 피해 배율', min: 1, max: 5, step: 0.1 },
  { group: '3단계: 보호막' },
  { key: 'SHIELD_PIPS', label: '깨야 할 칸 (최대)', min: 1, max: 6, step: 1 },
  { key: 'SHIELD_LEAK', label: '보호막 중 피해 배율', min: 0, max: 1, step: 0.05 },
  { key: 'SHIELD_MAX_SECONDS', label: '보호막 최대 (초)', min: 5, max: 120, step: 1 },
  { group: '쓰러짐과 시뮬레이션 팀원' },
  { key: 'DOWN_SECONDS', label: '쓰러지면 쉬는 시간 (초)', min: 1, max: 20, step: 1 },
  { key: 'BOT_PIECES_PER_SECOND', label: '봇: 초당 블록 (페달 목표에서)', min: 0.1, max: 2, step: 0.05 },
  { key: 'BOT_MISTAKES', label: '봇: 실수 확률', min: 0, max: 0.6, step: 0.01 },
];

export const RAID_DEFAULTS = structuredClone(RAID);

// 단계마다 공격 차례 (돌아가며). 'target' 은 둘 이상일 때만, 꺼 둔 공격은 방해 줄('all')로
export const ATTACK_CYCLES = [
  ['all', 'meteor', 'target'],
  ['all', 'jam', 'target', 'meteor'],
  ['bomb', 'all', 'jam', 'target', 'meteor'],
];
export const ROW_ATTACKS = ['all', 'target']; // 방해 줄을 보내는 공격

// ---------- 난이도 1~15 (3 = RAID 기본값) ----------
// 방장이 대기실에서 고른다 (설정의 값이 처음 값). 판을 시작할 때 이 값 위에 설정에서 손댄 값(raidTuning)을 얹는다.
// 보스 체력(해야 할 피해)은 모든 난이도에서 같다. 난이도는 그 피해를 내기 어렵게 만든다:
// 쉬운 쪽은 공격이 드물고 약하며 새 공격(고장·폭탄)을 빼고, 어려운 쪽은 공격이 잦고 세며 기절은 짧고 보호막은 단단하다.
// 시뮬레이션 팀원(봇) 실력은 난이도와 상관없다.
export const DIFFICULTY_MIN = 1;
export const DIFFICULTY_MAX = 15;
export const DIFFICULTY_DEFAULT = 3;
export const difficultyName = (level) => (level <= 2 ? '쉬움' : level <= 5 ? '보통' : level <= 9 ? '어려움' : level <= 12 ? '매우 어려움' : '지옥');

export function difficultyTuning(level) {
  const L = Math.max(DIFFICULTY_MIN, Math.min(DIFFICULTY_MAX, Math.round(Number(level) || DIFFICULTY_DEFAULT)));
  const d = L - DIFFICULTY_DEFAULT; // -2 … 12
  const round = (value, step = 1) => Number((Math.round(value / step) * step).toFixed(2));
  const pace = Math.max(0.5, 1 - 0.04 * d); // 공격 간격 배율
  const allRows = L <= 2 ? [1, 1, 1] : L <= 5 ? [1, 1, 2] : L <= 9 ? [1, 2, 2] : L <= 12 ? [2, 2, 2] : [2, 2, 3]; // 큰 계단은 난이도마다 하나씩
  const window = round(12 - 0.2 * d);
  const need = 10 / 12 + 0.0225 * d; // 충전 공격: 팀 평균이 목표의 이만큼은 밟아야 한다
  const values = {
    FIRST_ATTACK: Math.max(6, 15 - d),
    'ATTACK_SECONDS.0': round(18 * pace),
    'ATTACK_SECONDS.1': round(14 * pace),
    'ATTACK_SECONDS.2': Math.max(4, round(10 * pace)),
    'ALL_ROWS.0': allRows[0],
    'ALL_ROWS.1': allRows[1],
    'ALL_ROWS.2': allRows[2],
    TARGET_ROWS: Math.min(6, 3 + Math.floor(Math.max(0, d - 1) / 3)), // 계단이 겹치지 않게 엇갈려 둔다
    WARN_SECONDS: L <= 2 ? 3.5 : L <= 6 ? 3 : L <= 10 ? 2.5 : 2,
    ENRAGE_AT: Math.max(90, 150 - 5 * Math.max(0, d)),
    ENRAGE_ATTACK_SECONDS: Math.max(4, round(8 * pace)),
    ATTACK_METEOR: L >= 2 ? 1 : 0, // 1 = 방해 줄만, 2 = + 운석, 3 = + 고장·폭탄 (지금 기본)
    ATTACK_JAM: L >= 3 ? 1 : 0,
    JAM_REVOLUTIONS: 5 + Math.floor(d / 2),
    ATTACK_BOMB: L >= 3 ? 1 : 0,
    BOMB_COUNT: Math.min(5, 2 + Math.floor(Math.max(0, d - 2) / 4)),
    BOMB_SECONDS: Math.max(10, 20 - d),
    BOMB_ROWS: L >= 12 ? 2 : 1,
    METEOR_COUNT: Math.min(8, 3 + Math.floor(Math.max(0, d) / 3)),
    METEOR_FALL_SECONDS: Math.max(1.5, round(3 - 0.12 * d, 0.5)),
    CHARGE_WINDOW: window,
    CHARGE_SECONDS: round(window * need, 0.5) || 1,
    CHARGE_FAIL_ROWS: 2 + Math.floor(Math.max(0, d - 2) / 5),
    STUN_SECONDS: Math.max(3, 6 - Math.floor(Math.max(0, d) / 4)),
    SHIELD_LEAK: Math.max(0.1, round(0.3 - 0.015 * d, 0.05)),
    SHIELD_MAX_SECONDS: 25 + d,
    DOWN_SECONDS: Math.max(3, 5 + Math.floor(d / 3)),
  };
  return values;
}

// 그 난이도에서 한 칸의 값 (손대지 않았을 때)
export function levelValue(field, level) {
  const id = tuningId(field);
  const values = difficultyTuning(level);
  return id in values ? values[id] : tuningDefault(field);
}

// 설정에서 손댄 값: 범위 안으로, 그 난이도 값과 같으면 뺀다
export function cleanManual(tune, level) {
  const clean = {};
  for (const field of RAID_TUNING) {
    if (!field.key) continue;
    const id = tuningId(field);
    const value = Number(tune?.[id]);
    if (!Number.isFinite(value)) continue;
    const bounded = Math.max(field.min, Math.min(field.max, value));
    if (bounded !== levelValue(field, level)) clean[id] = bounded;
  }
  return clean;
}

// 설정 한 칸의 기본값·현재값
export const tuningDefault = (field) => (field.index === undefined ? RAID_DEFAULTS[field.key] : RAID_DEFAULTS[field.key][field.index]);
export const tuningId = (field) => (field.index === undefined ? field.key : `${field.key}.${field.index}`);

// 받은 값을 범위 안으로 (모르는 키는 버린다). 반환: 기본값과 다른 것만 { 'KEY' | 'KEY.i': value }
export function cleanTuning(tune) {
  const clean = {};
  for (const field of RAID_TUNING) {
    if (!field.key) continue;
    const id = tuningId(field);
    const value = Number(tune?.[id]);
    if (!Number.isFinite(value)) continue;
    const bounded = Math.max(field.min, Math.min(field.max, value));
    if (bounded !== tuningDefault(field)) clean[id] = bounded;
  }
  return clean;
}

// RAID 를 기본값 + tune 으로 맞춘다 (태블릿 하나에 레이드 하나라 전역으로 둔다)
let appliedTune = '';
export function applyTuning(tune) {
  const text = JSON.stringify(tune || {});
  if (text === appliedTune) return;
  appliedTune = text;
  Object.assign(RAID, structuredClone(RAID_DEFAULTS));
  for (const [id, value] of Object.entries(cleanTuning(tune))) {
    const [key, index] = id.split('.');
    if (index === undefined) RAID[key] = value;
    else RAID[key][Number(index)] = value;
  }
  BotPlayer.PIECES_PER_SECOND = RAID.BOT_PIECES_PER_SECOND;
  BotPlayer.MISTAKES = RAID.BOT_MISTAKES;
}

export const BOSS_NAME = '고철 거인';
export const clearDamage = (points) => points * RAID.DAMAGE_PER_POINT;

const BOT_NAMES = ['번개바퀴', '체인왕', '페달요정', '구름라이더', '불꽃다리', '은하바이크', '바람돌이', '핸들장인', '스핀마스터', '코너킹'];

export class RaidBoss {
  constructor(state = null) {
    this.players = new Map(); // 봇 id → BotPlayer (엔진은 상태 밖에: 보드만 member.board 로 실어 보낸다)
    this.state = state ? structuredClone(state) : {
      status: 'lobby',   // lobby | running | won | lost
      round: 0,          // 판 번호 (다시 할 때마다 1 오른다)
      t: 0,              // 레이드 시각 (초, 카운트다운 중에는 음수)
      hp: 1, maxHp: 1, phase: 1, enraged: false,
      nextAttackAt: RAID.FIRST_ATTACK, attackCount: 0, attack: null,
      charge: null, stunUntil: -1, shield: null,
      members: {},       // id → 팀원 (사람과 봇)
      order: [],         // 들어온 순서
      log: [], nextLogId: 1,
      teamRatio: 0, hpLeft: null, botSeed: 1,
      difficulty: DIFFICULTY_DEFAULT, // 방장이 대기실에서 고른다
    };
  }

  snapshot() { return structuredClone(this.state); }

  // ---------- 팀원 ----------
  addMember(id, info = {}) {
    const state = this.state;
    if (!state.members[id]) {
      state.members[id] = { id, label: info.label || '?', grade: info.grade || null, bot: !!info.bot, connected: true,
        ratio: 0, stack: 0, junk: 0, downed: false, damage: 0, heals: 0, pips: 0, lastSeq: 0, seenAt: state.t };
      state.order.push(id);
      // 1단계 중에 들어오면 남은 시간만큼 보스 체력이 는다
      if (state.status === 'running' && state.phase === 1) {
        const share = this.memberShare() * Math.max(0, RAID.SECONDS - Math.max(0, state.t)) / RAID.SECONDS;
        state.maxHp += share;
        state.hp += share;
      }
      if (state.status === 'running') this.log({ type: 'join', member: id, label: state.members[id].label });
    } else {
      Object.assign(state.members[id], { label: info.label ?? state.members[id].label, grade: info.grade ?? state.members[id].grade });
    }
    return state.members[id];
  }

  addBot() {
    const state = this.state;
    const count = state.order.filter((id) => state.members[id].bot).length;
    const id = `bot-${state.botSeed++}`;
    const member = this.addMember(id, { label: `${BOT_NAMES[count % BOT_NAMES.length]} (봇)`, bot: true });
    Object.assign(member, { skill: 0.85 + this.random() * 0.3, downTimer: 0, board: null });
    return id;
  }

  // 대기실에서 방을 나간 사람을 뺀다 (판 중에는 빼지 않는다: 끊긴 사람으로 남아 몫이 빠진다)
  removeMember(id) {
    const state = this.state;
    if (!state.members[id] || state.status === 'running') return;
    delete state.members[id];
    state.order = state.order.filter((candidate) => candidate !== id);
  }

  removeBot() {
    const state = this.state;
    const id = [...state.order].reverse().find((candidate) => state.members[candidate].bot);
    if (!id || state.status === 'running') return;
    delete state.members[id];
    this.players.delete(id);
    state.order = state.order.filter((candidate) => candidate !== id);
  }

  setConnected(connectedIds) {
    for (const member of Object.values(this.state.members)) if (!member.bot) member.connected = connectedIds.includes(member.id);
  }

  activeMembers() {
    const state = this.state;
    return state.order.map((id) => state.members[id])
      .filter((member) => member.bot || (member.connected && state.t - member.seenAt < RAID.STALE_SECONDS) || state.status !== 'running');
  }

  memberShare() { return RAID.HP_PER_RIDER; }

  // 팀원 태블릿이 4번/초 보내는 상태: { ratio, stack, junk, downed, board }
  report(id, report) {
    const member = this.state.members[id];
    if (!member) return;
    member.ratio = Math.max(0, Math.min(2, Number(report.ratio) || 0));
    member.stack = Math.max(0, Math.min(22, Math.round(Number(report.stack) || 0)));
    member.junk = Math.max(0, Math.min(22, Math.round(Number(report.junk) || 0)));
    member.board = validBoard(report.board) ? report.board : null;
    const downed = !!report.downed;
    if (downed && !member.downed && this.state.status === 'running') this.log({ type: 'down', member: id, label: member.label });
    member.downed = downed;
    member.seenAt = this.state.t;
  }

  // 팀원 이벤트 (seq 로 중복을 거른다). { seq, type: 'clear', lines, points }. 예전 태블릿이 보내는 'pedal' 은 무시한다
  apply(id, events) {
    const member = this.state.members[id];
    if (!member) return;
    for (const event of events) {
      if (!(event.seq > member.lastSeq)) continue;
      member.lastSeq = event.seq;
      if (this.state.status !== 'running' || this.state.t < 0) continue;
      // t = 지운 때 (레이드 시각). 늦게 닿아도 (재연결, 방장 바뀜) 그때의 배율(기절·보호막)로 센다
      const at = Number.isFinite(event.t) ? Math.max(this.state.t - 60, Math.min(this.state.t, event.t)) : this.state.t;
      if (event.type === 'clear') this.onClear(member, Math.max(0, Math.min(4, event.lines | 0)), Math.max(0, Math.min(5000, Number(event.points) || 0)), at);
      else if (event.type === 'defuse') this.damage(member, RAID.BOMB_BONUS * Math.max(0, Math.min(10, event.count | 0)), at);
    }
  }

  // ---------- 판 ----------
  // 난이도 (대기실에서, 판 사이에만)
  setDifficulty(level) {
    if (this.state.status === 'running') return;
    this.state.difficulty = Math.max(DIFFICULTY_MIN, Math.min(DIFFICULTY_MAX, Math.round(Number(level) || DIFFICULTY_DEFAULT)));
  }

  // manual = 방장 설정에서 손댄 값 ({ id: 값 }, 난이도 값 위에 얹는다). 합친 값이 판 동안 상태에 실려 다닌다
  start(manual = {}) {
    const state = this.state;
    state.difficulty ??= DIFFICULTY_DEFAULT;
    state.tune = cleanTuning({ ...difficultyTuning(state.difficulty), ...manual });
    applyTuning(state.tune);
    const members = state.members;
    for (const member of Object.values(members)) Object.assign(member, { damage: 0, heals: 0, pips: 0, downed: false, stack: 0, junk: 0, downTimer: 0, seenAt: -RAID.COUNTDOWN, absent: false, board: null });
    this.players.clear(); // 봇은 빈 보드로 새로
    Object.assign(state, {
      status: 'running', round: state.round + 1, t: -RAID.COUNTDOWN, phase: 1, enraged: false,
      nextAttackAt: RAID.FIRST_ATTACK, attackCount: 0, attack: null, charge: null, stunUntil: -1, shield: null, hpLeft: null, boosts: [],
    });
    state.maxHp = Math.max(1, state.order.length) * this.memberShare();
    state.hp = state.maxHp;
    this.log({ type: 'start', round: state.round });
  }

  // 결과 뒤 같은 팀으로 다시: 대기실로
  toLobby() {
    if (this.state.status === 'running') return;
    this.state.status = 'lobby';
    this.log({ type: 'lobby' });
  }

  // 그 시각의 피해 배율: 기절 ×2 가 보호막보다 먼저. 지난 기절·보호막은 boosts 에 남아 있다
  multiplier(t = this.state.t) {
    const state = this.state;
    const within = (kind) => (state.boosts || []).some((boost) => boost.kind === kind && t >= boost.from && t < boost.to);
    if (within('stun') || (t < state.stunUntil && t >= state.stunUntil - RAID.STUN_SECONDS)) return RAID.STUN_MULTIPLIER;
    if (within('shield') || (state.shield && t >= (state.shield.since ?? -Infinity))) return RAID.SHIELD_LEAK;
    return 1;
  }

  endShield() {
    const state = this.state;
    state.boosts = [...(state.boosts || []), { kind: 'shield', from: state.shield.since ?? state.t, to: state.t }].slice(-10);
    state.shield = null;
  }

  damage(member, amount, at = this.state.t) {
    const state = this.state;
    if (state.status !== 'running' || amount <= 0) return;
    // 마지막 한 방이 남은 체력보다 커도 그 사람 피해에는 다 센다 (네 줄로 끝냈으면 네 줄만큼)
    const dealt = amount * this.multiplier(at);
    state.hp = Math.max(0, state.hp - dealt);
    member.damage += dealt;
  }

  onClear(member, lines, points, at = this.state.t) {
    const state = this.state;
    this.damage(member, clearDamage(points), at);
    if (lines <= 0) return;
    // 보호막: 서로 다른 사람이 한 칸씩
    const shield = state.shield;
    if (shield && !shield.by.includes(member.id)) {
      shield.by.push(member.id);
      member.pips++;
      this.log({ type: 'pip', by: member.id, label: member.label, left: shield.need - shield.by.length });
      if (shield.by.length >= shield.need) {
        this.endShield();
        this.log({ type: 'shield-down' });
      }
    }
    // 도움: 2줄 이상이면 가장 많이 쌓인 다른 팀원의 방해 줄 하나를 치운다
    if (lines >= 2) {
      const target = this.activeMembers().filter((other) => other.id !== member.id && other.junk > 0)
        .sort((a, b) => b.stack - a.stack || b.junk - a.junk)[0];
      if (target) {
        member.heals++;
        if (target.bot) this.playerOf(target).cleanse();
        this.log({ type: 'cleanse', to: target.id, toLabel: target.label, from: member.id, fromLabel: member.label });
      }
    }
  }

  log(entry) {
    const state = this.state;
    state.log.push({ ...entry, id: state.nextLogId++, t: Math.round(state.t * 10) / 10 });
    if (state.log.length > RAID.LOG_KEEP) state.log.splice(0, state.log.length - RAID.LOG_KEEP);
  }

  random() {
    // 봇용 난수 (상태에 씨앗이 있어 방장이 바뀌어도 이어진다)
    const state = this.state;
    state.rng = ((state.rng || 12345) * 48271) % 2147483647;
    return state.rng / 2147483647;
  }

  tick(deltaSeconds) {
    const state = this.state;
    if (state.status !== 'running') return;
    state.t += deltaSeconds;
    if (state.t < 0) return;
    const active = this.activeMembers();
    state.teamRatio = active.length ? active.reduce((sum, member) => sum + Math.min(RAID.CADENCE_CAP, member.ratio), 0) / active.length : 0;
    for (const member of active) if (member.bot) this.tickBot(member, deltaSeconds);
    this.checkPresence();

    // 단계
    const fraction = state.hp / state.maxHp;
    if (state.phase === 1 && fraction <= RAID.PHASE2_AT) {
      state.phase = 2;
      this.log({ type: 'phase', phase: 2 });
      state.charge = { endsAt: state.t + RAID.CHARGE_WINDOW, meter: 0 };
      this.log({ type: 'charge-start', seconds: RAID.CHARGE_WINDOW });
    } else if (state.phase === 2 && fraction <= RAID.PHASE3_AT) {
      state.phase = 3;
      this.log({ type: 'phase', phase: 3 });
      state.shield = { need: Math.max(1, Math.min(RAID.SHIELD_PIPS, active.length)), by: [], since: state.t, endsAt: state.t + RAID.SHIELD_MAX_SECONDS };
      this.log({ type: 'shield-up', need: state.shield.need });
    }
    if (!state.enraged && state.t >= RAID.ENRAGE_AT) {
      state.enraged = true;
      this.log({ type: 'enrage' });
    }

    // 충전 공격: 팀 평균 페달로 게이지를 채운다
    if (state.charge) {
      state.charge.meter += (state.teamRatio * deltaSeconds) / RAID.CHARGE_SECONDS;
      if (state.charge.meter >= 1) {
        state.charge = null;
        state.stunUntil = state.t + RAID.STUN_SECONDS;
        state.boosts = [...(state.boosts || []), { kind: 'stun', from: state.t, to: state.stunUntil }].slice(-10);
        this.log({ type: 'charge-result', ok: true, stun: RAID.STUN_SECONDS });
      } else if (state.t >= state.charge.endsAt) {
        state.charge = null;
        this.log({ type: 'charge-result', ok: false });
        this.log({ type: 'attack', kind: 'all', rows: RAID.CHARGE_FAIL_ROWS });
        this.hitBots({ kind: 'all', rows: RAID.CHARGE_FAIL_ROWS });
      }
      state.nextAttackAt = Math.max(state.nextAttackAt, state.t + 5); // 충전 중에는 다른 공격을 쉰다
    }
    if (state.shield && state.t >= state.shield.endsAt) {
      this.endShield();
      this.log({ type: 'shield-fade' });
    }

    // 공격: 예고 → 착탄
    if (!state.attack && !state.charge && state.t >= state.nextAttackAt) {
      const cycle = ATTACK_CYCLES[state.phase - 1];
      let kind = cycle[state.attackCount % cycle.length];
      state.attackCount++;
      const targetable = active.filter((member) => !member.downed);
      if (kind === 'target' && targetable.length < 2) kind = 'all';
      if ((kind === 'jam' && !RAID.ATTACK_JAM) || (kind === 'bomb' && !RAID.ATTACK_BOMB) || (kind === 'meteor' && !RAID.ATTACK_METEOR)) kind = 'all';
      const target = kind === 'target' ? targetable.sort((a, b) => a.stack - b.stack)[0] : null;
      const rows = kind === 'target' ? RAID.TARGET_ROWS : kind === 'all' ? RAID.ALL_ROWS[state.phase - 1] + (state.enraged && state.phase < 3 ? 1 : 0) : 0;
      const count = kind === 'bomb' ? RAID.BOMB_COUNT : kind === 'meteor' ? RAID.METEOR_COUNT : kind === 'jam' ? RAID.JAM_REVOLUTIONS : 0;
      state.attack = { at: state.t + RAID.WARN_SECONDS, kind, target: target?.id || null, targetLabel: target?.label || null, rows, count };
      this.log({ type: 'warn', ...state.attack });
    }
    if (state.attack && state.t >= state.attack.at) {
      const attack = state.attack;
      state.attack = null;
      this.log({ type: 'attack', ...attack });
      this.hitBots(attack);
      const interval = state.enraged ? RAID.ENRAGE_ATTACK_SECONDS : RAID.ATTACK_SECONDS[state.phase - 1];
      state.nextAttackAt = state.t + interval;
    }

    // 끝
    if (state.hp <= 0) {
      state.status = 'won';
      state.hpLeft = 0;
      this.log({ type: 'end', result: 'won', seconds: Math.round(state.t) });
    } else if (state.t >= RAID.SECONDS) {
      state.status = 'lost';
      state.hpLeft = state.hp / state.maxHp;
      this.log({ type: 'end', result: 'lost', hpLeft: state.hpLeft });
    }
  }

  // 오래 소식이 없는 사람(연결 끊김, 중간에 그만둠)의 남은 몫은 보스 체력에서 뺀다: 남은 친구들이 그 몫까지 지지 않게.
  // 돌아오면 다시 넣는다
  checkPresence() {
    const state = this.state;
    const remaining = Math.max(0, RAID.SECONDS - state.t) / RAID.SECONDS;
    for (const member of Object.values(state.members)) {
      if (member.bot) continue;
      const present = member.connected && state.t - member.seenAt < RAID.STALE_SECONDS;
      if (!present && !member.absent) {
        const amount = Math.min(this.memberShare() * remaining, state.hp * 0.9);
        member.absent = true;
        member.removedHp = amount;
        state.hp -= amount;
        state.maxHp -= amount;
        this.log({ type: 'leave', member: member.id, label: member.label });
      } else if (present && member.absent) {
        const amount = Math.min(member.removedHp || 0, this.memberShare() * remaining);
        member.absent = false;
        state.hp += amount;
        state.maxHp += amount;
        this.log({ type: 'join', member: member.id, label: member.label, back: true });
      }
    }
  }

  // attack = { kind, target, rows, count }
  hitBots(attack) {
    for (const member of Object.values(this.state.members)) {
      if (!member.bot || (attack.target && member.id !== attack.target) || member.downTimer > 0) continue;
      this.playerOf(member).hit(attack, RAID);
    }
  }

  // 봇의 엔진. 방장이 바뀌면 새 방장은 스냅샷의 보드에서 이어서 한다
  playerOf(bot) {
    let player = this.players.get(bot.id);
    if (!player) {
      player = new BotPlayer(bot.skill || 1, Math.floor(this.random() * 2147483646) + 1, bot.board);
      this.players.set(bot.id, player);
    }
    return player;
  }

  // 시뮬레이션 팀원: 사람처럼 페달 속도가 오르내리고, 그만큼 블록을 받아 진짜로 쌓고 지운다. 꼭대기까지 쌓으면 쓰러진다
  tickBot(bot, deltaSeconds) {
    const state = this.state;
    const player = this.playerOf(bot);
    if (bot.downTimer > 0) {
      bot.downTimer -= deltaSeconds;
      bot.downed = bot.downTimer > 0;
      bot.ratio += (0.6 - bot.ratio) * Math.min(1, deltaSeconds * 2);
      return;
    }
    let target = bot.skill * (1 + 0.1 * Math.sin(state.t / 7 + bot.skill * 20));
    if (state.charge) target = Math.max(target, 1.1 + bot.skill * 0.1); // 충전 공격이면 힘껏
    bot.ratio += (target - bot.ratio) * Math.min(1, deltaSeconds * 1.5);
    const toppedOut = player.tick(deltaSeconds, bot.ratio, (lines, points, defused) => {
      this.onClear(bot, lines, points);
      if (defused) this.damage(bot, RAID.BOMB_BONUS * defused);
    }, RAID.BOMB_ROWS);
    if (toppedOut) {
      player.recover(RAID.DOWN_ROWS);
      bot.downTimer = RAID.DOWN_SECONDS;
      bot.downed = true;
      this.log({ type: 'down', member: bot.id, label: bot.label });
    }
    bot.stack = player.stack;
    bot.junk = player.junk;
    bot.board = player.board;
  }
}
