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

export const RAID = {
  SECONDS: 180,
  COUNTDOWN: 3,
  CADENCE_CAP: 1.3,          // 팀 평균 페달(충전 공격)은 목표 RPM 의 이 배까지만 센다
  DAMAGE_PER_POINT: 1,       // 줄 점수 1점당 피해 (네 줄 800점 → 800)
  EXPECTED_DPS: 18,          // 한 명이 보통 내는 초당 피해 = 줄 점수 (보스 체력을 정한다). 3분에 약 3,200점: 아이들과 다시 맞출 것
  HP_FACTOR: 1.0,            // 보스 체력 = 인원마다 EXPECTED_DPS × 시간 × 이것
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
};

export const BOSS_NAME = '고철 거인';
export const clearDamage = (points) => points * RAID.DAMAGE_PER_POINT;

const BOT_NAMES = ['번개바퀴', '체인왕', '페달요정', '구름라이더', '불꽃다리', '은하바이크', '바람돌이', '핸들장인', '스핀마스터', '코너킹'];

export class RaidBoss {
  constructor(state = null) {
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
    Object.assign(member, { skill: 0.85 + this.random() * 0.3, clearTimer: 2 + this.random() * 6, downTimer: 0 });
    return id;
  }

  removeBot() {
    const state = this.state;
    const id = [...state.order].reverse().find((candidate) => state.members[candidate].bot);
    if (!id || state.status === 'running') return;
    delete state.members[id];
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

  memberShare() { return RAID.EXPECTED_DPS * RAID.SECONDS * RAID.HP_FACTOR; }

  // 팀원 태블릿이 4번/초 보내는 상태: { ratio, stack, junk, downed }
  report(id, report) {
    const member = this.state.members[id];
    if (!member) return;
    member.ratio = Math.max(0, Math.min(2, Number(report.ratio) || 0));
    member.stack = Math.max(0, Math.min(22, Math.round(Number(report.stack) || 0)));
    member.junk = Math.max(0, Math.min(22, Math.round(Number(report.junk) || 0)));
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
    }
  }

  // ---------- 판 ----------
  start() {
    const state = this.state;
    const members = state.members;
    for (const member of Object.values(members)) Object.assign(member, { damage: 0, heals: 0, pips: 0, downed: false, stack: 0, junk: 0, downTimer: 0, seenAt: -RAID.COUNTDOWN, absent: false });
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
        if (target.bot) {
          target.junk = Math.max(0, target.junk - 1);
          target.stack = Math.max(0, target.stack - 1);
        }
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
    if (state.phase === 1 && fraction <= 0.66) {
      state.phase = 2;
      this.log({ type: 'phase', phase: 2 });
      state.charge = { endsAt: state.t + RAID.CHARGE_WINDOW, meter: 0 };
      this.log({ type: 'charge-start', seconds: RAID.CHARGE_WINDOW });
    } else if (state.phase === 2 && fraction <= 0.33) {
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
        this.hitBots(null, RAID.CHARGE_FAIL_ROWS);
      }
      state.nextAttackAt = Math.max(state.nextAttackAt, state.t + 5); // 충전 중에는 다른 공격을 쉰다
    }
    if (state.shield && state.t >= state.shield.endsAt) {
      this.endShield();
      this.log({ type: 'shield-fade' });
    }

    // 공격: 예고 → 착탄
    if (!state.attack && !state.charge && state.t >= state.nextAttackAt) {
      state.attackCount++;
      const targetable = active.filter((member) => !member.downed);
      const targeted = state.attackCount % 3 === 0 && targetable.length >= 2;
      const target = targeted ? targetable.sort((a, b) => a.stack - b.stack)[0] : null;
      const rows = targeted ? RAID.TARGET_ROWS : RAID.ALL_ROWS[state.phase - 1] + (state.enraged && state.phase < 3 ? 1 : 0);
      state.attack = { at: state.t + RAID.WARN_SECONDS, kind: targeted ? 'target' : 'all', target: target?.id || null, targetLabel: target?.label || null, rows };
      this.log({ type: 'warn', ...state.attack });
    }
    if (state.attack && state.t >= state.attack.at) {
      const attack = state.attack;
      state.attack = null;
      this.log({ type: 'attack', kind: attack.kind, target: attack.target, targetLabel: attack.targetLabel, rows: attack.rows });
      this.hitBots(attack.target, attack.rows);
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

  hitBots(targetId, rows) {
    for (const member of Object.values(this.state.members)) {
      if (!member.bot || (targetId && member.id !== targetId) || member.downTimer > 0) continue;
      member.junk += rows;
      member.stack += rows;
    }
  }

  // 시뮬레이션 팀원: 사람처럼 페달 속도가 오르내리고, 가끔 줄을 지우고 (평균 약 EXPECTED_DPS), 쌓이면 쓰러진다
  tickBot(bot, deltaSeconds) {
    const state = this.state;
    if (bot.downTimer > 0) {
      bot.downTimer -= deltaSeconds;
      bot.downed = bot.downTimer > 0;
      bot.ratio += (0.6 - bot.ratio) * Math.min(1, deltaSeconds * 2);
      return;
    }
    let target = bot.skill * (1 + 0.1 * Math.sin(state.t / 7 + bot.skill * 20));
    if (state.charge) target = Math.max(target, 1.1 + bot.skill * 0.1); // 충전 공격이면 힘껏
    bot.ratio += (target - bot.ratio) * Math.min(1, deltaSeconds * 1.5);
    bot.stack += 0.15 * deltaSeconds;
    bot.clearTimer -= deltaSeconds;
    if (bot.clearTimer <= 0) {
      // 평균 13초에 한 번, 평균 약 235점 → 초당 약 18
      bot.clearTimer = (8 + this.random() * 10) / bot.skill;
      const roll = this.random();
      const lines = roll < 0.55 ? 1 : roll < 0.85 ? 2 : roll < 0.95 ? 3 : 4;
      bot.stack = Math.max(0, bot.stack - lines);
      bot.junk = Math.max(0, bot.junk - (lines >= 2 ? 1 : 0));
      this.onClear(bot, lines, [0, 100, 300, 500, 800][lines]);
    }
    if (bot.stack >= 20) {
      bot.downTimer = 5;
      bot.downed = true;
      bot.stack = 10;
      bot.junk = Math.min(bot.junk, 10);
      this.log({ type: 'down', member: bot.id, label: bot.label });
    }
  }
}
