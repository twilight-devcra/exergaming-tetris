// 레이드에서 날아가는 것들과 보드 위 그림 (js/variants/v6-raid.js 가 갖고, js/raid/hud/space.js 가 그린다).
// - 공격: 방해 블록이 주포에서 날아와 보드에 박힌다 (그때 방해 줄이 생긴다). 내 보드 아래에는 올라올 줄이 빗금으로 보인다.
// - 공격 = 줄 지우기 (shots): 모이기 → 발사 → 착탄. 클수록 탄이 많고 굵다 (네 줄·T-스핀·백투백은 거대 광선).
//   착탄하면 잠깐 멈춤(hit-stop), 선체 번쩍·밀림, 화면 흔들림, 피해 숫자. 체력 막대는 착탄할 때 깎인다 (barHp).
//   팀원의 줄 지우기는 그 사람 피해가 늘어난 만큼으로 알아채 그 보드에서 쏜다. 그림은 js/raid/hud/space.js.
// - 충전 공격: 붉은 구슬이 커지고, 둘레 초록 고리(팀 페달)가 차면 터진다.
// - 보호막: 모선을 감싼 막을 칸으로 나눈다. 칸마다 누군가 줄을 지우면 깨진다 (깬 사람 색 점이 남는다).
// - 도움: 초록 + 가 보드와 보드 사이를 날아간다.
// - 고장·폭탄 칸·운석 (js/raid/hazards.js): 색 불덩이가 날아오고, 폭탄은 칸 위에 시간 고리, 운석은 하늘에서 떨어진다.
// 시각: 날아가는 것은 게임 시각(game.elapsed, 일시정지 중 멈춤), 숨쉬기 같은 움직임은 그림 시각(painter.time).
import { THEME, withAlpha } from '../draw.js';
import { RAID, ROW_ATTACKS } from './boss.js';
import { BOMB, meteorRow } from './hazards.js';
import { HIDDEN_ROWS, BOARD_HEIGHT } from '../engine.js';

export const MEMBER_COLORS = ['#22e5ff', '#ff5cd6', '#ffb020', '#b8ff3d', '#a66bff', '#ff8a3d', '#5ee6b0', '#3d7bff', '#ff7a7a', '#e8e8e8'];

const JUNK_COLOR = '#56616e';
// 줄 지우기 공격의 때 (게임 시각, 초)
export const SceneTiming = {
  GATHER: 0.16,   // 지운 줄의 빛이 포탑으로 모인다
  CONVERGE: 0.16, // 거대 광선: 두 뿔의 빛이 뱃머리 앞 한 점으로
  TRAVEL: 0.16,   // 탄이 모선까지
  BEAM: 0.4,      // 거대 광선이 머무는 시간 (착탄부터)
  AFTER: 0.7,     // 착탄 뒤 폭발 그림
  MERGE: 1.0,     // 이 안에 또 맞으면 피해 숫자를 합친다
};
// 단계(1 한 줄 … 3 세 줄, 4 거대 광선)마다 내 탄의 색
export const tierColor = (tier) => [THEME.text, '#ffffff', '#7fe8ff', '#ffb020', '#ff5cd6'][tier];
const easeOut = (p) => 1 - (1 - Math.max(0, Math.min(1, p))) ** 3;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export class RaidScene {
  constructor(variant) {
    this.variant = variant;
    this.effects = [];     // 날아가는 것 (junk 방해 블록, heal 도움) { kind, from, to, start, duration, size, count, onArrive, hit }
    this.debris = [];      // 떨어지는 조각 (화면 좌표) { x, y, vx, vy, color, size, age, life }
    this.shots = [];       // 줄 지우기 공격 { source, tier, amount, boost, color, start, fireAt, hitAt, landed, rows, combo }
    this.numbers = [];     // 피해 숫자 { source, amount, tier, boost, color, u, at, popAt }
    this.barHp = null;     // 막대가 보이는 체력: 탄이 날아가는 동안은 그대로, 착탄할 때 깎인다
    this.trailHoldUntil = -1;
    this.hitStop = 0;      // 착탄 순간 모선·조각이 멈추는 시간 (그림 시각)
    this.camShake = 0;     // 모선 쪽 흔들림 (그림 시각으로 줄어든다)
    this.visualTime = 0;   // 멈춤을 뺀 그림 시각 (모선 숨쉬기 등)
    this.anchors = {};     // 이름 → { x, y } (그릴 때마다 새로)
    this.recoil = 0;
    this.flash = 0;
    this.helpFlash = 0;
    this.shownHp = null;   // 막대가 따라가는 체력 (부드럽게)
    this.trailHp = null;   // 흰 꼬리 (방금 깎인 만큼)
    this.throwAt = -10;    // 주먹을 내려친 게임 시각
    this.orbBurst = null;  // { at, ok, x, y }
    this.lastDamage = {};  // 팀원 피해 (늘어나면 그 보드에서 쏜다)
    this.lastDrawTime = null;
    this.lastPips = 0;
    this.blasts = [];      // 내 보드 위 폭발 (폭탄 터짐, 운석 맞힘·떨어짐) { column, row | progress, at, color, size }
    this.wheelAngles = {};   // 팀원마다 페달만큼 도는 각도 (wheelAngle)
    this.wheelTimes = {};
  }

  get now() { return this.variant.game.elapsed; }
  get view() { return this.variant.view; }

  memberColor(id) {
    const order = this.view?.order || [];
    const index = order.indexOf(id);
    return MEMBER_COLORS[(index < 0 ? 0 : index) % MEMBER_COLORS.length];
  }

  // ---------- 게임 시각으로 ----------
  launch(effect) {
    this.effects.push({ start: this.now, duration: 0.5, size: 1, count: 1, arc: 0.25, ...effect });
  }

  update(deltaSeconds) {
    const now = this.now;
    for (const effect of this.effects) {
      if (effect.done || now < effect.start + effect.duration) continue;
      effect.done = true;
      effect.onArrive?.();
      if (effect.hit) {
        this.recoil = Math.min(1, this.recoil + effect.hit);
        this.flash = Math.min(1, this.flash + effect.hit);
      }
    }
    this.effects = this.effects.filter((effect) => !effect.done);
    this.recoil = Math.max(0, this.recoil - deltaSeconds * 4);
    this.flash = Math.max(0, this.flash - deltaSeconds * 5);
    this.helpFlash = Math.max(0, this.helpFlash - deltaSeconds * 2);
    this.numbers = this.numbers.filter((number) => now - number.popAt < 1.4);

    const view = this.view;
    if (!view) return;
    // 착탄
    for (const shot of this.shots) {
      if (shot.landed || now < shot.hitAt) continue;
      this.land(shot);
    }
    this.shots = this.shots.filter((shot) => now - shot.hitAt < SceneTiming.AFTER);
    // 체력 막대: 탄이 날아가는 동안은 그대로 (착탄할 때 land 가 깎는다), 다 맞으면 실제 값으로 맞춘다
    if (this.barHp === null || view.hp > this.barHp + view.maxHp * 0.05) this.barHp = this.shownHp = this.trailHp = view.hp;
    if (!this.shots.some((shot) => !shot.landed)) this.barHp += (view.hp - this.barHp) * Math.min(1, deltaSeconds * 8);
    // 막대는 빠르게 따라가고, 흰 꼬리는 잠깐 머물렀다가 빠르게 따라간다 (방금 깎인 만큼이 보인다)
    this.shownHp += (this.barHp - this.shownHp) * Math.min(1, deltaSeconds * 18);
    if (now >= this.trailHoldUntil) this.trailHp = Math.max(this.shownHp, this.trailHp - view.maxHp * 0.3 * deltaSeconds);
    this.trailHp = Math.max(this.trailHp, this.shownHp);

    // 팀원의 줄 지우기: 피해가 늘어난 만큼 그 보드에서 쏜다
    const me = this.variant.me;
    for (const id of view.order) {
      const member = view.members[id];
      if (!member || id === me) continue;
      const before = this.lastDamage[id];
      this.lastDamage[id] = member.damage;
      if (before !== undefined && member.damage - before >= 1) this.fireMate(id, member.damage - before);
    }
  }

  // ---------- 고장·폭탄·운석 (js/raid/hazards.js 의 events) ----------
  hazardEvent(event) {
    const now = this.now;
    const shake = (amount) => this.variant.game.engine.events.push({ type: 'shake', amount });
    if (event.type === 'explode') {
      for (const [column, row] of event.cells) this.blasts.push({ column, row, at: now, color: '#ff7a2f', size: 2.4 });
      shake(0.35);
    } else if (event.type === 'bomb') {
      for (const [column, row] of event.cells) this.blasts.push({ column, row, at: now, color: '#ff5a3c', size: 1.2 });
    } else if (event.type === 'meteor-shot') {
      this.blasts.push({ column: event.column, progress: event.progress, at: now, color: '#ffd23d', size: 1.6 });
    } else if (event.type === 'meteor-blocked') {
      this.blasts.push({ column: event.column, row: event.row, at: now, color: '#ffd23d', size: 1.6 });
    } else if (event.type === 'meteor-land') {
      this.blasts.push({ column: event.column, row: event.row, at: now, color: '#ffb347', size: 1.4 });
      shake(0.12);
    } else if (event.type === 'jam') {
      shake(0.15);
    }
  }

  // ---------- 줄 지우기 공격 ----------
  // 배율 (기절 ×2 = 'stun', 보호막 = 'shield')
  boostNow() {
    const view = this.view;
    if (!view) return null;
    if (this.variant.raidTime < view.stunUntil) return 'stun';
    if (view.shield) return 'shield';
    return null;
  }

  // 내 줄 지우기 (event: 엔진의 clear / tspin). amount = 내 화면용 피해 (배율 포함)
  fireClear(event, amount) {
    const lines = event.type === 'clear' ? event.count : 0;
    const mega = lines >= 4 || (event.spin === 'full' && lines >= 1) || (event.backToBack && lines >= 1);
    const tier = mega ? 4 : Math.max(1, Math.min(4, lines + (event.bombs ? 1 : 0))); // 폭탄을 해체하면 한 단계 크게
    const rows = (event.rows || []).map((row) => clamp(row / BOARD_HEIGHT, 0, 1)); // 보드는 숨은 줄까지 그린다
    this.addShot({ source: 'me', tier, amount, combo: event.combo || 0, rows, gather: SceneTiming.GATHER });
  }

  // 팀원의 줄 지우기 (피해만 안다: 점수 크기로 단계를 어림)
  fireMate(id, amount) {
    const boost = this.boostNow();
    const points = amount / (boost === 'stun' ? RAID.STUN_MULTIPLIER : boost === 'shield' ? RAID.SHIELD_LEAK : 1) / RAID.DAMAGE_PER_POINT;
    const tier = points >= 800 ? 4 : points >= 500 ? 3 : points >= 300 ? 2 : 1;
    this.addShot({ source: id, tier, amount, combo: 0, rows: [], gather: SceneTiming.GATHER * 0.5 });
  }

  addShot({ source, tier, amount, combo, rows, gather }) {
    const now = this.now;
    const boost = this.boostNow();
    const fireAt = now + gather + (tier === 4 ? SceneTiming.CONVERGE : 0);
    const hitAt = fireAt + (tier === 4 ? 0.02 : SceneTiming.TRAVEL);
    const color = boost === 'stun' ? '#ffd23d' : source === 'me' ? tierColor(tier) : this.memberColor(source);
    this.shots.push({ source, tier, amount, boost, color, combo, rows, start: now, fireAt, hitAt, landed: false, u: null });
  }

  land(shot) {
    const now = this.now;
    const mine = shot.source === 'me';
    const weight = mine ? 1 : 0.6;
    shot.landed = true;
    shot.fresh = true; // 그림이 첫 착탄 그림에서 불꽃과 그을음을 만든다
    if (this.barHp !== null) this.barHp = Math.max(0, this.barHp - shot.amount);
    this.trailHoldUntil = now + 0.35;
    this.flash = Math.min(1, this.flash + [0, 0.35, 0.45, 0.6, 1][shot.tier] * weight);
    this.recoil = Math.min(1.4, this.recoil + [0, 0.3, 0.45, 0.65, 1.2][shot.tier] * weight);
    this.hitStop = Math.max(this.hitStop, [0, 0.035, 0.05, 0.075, 0.14][shot.tier] * weight);
    this.camShake = Math.max(this.camShake, [0, 0.12, 0.18, 0.26, 0.45][shot.tier] * weight);
    if (mine) this.variant.game.engine.events.push({ type: 'shake', amount: [0, 0.07, 0.1, 0.15, 0.3][shot.tier] });
    // 피해 숫자: 같은 사람이 잇달아 때리면 하나로 합쳐 커진다
    const last = this.numbers.find((number) => number.source === shot.source && now - number.popAt < SceneTiming.MERGE);
    if (last) {
      last.amount += shot.amount;
      last.tier = Math.max(last.tier, shot.tier);
      last.hits++;
      last.popAt = now;
      last.boost = shot.boost || last.boost;
      last.color = shot.color;
      last.combo = Math.max(last.combo, shot.combo);
    } else {
      this.numbers.push({ source: shot.source, amount: shot.amount, tier: shot.tier, boost: shot.boost, color: shot.color, u: shot.u, at: now, popAt: now, hits: 1, combo: shot.combo });
    }
  }

  // 모선 주포가 쏜다 (공격 착탄)
  throwFist() { this.throwAt = this.now; }

  orbResult(ok) {
    const orb = this.anchors.orb;
    this.orbBurst = { at: this.now, ok, x: orb?.x, y: orb?.y };
    if (ok) {
      this.flash = 1;
      this.recoil = 1;
    }
    if (orb) this.burst(orb.x, orb.y, ok ? THEME.good : THEME.danger, 26, 1);
  }

  // 조각 튀기기 (화면 좌표, 그림 시각)
  burst(x, y, color, count, speed = 1) {
    const unit = this.unit || 24;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = (2 + Math.random() * 5) * unit * speed;
      this.debris.push({ x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity - unit * 2, color, size: unit * (0.12 + Math.random() * 0.18), age: 0, life: 0.6 + Math.random() * 0.4 });
    }
  }

  // ---------- 그림 ----------
  resolve(anchor) {
    if (typeof anchor === 'object') {
      // { board: true, fx, fy }: 내 보드 안의 자리 (비율)
      const board = this.boardRect;
      if (anchor.board && board) return { x: board.x + board.width * (anchor.fx ?? 0.5), y: board.y + board.height * clamp(anchor.fy ?? 0.5, 0, 1) };
      return anchor;
    }
    return this.anchors[anchor] || { x: 0, y: 0 };
  }

  // 이번 그림의 시간: 착탄 멈춤(hit-stop) 중이면 0
  stepTime(painter) {
    const real = this.lastDrawTime === null ? 0 : Math.min(0.05, Math.max(0, painter.time - this.lastDrawTime));
    this.lastDrawTime = painter.time;
    this.camShake = Math.max(0, this.camShake - real);
    if (this.hitStop > 0) {
      this.hitStop -= real;
      return 0;
    }
    this.visualTime += real;
    return real;
  }

  stepDebris(painter, dt) {
    for (const piece of this.debris) {
      piece.age += dt;
      piece.x += piece.vx * dt;
      piece.y += piece.vy * dt;
      piece.vy += painter.unit * 30 * dt;
    }
    this.debris = this.debris.filter((piece) => piece.age < piece.life);
    return dt;
  }

  // 내 보드 자리 (날아가는 것들의 출발·도착점)
  setBoard(board) {
    const unit = this.unit || 24;
    this.boardRect = board;
    this.anchors['board-top'] = { x: board.x + board.width / 2, y: board.y };
    this.anchors['board-corner'] = { x: board.x + unit * 0.5, y: board.y };
    this.anchors['board-bottom'] = { x: board.x + board.width / 2, y: board.y + board.height };
  }

  // 그리기 전에 한 번: 칸 크기, 보드 자리, 조각 움직이기
  begin(painter, board) {
    this.unit = painter.unit;
    this.setBoard(board);
    this.frameDt = this.stepTime(painter);
    this.stepDebris(painter, this.frameDt);
    return this.frameDt;
  }

  // 날아가는 것 (방해 블록, 도움), 조각
  drawFlying(painter) {
    const context = painter.context;
    this.drawEffects(painter);
    for (const piece of this.debris) {
      context.globalAlpha = 1 - piece.age / piece.life;
      context.fillStyle = piece.color;
      context.fillRect(piece.x - piece.size / 2, piece.y - piece.size / 2, piece.size, piece.size);
    }
    context.globalAlpha = 1;
  }

  badge(painter, x, y, text, color) {
    const unit = painter.unit;
    const pulse = 1 + 0.08 * Math.sin(painter.time * 8);
    painter.slant(x - unit * 0.7 * pulse, y - unit * 0.36 * pulse, unit * 1.4 * pulse, unit * 0.72 * pulse, color, 0.2);
    painter.text(text, x, y + unit * 0.2, { size: 0.5, display: true, align: 'center', color: '#06090d' });
  }

  star(context, x, y, radius, color) {
    context.fillStyle = color;
    context.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? radius * 0.45 : radius;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      context.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    context.fill();
  }

  // 보호막: 모선을 감싼 타원 (반지름 rx, ry) 을 칸으로 나눈다. 깨진 칸은 흐린 점선 + 깬 사람 색 점
  drawShield(painter, centerX, centerY, cell, { rx, ry }) {
    const view = this.view;
    const shield = view.shield;
    const broken = shield ? shield.by.length : 0;
    if (!shield) {
      this.lastPips = 0;
      return;
    }
    const context = painter.context;
    const need = shield.need;
    const gap = 0.12;
    const segment = (Math.PI * 2) / need;
    const pointAt = (angle, scale = 1) => ({ x: centerX + Math.cos(angle) * rx * scale, y: centerY + Math.sin(angle) * ry * scale });
    // 막 깨진 칸: 파편
    if (broken > this.lastPips) {
      for (let i = this.lastPips; i < broken; i++) {
        const mid = pointAt(-Math.PI / 2 + segment * (i + 0.5));
        this.burst(mid.x, mid.y, THEME.accent, 18, 0.8);
      }
    }
    this.lastPips = broken;
    // 남은 칸만큼 진한 막
    const strength = 1 - broken / need;
    context.fillStyle = withAlpha(THEME.accent, 0.06 + 0.1 * strength);
    context.beginPath();
    context.ellipse(centerX, centerY, rx, ry, 0, 0, Math.PI * 2);
    context.fill();
    for (let i = 0; i < need; i++) {
      const start = -Math.PI / 2 + segment * i + gap;
      const end = start + segment - gap * 2;
      context.beginPath();
      context.ellipse(centerX, centerY, rx, ry, 0, start, end);
      if (i < broken) {
        context.setLineDash([cell * 0.3, cell * 0.4]);
        context.strokeStyle = 'rgba(255,255,255,0.2)';
        context.lineWidth = 1.5;
        context.stroke();
        context.setLineDash([]);
        const mid = pointAt(start + (end - start) / 2);
        context.fillStyle = this.memberColor(shield.by[i]);
        context.beginPath();
        context.arc(mid.x, mid.y, cell * 0.35, 0, Math.PI * 2);
        context.fill();
      } else {
        context.shadowColor = THEME.accent;
        context.shadowBlur = cell * 0.8;
        context.strokeStyle = withAlpha(THEME.accent, 0.75 + 0.25 * Math.sin(painter.time * 5 + i));
        context.lineWidth = Math.max(3, cell * 0.35);
        context.stroke();
        context.shadowBlur = 0;
      }
    }
  }

  // 충전 공격 구슬: 시간이 갈수록 커지고, 팀 페달(초록 고리)이 차면 터진다
  drawOrb(painter, cell) {
    const { context } = painter;
    const view = this.view;
    const t = this.variant.raidTime;
    const orb = this.anchors.orb;
    const burst = this.orbBurst;
    if (burst && this.now - burst.at < 0.5 && burst.x !== undefined) {
      const p = (this.now - burst.at) / 0.5;
      context.strokeStyle = withAlpha(burst.ok ? THEME.good : THEME.danger, 1 - p);
      context.lineWidth = cell * 0.4 * (1 - p);
      context.beginPath();
      context.arc(burst.x, burst.y, cell * (1 + p * 6), 0, Math.PI * 2);
      context.stroke();
    }
    const charge = view.charge;
    if (!charge || !orb) return;
    const elapsed = clamp(1 - (charge.endsAt - t) / RAID.CHARGE_WINDOW, 0, 1);
    const meter = clamp(charge.meter, 0, 1);
    const radius = cell * (0.9 + 1.1 * elapsed) * (1 - 0.4 * meter);
    const time = painter.time;
    const glow = context.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, radius * 1.4);
    glow.addColorStop(0, 'rgba(255,240,240,0.95)');
    glow.addColorStop(0.45, withAlpha(THEME.danger, 0.9));
    glow.addColorStop(0.8, withAlpha(THEME.danger, 0.35));
    glow.addColorStop(1, withAlpha(THEME.danger, 0));
    context.fillStyle = glow;
    context.beginPath();
    context.arc(orb.x, orb.y, radius * 1.4, 0, Math.PI * 2);
    context.fill();
    // 금: 팀 게이지가 찰수록 많아진다
    context.strokeStyle = withAlpha(THEME.good, 0.9);
    context.lineWidth = 1.5;
    const cracks = Math.floor(meter * 8);
    for (let i = 0; i < cracks; i++) {
      const a = i * 2.4 + Math.sin(time * 3 + i) * 0.1;
      context.beginPath();
      context.moveTo(orb.x, orb.y);
      context.lineTo(orb.x + Math.cos(a) * radius * 0.6, orb.y + Math.sin(a) * radius * 0.6);
      context.lineTo(orb.x + Math.cos(a + 0.3) * radius, orb.y + Math.sin(a + 0.3) * radius);
      context.stroke();
    }
    // 팀 게이지 고리
    const ring = radius * 1.4 + cell * 0.35;
    context.lineWidth = Math.max(3, cell * 0.35);
    context.strokeStyle = 'rgba(255,255,255,0.12)';
    context.beginPath();
    context.arc(orb.x, orb.y, ring, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = THEME.good;
    context.shadowColor = THEME.good;
    context.shadowBlur = cell * 0.6;
    context.beginPath();
    context.arc(orb.x, orb.y, ring, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * meter);
    context.stroke();
    context.shadowBlur = 0;
    painter.text(`${Math.ceil(Math.max(0, charge.endsAt - t))}`, orb.x, orb.y + painter.unit * 0.28,
      { size: 0.8, display: true, align: 'center', color: '#ffffff', glow: THEME.danger });
  }

  drawEffects(painter) {
    const { context, unit } = painter;
    for (const effect of this.effects) {
      const p = clamp((this.now - effect.start) / effect.duration, 0, 1);
      if (p <= 0) continue;
      const from = this.resolve(effect.from);
      const to = this.resolve(effect.to);
      const distance = Math.hypot(to.x - from.x, to.y - from.y);
      const control = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - distance * effect.arc };
      const at = (q) => ({
        x: (1 - q) * (1 - q) * from.x + 2 * (1 - q) * q * control.x + q * q * to.x,
        y: (1 - q) * (1 - q) * from.y + 2 * (1 - q) * q * control.y + q * q * to.y,
      });
      const eased = effect.kind === 'junk' ? p * p : easeOut(p);
      if (effect.kind === 'junk') {
        // 방해 블록 여러 개가 줄지어 날아간다 (진짜로 보드에 쌓일 블록이라 블록 모양)
        for (let i = 0; i < effect.count; i++) {
          const q = clamp(eased - i * 0.06, 0, 1);
          if (q <= 0) continue;
          const point = at(q);
          const size = unit * 0.55 * effect.size;
          context.save();
          context.translate(point.x, point.y);
          context.rotate(q * 9 + i);
          painter.block(-size / 2, -size / 2, size, JUNK_COLOR);
          context.restore();
        }
      } else if (effect.kind === 'spark') {
        // 고장·폭탄·운석 공격이 날아간다: 색 불덩이 + 꼬리
        for (let i = 0; i < 5; i++) {
          const point = at(clamp(eased - i * 0.04, 0, 1));
          const r = unit * 0.3 * effect.size * (1 - i * 0.16);
          context.globalAlpha = 1 - i * 0.18;
          context.fillStyle = i ? effect.color : '#ffffff';
          context.shadowColor = effect.color;
          context.shadowBlur = unit * 0.8;
          context.beginPath();
          context.arc(point.x, point.y, r, 0, Math.PI * 2);
          context.fill();
        }
        context.globalAlpha = 1;
        context.shadowBlur = 0;
      } else if (effect.kind === 'heal') {
        const point = at(eased);
        const s = unit * 0.32 * (1 + 0.2 * Math.sin(p * 20));
        context.shadowColor = THEME.good;
        context.shadowBlur = unit * 0.6;
        context.fillStyle = THEME.good;
        context.fillRect(point.x - s, point.y - s * 0.3, s * 2, s * 0.6);
        context.fillRect(point.x - s * 0.3, point.y - s, s * 0.6, s * 2);
        context.shadowBlur = 0;
      }
    }
  }

  // ---------- 내 보드 위 ----------
  drawBoard(painter, board) {
    const { context, unit } = painter;
    const view = this.view;
    const variant = this.variant;
    if (!view) return;
    const t = variant.raidTime;
    const time = painter.time;
    const attack = view.attack;
    const mine = attack && ROW_ATTACKS.includes(attack.kind) && (attack.kind === 'all' || attack.target === variant.me);
    // 올라올 줄 미리 보기: 아래쪽 빗금 띠 (가까울수록 빨리 깜빡)
    let rows = 0;
    let urgency = 0;
    if (mine && variant.down <= 0) {
      rows = attack.rows;
      urgency = 1 - clamp((attack.at - t) / RAID.WARN_SECONDS, 0, 1);
    } else if (view.charge && variant.down <= 0) {
      rows = RAID.CHARGE_FAIL_ROWS;
      urgency = 0.15;
    }
    if (rows > 0) {
      const height = rows * unit;
      const y = board.y + board.height - height;
      const blink = 0.5 + 0.5 * Math.sin(time * (4 + urgency * 16));
      context.save();
      context.beginPath();
      context.rect(board.x, y, board.width, height);
      context.clip();
      context.fillStyle = withAlpha(THEME.danger, 0.12 + 0.2 * urgency * blink);
      context.fillRect(board.x, y, board.width, height);
      context.strokeStyle = withAlpha(THEME.danger, 0.35 + 0.45 * urgency * blink);
      context.lineWidth = unit * 0.12;
      const step = unit * 0.6;
      const shift = (time * unit * 1.5) % step;
      for (let x = board.x - height; x < board.x + board.width + height; x += step) {
        context.beginPath();
        context.moveTo(x + shift, y + height);
        context.lineTo(x + shift + height, y);
        context.stroke();
      }
      context.restore();
      context.fillStyle = withAlpha(THEME.danger, 0.6 + 0.4 * blink);
      context.fillRect(board.x, y - 2, board.width, 3);
      // 위로 밀려 올라온다는 화살표
      for (let i = 0; i < 3; i++) {
        const x = board.x + board.width * (0.2 + i * 0.3);
        const lift = ((time * 1.5 + i * 0.3) % 1) * unit * 0.6;
        context.beginPath();
        context.moveTo(x - unit * 0.3, y - unit * 0.2 - lift);
        context.lineTo(x, y - unit * 0.55 - lift);
        context.lineTo(x + unit * 0.3, y - unit * 0.2 - lift);
        context.stroke();
      }
      painter.text(`+${rows}`, board.x + board.width - unit * 0.3, y - unit * 0.3, { size: 0.8, display: true, align: 'right', color: THEME.danger, glow: THEME.danger });
    }
    // 나를 노리면 보드에 조준선
    if (attack && attack.kind === 'target' && attack.target === variant.me && variant.down <= 0) {
      const lock = 1 - clamp((attack.at - t) / RAID.WARN_SECONDS, 0, 1);
      this.reticle(context, board.x + board.width / 2, board.y + board.height * 0.55, board.width * (0.55 - lock * 0.2), time, unit);
    }
    // 도움 받음: 아래 줄이 초록으로 번쩍
    if (this.helpFlash > 0) {
      context.fillStyle = withAlpha(THEME.good, this.helpFlash * 0.6);
      context.fillRect(board.x, board.y + board.height - unit * 1.5, board.width, unit * 1.5);
    }
    // 쓰러짐: 어둡게 + 일어나기 고리
    if (variant.down > 0) {
      context.fillStyle = 'rgba(6,9,13,0.72)';
      context.fillRect(board.x, board.y, board.width, board.height);
      const cx = board.x + board.width / 2;
      const cy = board.y + board.height * 0.42;
      const progress = 1 - variant.down / RAID.DOWN_SECONDS;
      context.lineWidth = unit * 0.35;
      context.strokeStyle = 'rgba(255,255,255,0.12)';
      context.beginPath();
      context.arc(cx, cy, unit * 2.2, 0, Math.PI * 2);
      context.stroke();
      context.strokeStyle = THEME.good;
      context.beginPath();
      context.arc(cx, cy, unit * 2.2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      context.stroke();
      painter.text(`${Math.ceil(variant.down)}`, cx, cy + unit * 0.55, { size: 1.6, display: true, align: 'center', color: THEME.text });
      // 팀이 밟아 주면 초록 화살표가 올라간다
      if ((view.teamRatio || 0) > 0.5 && variant.teammates().length) {
        for (let i = 0; i < 3; i++) {
          const lift = ((time * 1.2 + i / 3) % 1);
          context.globalAlpha = 1 - lift;
          context.fillStyle = THEME.good;
          const y = cy + unit * 2.2 - lift * unit * 4.4;
          context.beginPath();
          context.moveTo(cx + unit * 3.0, y);
          context.lineTo(cx + unit * 3.4, y + unit * 0.4);
          context.lineTo(cx + unit * 2.6, y + unit * 0.4);
          context.fill();
        }
        context.globalAlpha = 1;
      }
    }
    this.drawHazards(painter, board); // 빗금·어둡게 위에 (폭탄·운석은 늘 보여야 한다)
  }

  // 폭탄 칸, 떨어지는 운석, 폭발
  drawHazards(painter, board) {
    const { context, unit } = painter;
    const hazards = this.variant.hazards;
    const engine = this.variant.game.engine;
    const time = painter.time;
    const cellX = (column) => board.x + (column + 0.5) * unit;
    const cellY = (row) => board.y + (row + 0.5) * unit; // 보드는 숨은 줄까지 그린다
    // 폭탄: 둥근 폭탄 + 깜빡이는 불 + 남은 시간 고리 (끝이 가까울수록 빨리)
    if (hazards.bombLeft !== null) {
      const left = clamp(hazards.bombLeft / hazards.bombTotal, 0, 1);
      const blink = Math.sin(time * (6 + (1 - left) * 30)) > 0;
      engine.grid.forEach((cells, row) => cells.forEach((cell, column) => {
        if (cell !== BOMB || row < HIDDEN_ROWS) return;
        const x = cellX(column);
        const y = cellY(row);
        const r = unit * 0.3;
        const halo = context.createRadialGradient(x, y, 0, x, y, unit * 0.9);
        halo.addColorStop(0, withAlpha('#ff3b2f', blink ? 0.45 : 0.2));
        halo.addColorStop(1, withAlpha('#ff3b2f', 0));
        // 칸 바탕을 붉게 (방해 칸과 헷갈리지 않게)
        context.fillStyle = blink ? '#c0301f' : '#7a1d16';
        context.fillRect(x - unit / 2 + 1, y - unit / 2 + 1, unit - 2, unit - 2);
        context.fillStyle = halo;
        context.fillRect(x - unit, y - unit, unit * 2, unit * 2);
        context.fillStyle = '#1a1d24';
        context.beginPath();
        context.arc(x, y + unit * 0.04, r, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = 'rgba(255,255,255,0.25)';
        context.beginPath();
        context.arc(x - r * 0.35, y - r * 0.3, r * 0.28, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = blink ? '#ff3b2f' : '#6a1a14';
        context.shadowColor = '#ff3b2f';
        context.shadowBlur = blink ? unit * 0.6 : 0;
        context.beginPath();
        context.arc(x, y + unit * 0.04, r * 0.42, 0, Math.PI * 2);
        context.fill();
        context.shadowBlur = 0;
        context.strokeStyle = left < 0.3 ? '#ff3b2f' : '#ffb020';
        context.lineWidth = Math.max(2, unit * 0.09);
        context.beginPath();
        context.arc(x, y + unit * 0.04, r + unit * 0.08, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left);
        context.stroke();
      }));
    }
    // 운석: 그 칸에 붉은 띠 (닿을 자리까지), 하늘에서 불꼬리를 달고 떨어진다
    for (const meteor of hazards.meteors) {
      const p = clamp(1 - meteor.left / meteor.total, 0, 1);
      // 멈출 자리 (쌓인 블록 한 칸 위). 너무 높아 타 버릴 운석은 맨 위에서 사라진다
      const stop = meteorRow(engine.grid, meteor.column);
      const landY = board.y + ((stop ?? HIDDEN_ROWS) + 0.5) * unit;
      const x = cellX(meteor.column);
      const pulse = 0.5 + 0.5 * Math.sin(time * 10 + meteor.column);
      context.fillStyle = withAlpha(THEME.danger, 0.08 + 0.14 * p * pulse);
      context.fillRect(x - unit * 0.5, board.y, unit, Math.max(0, landY + unit * 0.5 - board.y));
      context.fillStyle = withAlpha(THEME.danger, 0.5 + 0.5 * pulse);
      context.fillRect(x - unit * 0.5, landY + unit * 0.5 - 2, unit, 3);
      const startY = board.y - unit * 7;
      const y = startY + (landY - startY) * p * p;
      const r = unit * (0.42 + 0.1 * p);
      const trail = context.createLinearGradient(x, y - unit * 3, x, y);
      trail.addColorStop(0, 'rgba(255,120,40,0)');
      trail.addColorStop(1, 'rgba(255,200,90,0.85)');
      context.fillStyle = trail;
      context.beginPath();
      context.moveTo(x - r * 0.8, y);
      context.lineTo(x, y - unit * 3);
      context.lineTo(x + r * 0.8, y);
      context.fill();
      context.save();
      context.translate(x, y);
      context.rotate(time * 3 + meteor.column);
      context.fillStyle = '#7a5a46';
      context.strokeStyle = '#ffb347';
      context.lineWidth = 1.5;
      context.shadowColor = '#ff8a3d';
      context.shadowBlur = unit * 0.7;
      context.beginPath();
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2;
        const rr = r * (0.8 + 0.25 * Math.sin(k * 2.7 + meteor.column));
        if (k === 0) context.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else context.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      context.closePath();
      context.fill();
      context.stroke();
      context.restore();
      context.shadowBlur = 0;
    }
    // 폭발: 빛 + 퍼지는 고리
    const now = this.now;
    this.blasts = this.blasts.filter((blast) => now - blast.at < 0.6);
    for (const blast of this.blasts) {
      const age = (now - blast.at) / 0.6;
      const x = cellX(blast.column);
      let y;
      if (blast.row !== undefined) y = cellY(blast.row);
      else {
        const startY = board.y - unit * 7;
        const stop = meteorRow(engine.grid, blast.column);
        const landY = board.y + ((stop ?? HIDDEN_ROWS) + 0.5) * unit;
        y = startY + (landY - startY) * blast.progress * blast.progress;
      }
      const r = unit * blast.size * (0.4 + age);
      const glow = context.createRadialGradient(x, y, 0, x, y, r);
      glow.addColorStop(0, withAlpha('#ffffff', 0.9 * (1 - age)));
      glow.addColorStop(0.4, withAlpha(blast.color, 0.7 * (1 - age)));
      glow.addColorStop(1, withAlpha(blast.color, 0));
      context.fillStyle = glow;
      context.beginPath();
      context.arc(x, y, r, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = withAlpha(blast.color, 1 - age);
      context.lineWidth = Math.max(2, unit * 0.12 * (1 - age));
      context.beginPath();
      context.arc(x, y, r * 1.1, 0, Math.PI * 2);
      context.stroke();
    }
  }

  reticle(context, x, y, radius, time, unit) {
    context.save();
    context.translate(x, y);
    context.rotate(time * 1.5);
    context.strokeStyle = withAlpha(THEME.danger, 0.8);
    context.lineWidth = Math.max(2, unit * 0.12);
    context.beginPath();
    context.arc(0, 0, radius, 0, Math.PI * 2);
    context.stroke();
    for (let i = 0; i < 4; i++) {
      context.rotate(Math.PI / 2);
      context.beginPath();
      context.moveTo(radius * 0.6, 0);
      context.lineTo(radius * 1.2, 0);
      context.stroke();
    }
    context.restore();
  }

  // ---------- 팀원 ----------
  // 팀원 한 명의 지금 상태 (나는 이 태블릿 값으로)
  memberState(member) {
    const variant = this.variant;
    const isMe = member.id === variant.me;
    const view = this.view;
    return {
      id: member.id, isMe, bot: !!member.bot, color: this.memberColor(member.id),
      ratio: isMe ? variant.game.rpm / variant.game.targetRpm : member.ratio || 0,
      stack: isMe ? variant.stackHeight() : member.stack || 0,
      junk: isMe ? variant.junkRows() : member.junk || 0,
      board: isMe ? null : member.board || null, // 팀원 보드 글자 (bot-player.js encodeBoard)
      downed: isMe ? variant.down > 0 : !!member.downed,
      stale: !member.bot && !member.connected && !isMe,
      targeted: view?.attack?.kind === 'target' && view.attack.target === member.id,
    };
  }

  // 나를 먼저, 그다음 들어온 순서
  team() {
    const me = this.variant.me;
    const members = this.variant.session.memberList();
    return [...members.filter((member) => member.id === me), ...members.filter((member) => member.id !== me)].map((member) => this.memberState(member));
  }

  // 바퀴 각도: 페달 속도만큼 돈다 (쓰러지거나 끊기면 멈춤)
  wheelAngle(painter, state) {
    const last = this.wheelTimes[state.id];
    const dt = last === undefined ? 0 : Math.min(0.05, Math.max(0, painter.time - last));
    this.wheelTimes[state.id] = painter.time;
    const spin = state.downed || state.stale ? 0 : clamp(state.ratio, 0, RAID.CADENCE_CAP);
    this.wheelAngles[state.id] = (this.wheelAngles[state.id] || 0) + spin * dt * 9;
    return this.wheelAngles[state.id];
  }

}
