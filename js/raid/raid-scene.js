// 레이드에서 날아가는 것들과 보드 위 그림 (js/variants/v6-raid.js 가 갖고, js/raid/hud/space.js 가 그린다).
// - 공격: 방해 블록이 주포에서 날아와 보드에 박힌다 (그때 방해 줄이 생긴다). 내 보드 아래에는 올라올 줄이 빗금으로 보인다.
// - 내 피해: 지운 줄이 블록 화살로 모선에게 날아간다. 팀원이 크게 때리면(줄 지우기) 그 보드에서도 날아간다.
//   페달은 화면이 레이저로 따로 그린다.
// - 충전 공격: 붉은 구슬이 커지고, 둘레 초록 고리(팀 페달)가 차면 터진다.
// - 보호막: 모선을 감싼 막을 칸으로 나눈다. 칸마다 누군가 줄을 지우면 깨진다 (깬 사람 색 점이 남는다).
// - 도움: 초록 + 가 보드와 보드 사이를 날아간다.
// 시각: 날아가는 것은 게임 시각(game.elapsed, 일시정지 중 멈춤), 숨쉬기 같은 움직임은 그림 시각(painter.time).
import { THEME, withAlpha } from '../draw.js';
import { RAID } from './boss.js';

export const MEMBER_COLORS = ['#22e5ff', '#ff5cd6', '#ffb020', '#b8ff3d', '#a66bff', '#ff8a3d', '#5ee6b0', '#3d7bff', '#ff7a7a', '#e8e8e8'];

const JUNK_COLOR = '#56616e';
const easeOut = (p) => 1 - (1 - Math.max(0, Math.min(1, p))) ** 3;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export class RaidScene {
  constructor(variant) {
    this.variant = variant;
    this.effects = [];     // 날아가는 것 { kind, from, to, start, duration, color, size, count, onArrive, hit }
    this.debris = [];      // 떨어지는 조각 (화면 좌표) { x, y, vx, vy, color, size, age, life }
    this.numbers = [];     // 보스 옆 피해 숫자 { amount, at, big }
    this.anchors = {};     // 이름 → { x, y } (그릴 때마다 새로)
    this.recoil = 0;
    this.flash = 0;
    this.helpFlash = 0;
    this.shownHp = null;   // 막대가 따라가는 체력 (부드럽게)
    this.trailHp = null;   // 흰 꼬리 (방금 깎인 만큼)
    this.throwAt = -10;    // 주먹을 내려친 게임 시각
    this.orbBurst = null;  // { at, ok, x, y }
    this.lastDamage = {};  // 팀원 피해 (크게 때리면 화살을 쏘려고)
    this.pendingSpark = {};
    this.sparkTimer = 0;
    this.lastDrawTime = null;
    this.lastPips = 0;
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
    this.numbers = this.numbers.filter((number) => now - number.at < 1.3);

    const view = this.view;
    if (!view) return;
    // 체력 막대는 흔들지 않고 부드럽게 따라간다. 흰 꼬리가 천천히 뒤따른다
    if (this.shownHp === null || view.hp > this.shownHp + view.maxHp * 0.05) this.shownHp = this.trailHp = view.hp;
    this.shownHp += (view.hp - this.shownHp) * Math.min(1, deltaSeconds * 6);
    this.trailHp = Math.max(this.shownHp, this.trailHp - view.maxHp * 0.08 * deltaSeconds);

    // 팀원이 0.3초 안에 크게 때리면 (줄 지우기) 그 보드에서 블록 화살
    const me = this.variant.me;
    for (const id of view.order) {
      const member = view.members[id];
      if (!member || id === me) continue;
      const before = this.lastDamage[id];
      this.lastDamage[id] = member.damage;
      if (before !== undefined && member.damage > before) this.pendingSpark[id] = (this.pendingSpark[id] || 0) + member.damage - before;
    }
    this.sparkTimer -= deltaSeconds;
    if (this.sparkTimer <= 0) {
      this.sparkTimer = 0.3;
      for (const [id, amount] of Object.entries(this.pendingSpark)) {
        if (amount >= 12) this.launch({ kind: 'bolt', from: `member:${id}`, to: 'boss', count: 4, colors: [this.memberColor(id), '#ffffff'], size: 0.8, duration: 0.6, arc: 0.25, hit: 0.4 });
      }
      this.pendingSpark = {};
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

  stepDebris(painter) {
    const dt = this.lastDrawTime === null ? 0 : Math.min(0.05, painter.time - this.lastDrawTime);
    this.lastDrawTime = painter.time;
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
    this.frameDt = this.stepDebris(painter);
    return this.frameDt;
  }

  // 날아가는 것, 조각, 내 피해 숫자 (보스 옆)
  drawFlying(painter, cell, { numbers = true, numberSize = 1 } = {}) {
    const { context, unit } = painter;
    this.drawEffects(painter);
    for (const piece of this.debris) {
      context.globalAlpha = 1 - piece.age / piece.life;
      context.fillStyle = piece.color;
      context.fillRect(piece.x - piece.size / 2, piece.y - piece.size / 2, piece.size, piece.size);
    }
    context.globalAlpha = 1;
    const boss = this.anchors.boss;
    if (!numbers || !boss) return;
    for (const number of this.numbers) {
      const age = this.now - number.at;
      context.globalAlpha = 1 - age / 1.3;
      painter.text(`-${Math.round(number.amount)}`, boss.x + cell * 3.5, boss.y - cell * 2 - age * unit * 1.2,
        { size: (number.big ? 1.0 : 0.7) * numberSize, display: true, align: 'center', color: THEME.good, glow: THEME.good });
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
      if (effect.kind === 'bolt' || effect.kind === 'junk') {
        // 블록 여러 개가 줄지어 날아간다
        for (let i = 0; i < effect.count; i++) {
          const q = clamp(eased - i * 0.06, 0, 1);
          if (q <= 0) continue;
          const point = at(q);
          const size = unit * (effect.kind === 'junk' ? 0.55 : 0.45) * effect.size;
          context.save();
          context.translate(point.x, point.y);
          context.rotate(q * (effect.kind === 'junk' ? 9 : 4) + i);
          if (effect.kind === 'bolt') {
            context.shadowColor = effect.colors[i % effect.colors.length];
            context.shadowBlur = unit * 0.5;
          }
          painter.block(-size / 2, -size / 2, size, effect.kind === 'junk' ? JUNK_COLOR : effect.colors[i % effect.colors.length]);
          context.restore();
        }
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
    const mine = attack && (attack.kind === 'all' || attack.target === variant.me);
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
      const progress = 1 - variant.down / variant.constructor.DOWN_SECONDS;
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
