// V6 레이드 화면: 글 대신 그림으로 보이게 한다 (js/variants/v6-raid.js 가 쓴다).
// - 보스: 블록으로 만든 고철 거인. 체력이 줄면 블록이 떨어져 나간다. 맞으면 움찔하고 번쩍인다.
// - 공격: 팔을 들어 주먹이 빨갛게 달아오른다 (주먹 둘레 고리 = 남은 시간). 내 보드 아래에는 올라올 줄이 빗금으로 보인다.
//   착탄하면 방해 블록이 주먹에서 날아와 보드에 박힌다 (그때 방해 줄이 생긴다).
// - 내 피해: 지운 줄이 블록 화살로, 페달은 작은 불꽃으로 보스에게 날아간다. 팀원 피해는 팀원 카드에서 날아간다.
// - 충전 공격: 보스가 붉은 구슬을 키운다. 모두의 페달 불꽃이 구슬로 날아가고, 구슬 둘레 초록 고리가 차면 구슬이 터진다.
// - 보호막: 보스를 감싼 방울. 칸마다 누군가 줄을 지우면 깨진다 (깬 사람 색 점이 남는다).
// - 도움: 초록 + 가 보드와 팀원 카드 사이를 날아간다.
// - 팀원: 카드마다 바퀴가 페달 속도만큼 돈다. 쓰러지면 멈춘다. 노림 받으면 조준선.
// 시각: 날아가는 것은 게임 시각(game.elapsed, 일시정지 중 멈춤), 숨쉬기 같은 움직임은 그림 시각(painter.time).
import { THEME, withAlpha, shade } from '../draw.js';
import { RAID, BOSS_NAME } from './boss.js';

export const MEMBER_COLORS = ['#22e5ff', '#ff5cd6', '#ffb020', '#b8ff3d', '#a66bff', '#ff8a3d', '#5ee6b0', '#3d7bff', '#ff7a7a', '#e8e8e8'];

// 보스 모양 (11 × 10 칸). H 머리, E 눈, S 어깨, B 몸, C 심장, L 다리, A/F 왼팔/주먹, R/K 오른팔/주먹 (오른팔은 움직인다)
const BOSS_MAP = [
  '....HHH....',
  '...HHHHH...',
  '...HEHEH...',
  '...HHHHH...',
  '.SSBBBBBSS.',
  'AA.BBCBB.RR',
  'A..BBBBB..R',
  'F..BBBBB..K',
  '...LL.LL...',
  '...LL.LL...',
];
const BOSS_COLORS = { H: '#8a96a3', E: '#1a2029', S: '#b5683a', B: '#6b7886', C: '#2a313b', L: '#4d5966', A: '#7d8995', F: '#9aa5b1', R: '#7d8995', K: '#9aa5b1' };
const JUNK_COLOR = '#56616e';
const easeOut = (p) => 1 - (1 - Math.max(0, Math.min(1, p))) ** 3;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const lerp = (a, b, p) => a + (b - a) * p;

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
    this.lastDamage = {};  // 팀원 피해 (불꽃을 쏘려고)
    this.pendingSpark = {};
    this.sparkTimer = 0;
    this.streamTimer = 0;
    this.wheels = {};      // 팀원 바퀴 각도
    this.lastDrawTime = null;
    this.hiddenCells = 0;
    this.lastPips = 0;
    // 체력이 줄 때 떨어질 블록 순서 (눈·심장은 남긴다)
    const cells = [];
    BOSS_MAP.forEach((row, y) => [...row].forEach((ch, x) => { if ('HSBLAF'.includes(ch)) cells.push(`${x},${y}`); }));
    let seed = 7;
    for (let i = cells.length - 1; i > 0; i--) {
      seed = (seed * 48271) % 2147483647;
      const j = seed % (i + 1);
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    this.dropOrder = cells;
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

    // 팀원이 넣은 피해 → 그 카드에서 불꽃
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
        if (amount < 1) continue;
        this.launch({ kind: 'spark', from: `member:${id}`, to: 'boss', color: this.memberColor(id), size: clamp(amount / 6, 0.5, 2.2), duration: 0.6, hit: amount > 15 ? 0.3 : 0.05 });
      }
      this.pendingSpark = {};
    }
    // 충전 공격 중: 페달 불꽃이 구슬로
    if (view.charge) {
      this.streamTimer -= deltaSeconds;
      if (this.streamTimer <= 0) {
        this.streamTimer = 0.15;
        const myRatio = this.variant.game.rpm / this.variant.game.targetRpm;
        if (myRatio > 0.3) this.launch({ kind: 'spark', from: 'board-top', to: 'orb', color: THEME.good, size: clamp(myRatio, 0.4, 1.4), duration: 0.45, arc: 0.15 });
        for (const id of view.order) {
          const member = view.members[id];
          if (id === me || !member || member.ratio < 0.3 || Math.random() > 0.5) continue;
          this.launch({ kind: 'spark', from: `member:${id}`, to: 'orb', color: THEME.good, size: clamp(member.ratio * 0.8, 0.3, 1.1), duration: 0.6, arc: 0.2 });
        }
      }
    }
  }

  // 보스가 주먹을 내려친다 (공격 착탄)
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
    return this.anchors[anchor] || this.anchors.panel || { x: 0, y: 0 };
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

  // 보드 위 띠: 체력 줄, 보스, 보호막, 구슬, 날아가는 것들
  drawStrip(painter, strip, board) {
    const unit = painter.unit;
    this.unit = unit;
    const view = this.view;
    if (!view) return;
    const dt = this.stepDebris(painter);
    const hudLeft = board.x - unit * 7.25;
    const hudRight = board.x + board.width + unit * 7.25;
    this.anchors['board-top'] = { x: board.x + board.width / 2, y: board.y };
    this.anchors['board-corner'] = { x: board.x + unit * 0.5, y: board.y };
    this.anchors['board-bottom'] = { x: board.x + board.width / 2, y: board.y + board.height };
    this.drawHpRow(painter, { x: hudLeft, y: strip.y + unit * 0.12, width: hudRight - hudLeft, height: unit * 1.2 });
    // 보스 자리: 왼쪽 패널 위 (컨베이어 왼쪽)
    const top = strip.y + unit * 1.45;
    const bottom = board.y - unit * 0.12;
    const cell = Math.min((bottom - top) / 10.3, unit * 0.58);
    const centerX = hudLeft + unit * 4.6;
    this.drawBoss(painter, centerX, bottom, cell, dt);
    this.drawShield(painter, centerX, bottom - cell * 5, cell);
    this.drawOrb(painter, cell);
    this.drawEffects(painter);
    // 조각
    const context = painter.context;
    for (const piece of this.debris) {
      context.globalAlpha = 1 - piece.age / piece.life;
      context.fillStyle = piece.color;
      context.fillRect(piece.x - piece.size / 2, piece.y - piece.size / 2, piece.size, piece.size);
    }
    context.globalAlpha = 1;
    // 내 피해 숫자 (보스 옆)
    const boss = this.anchors.boss;
    for (const number of this.numbers) {
      const age = this.now - number.at;
      context.globalAlpha = 1 - age / 1.3;
      painter.text(`-${Math.round(number.amount)}`, boss.x + cell * 3.5, boss.y - cell * 2 - age * unit * 1.2,
        { size: number.big ? 1.0 : 0.7, display: true, align: 'center', color: THEME.good, glow: THEME.good });
    }
    context.globalAlpha = 1;
  }

  drawHpRow(painter, rect) {
    const { context, unit } = painter;
    const view = this.view;
    const variant = this.variant;
    const t = variant.raidTime;
    const stunned = t < view.stunUntil;
    const fraction = clamp(this.shownHp / view.maxHp, 0, 1);
    const trail = clamp(this.trailHp / view.maxHp, 0, 1);
    const color = stunned ? THEME.good : view.enraged ? THEME.danger : view.phase === 3 ? '#ff5c8a' : view.phase === 2 ? THEME.warn : '#ff7a3d';
    painter.chamfer(rect.x, rect.y, rect.width, rect.height, unit * 0.35, THEME.panel, withAlpha(color, 0.6), 1.5);
    const midY = rect.y + rect.height / 2;
    painter.text(BOSS_NAME, rect.x + unit * 0.5, midY + unit * 0.2, { size: 0.55, weight: 900, color: THEME.text });
    // 단계: 마름모 세 개 (지난 단계만큼 켜짐). 폭주면 빨갛게 깜빡
    for (let phase = 1; phase <= 3; phase++) {
      const x = rect.x + unit * (3.4 + phase * 0.5);
      const lit = phase <= view.phase;
      context.fillStyle = view.enraged ? withAlpha(THEME.danger, 0.6 + 0.4 * Math.sin(painter.time * 10)) : lit ? color : 'rgba(255,255,255,0.12)';
      context.beginPath();
      context.moveTo(x, midY - unit * 0.22);
      context.lineTo(x + unit * 0.18, midY);
      context.lineTo(x, midY + unit * 0.22);
      context.lineTo(x - unit * 0.18, midY);
      context.fill();
    }
    // 오른쪽: 남은 시간, 연결
    const remaining = Math.max(0, RAID.SECONDS - Math.max(0, t));
    const right = rect.x + rect.width - unit * 0.5;
    painter.text(`${Math.floor(remaining / 60)}:${String(Math.floor(remaining % 60)).padStart(2, '0')}`, right, midY + unit * 0.24,
      { size: 0.65, hud: true, weight: 700, align: 'right', color: remaining < 30 ? THEME.danger : THEME.text });
    // 체력 막대: 흰 꼬리 + 색 막대 (흔들지 않는다)
    const bar = { x: rect.x + unit * 5.6, y: midY - unit * 0.24, width: right - unit * 2.2 - (rect.x + unit * 5.6), height: unit * 0.48 };
    context.fillStyle = 'rgba(255,255,255,0.07)';
    context.fillRect(bar.x, bar.y, bar.width, bar.height);
    context.fillStyle = 'rgba(255,255,255,0.75)';
    context.fillRect(bar.x, bar.y, bar.width * trail, bar.height);
    context.fillStyle = color;
    context.fillRect(bar.x, bar.y, bar.width * fraction, bar.height);
    context.fillStyle = 'rgba(255,255,255,0.3)';
    context.fillRect(bar.x, bar.y, bar.width * fraction, bar.height * 0.25);
    // 단계 경계
    for (const mark of [0.66, 0.33]) {
      context.fillStyle = 'rgba(255,255,255,0.85)';
      context.fillRect(bar.x + bar.width * mark - 1, bar.y - 3, 2, bar.height + 6);
    }
    if (view.shield) {
      // 보호막 줄무늬
      context.save();
      context.beginPath();
      context.rect(bar.x, bar.y, bar.width * fraction, bar.height);
      context.clip();
      context.fillStyle = withAlpha(THEME.accent, 0.55);
      const step = unit * 0.45;
      for (let x = bar.x - bar.height + ((painter.time * 25) % step); x < bar.x + bar.width; x += step) {
        context.beginPath();
        context.moveTo(x, bar.y + bar.height);
        context.lineTo(x + step * 0.4, bar.y + bar.height);
        context.lineTo(x + step * 0.4 + bar.height, bar.y);
        context.lineTo(x + bar.height, bar.y);
        context.fill();
      }
      context.restore();
    }
    painter.text(`${Math.ceil(fraction * 100)}%`, bar.x + bar.width - unit * 0.12, bar.y + bar.height - unit * 0.08,
      { size: 0.38, hud: true, weight: 700, align: 'right', color: fraction > 0.12 ? '#06090d' : THEME.text });
    if (stunned) this.badge(painter, bar.x + bar.width * fraction, midY, `×${RAID.STUN_MULTIPLIER}`, THEME.good);
    else if (view.shield) this.badge(painter, bar.x + bar.width * fraction, midY, `×${RAID.SHIELD_LEAK}`, THEME.accent);
  }

  badge(painter, x, y, text, color) {
    const unit = painter.unit;
    const pulse = 1 + 0.08 * Math.sin(painter.time * 8);
    painter.slant(x - unit * 0.7 * pulse, y - unit * 0.36 * pulse, unit * 1.4 * pulse, unit * 0.72 * pulse, color, 0.2);
    painter.text(text, x, y + unit * 0.2, { size: 0.5, display: true, align: 'center', color: '#06090d' });
  }

  // 오른팔 각도 (0 = 아래로). 음수 = 바깥·위로
  armAngle(time) {
    const view = this.view;
    const t = this.variant.raidTime;
    const since = this.now - this.throwAt;
    if (since < 0.35) return lerp(-2.5, 0.3, easeOut(since / 0.2)) * (since < 0.2 ? 1 : 1 - (since - 0.2) / 0.15);
    if (view.charge) return -2.0;
    if (view.attack) return -2.5 * easeOut((t - (view.attack.at - RAID.WARN_SECONDS)) / 0.5);
    return Math.sin(time * 1.6) * 0.06;
  }

  drawBoss(painter, centerX, bottom, cell, dt) {
    const { context, unit } = painter;
    const view = this.view;
    const t = this.variant.raidTime;
    const time = painter.time;
    const stunned = t < view.stunUntil;
    const fraction = clamp(this.shownHp / view.maxHp, 0, 1);
    const bob = stunned ? 0 : Math.sin(time * 2.2) * cell * 0.15;
    const sway = stunned ? Math.sin(time * 3) * cell * 0.25 : 0;
    const originX = centerX - cell * 5.5 - this.recoil * cell * 0.8 + sway;
    const originY = bottom - cell * 10 + bob + this.recoil * cell * 0.15;
    const cellAt = (x, y) => ({ x: originX + x * cell, y: originY + y * cell });
    const flash = this.flash;
    const tint = (color) => (flash > 0 ? shade(color, flash * 0.7) : color);

    // 뒤의 빛: 폭주 = 붉게 고동, 기절 = 초록
    const auraColor = view.enraged ? THEME.danger : stunned ? THEME.good : view.phase >= 2 ? THEME.warn : null;
    if (auraColor) {
      const radius = cell * (7 + Math.sin(time * (view.enraged ? 9 : 3)) * 0.6);
      const glow = context.createRadialGradient(centerX, originY + cell * 5, 0, centerX, originY + cell * 5, radius);
      glow.addColorStop(0, withAlpha(auraColor, 0.28));
      glow.addColorStop(1, withAlpha(auraColor, 0));
      context.fillStyle = glow;
      context.fillRect(centerX - radius, originY + cell * 5 - radius, radius * 2, radius * 2);
    }

    // 체력이 줄면 블록이 떨어져 나간다 (최대 절반)
    const hide = Math.floor(this.dropOrder.length * 0.5 * (1 - fraction));
    if (hide > this.hiddenCells) {
      for (const key of this.dropOrder.slice(this.hiddenCells, hide)) {
        const [x, y] = key.split(',').map(Number);
        const at = cellAt(x, y);
        this.debris.push({ x: at.x + cell / 2, y: at.y + cell / 2, vx: (Math.random() - 0.5) * unit * 4, vy: -unit * (1 + Math.random() * 2),
          color: BOSS_COLORS[BOSS_MAP[y][x]], size: cell * 0.9, age: 0, life: 1.2 });
      }
    }
    this.hiddenCells = hide;
    const hidden = new Set(this.dropOrder.slice(0, hide));

    BOSS_MAP.forEach((row, y) => [...row].forEach((ch, x) => {
      if (ch === '.' || ch === 'R' || ch === 'K' || hidden.has(`${x},${y}`)) return;
      const at = cellAt(x, y);
      if (ch === 'E') {
        painter.block(at.x, at.y, cell, BOSS_COLORS.E);
        this.drawEye(painter, at.x + cell / 2, at.y + cell / 2, cell, stunned, view.enraged);
      } else if (ch === 'C') {
        painter.block(at.x, at.y, cell, BOSS_COLORS.C);
        const coreColor = stunned ? THEME.good : view.charge ? THEME.danger : view.phase === 1 ? '#ff7a3d' : view.phase === 2 ? THEME.warn : '#ff5c8a';
        const pulse = 0.55 + 0.45 * Math.sin(time * (view.charge ? 14 : 4));
        context.shadowColor = coreColor;
        context.shadowBlur = cell * 1.2 * pulse;
        context.fillStyle = withAlpha(coreColor, 0.6 + 0.4 * pulse);
        context.fillRect(at.x + cell * 0.22, at.y + cell * 0.22, cell * 0.56, cell * 0.56);
        context.shadowBlur = 0;
      } else {
        painter.block(at.x, at.y, cell, tint(BOSS_COLORS[ch]));
      }
    }));
    this.anchors.boss = { x: originX + cell * 5.5, y: originY + cell * 5.5 };

    // 오른팔 (어깨를 축으로 돈다)
    const angle = this.armAngle(time);
    const pivot = { x: originX + cell * 9.5, y: originY + cell * 5 };
    context.save();
    context.translate(pivot.x, pivot.y);
    context.rotate(angle);
    for (const [x, y, ch] of [[9, 5, 'R'], [10, 5, 'R'], [10, 6, 'R'], [10, 7, 'K']]) {
      painter.block((x - 9.5) * cell, (y - 5) * cell, cell, tint(BOSS_COLORS[ch]));
    }
    context.restore();
    const local = { x: cell, y: cell * 2.5 };
    const fist = { x: pivot.x + local.x * Math.cos(angle) - local.y * Math.sin(angle), y: pivot.y + local.x * Math.sin(angle) + local.y * Math.cos(angle) };
    this.anchors.fist = fist;
    this.anchors.orb = { x: fist.x + cell * 2.4, y: fist.y - cell * 0.2 };

    // 공격 준비: 주먹이 달아오르고, 둘레 고리가 남은 시간만큼 줄어든다
    const attack = view.attack;
    if (attack && !view.charge) {
      const left = clamp((attack.at - t) / RAID.WARN_SECONDS, 0, 1);
      const heat = 1 - left;
      const radius = cell * (0.9 + heat * 1.2);
      const glow = context.createRadialGradient(fist.x, fist.y, 0, fist.x, fist.y, radius * 1.6);
      glow.addColorStop(0, withAlpha(THEME.danger, 0.85));
      glow.addColorStop(0.5, withAlpha(THEME.danger, 0.35 * (0.7 + 0.3 * Math.sin(time * 20))));
      glow.addColorStop(1, withAlpha(THEME.danger, 0));
      context.fillStyle = glow;
      context.fillRect(fist.x - radius * 1.6, fist.y - radius * 1.6, radius * 3.2, radius * 3.2);
      context.strokeStyle = THEME.danger;
      context.lineWidth = Math.max(2, cell * 0.18);
      context.beginPath();
      context.arc(fist.x, fist.y, radius * 1.15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left);
      context.stroke();
      // 몇 줄이 오는지: 주먹 옆 작은 방해 블록 더미
      for (let row = 0; row < attack.rows; row++) {
        painter.block(fist.x + radius * 1.4, fist.y - cell * 0.6 + row * cell * 0.55, cell * 0.55, JUNK_COLOR);
      }
    }

    // 기절: 머리 위에 도는 별, 폭주: 어깨에서 김
    if (stunned) {
      for (let i = 0; i < 3; i++) {
        const angleStar = time * 4 + (i * Math.PI * 2) / 3;
        this.star(context, originX + cell * 5.5 + Math.cos(angleStar) * cell * 2.2, originY - cell * 0.3 + Math.sin(angleStar) * cell * 0.6, cell * 0.45, '#ffe14d');
      }
    }
    if (view.enraged) {
      for (let i = 0; i < 6; i++) {
        const phase = (time * 1.2 + i / 6) % 1;
        const side = i % 2 ? 1 : -1;
        const x = originX + cell * (5.5 + side * 3.5) + side * phase * cell;
        const y = originY + cell * 4 - phase * cell * 3;
        context.fillStyle = `rgba(220,225,230,${0.35 * (1 - phase)})`;
        context.beginPath();
        context.arc(x, y, cell * (0.3 + phase * 0.6), 0, Math.PI * 2);
        context.fill();
      }
    }
    void dt;
  }

  drawEye(painter, x, y, cell, stunned, enraged) {
    const context = painter.context;
    if (stunned) {
      context.strokeStyle = THEME.good;
      context.lineWidth = Math.max(1.5, cell * 0.15);
      const r = cell * 0.25;
      context.beginPath();
      context.moveTo(x - r, y - r); context.lineTo(x + r, y + r);
      context.moveTo(x + r, y - r); context.lineTo(x - r, y + r);
      context.stroke();
      return;
    }
    const color = enraged ? THEME.danger : '#ffb020';
    context.shadowColor = color;
    context.shadowBlur = cell * 0.8;
    context.fillStyle = color;
    const blink = Math.sin(painter.time * 0.9) > 0.97 ? 0.15 : 1;
    context.fillRect(x - cell * 0.3, y - cell * 0.14 * blink, cell * 0.6, cell * 0.28 * blink);
    context.shadowBlur = 0;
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

  // 보호막: 보스를 감싼 방울을 칸으로 나눈다. 깨진 칸은 흐린 점선 + 깬 사람 색 점
  drawShield(painter, centerX, centerY, cell) {
    const view = this.view;
    const shield = view.shield;
    const broken = shield ? shield.by.length : 0;
    if (!shield) {
      this.lastPips = 0;
      return;
    }
    const { context, unit } = painter;
    const rx = cell * 7;
    const ry = cell * 5.6;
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
    // 깨는 방법 그림: 줄 하나가 번쩍 → 화살표 → 방울
    const iconX = centerX + rx + unit * 0.3;
    const iconY = centerY - unit * 0.2;
    const size = unit * 0.42;
    const sweep = (painter.time * 0.8) % 1;
    for (let i = 0; i < 4; i++) painter.block(iconX + i * size, iconY, size, sweep * 4 > i ? '#ffffff' : '#3d7bff');
    context.fillStyle = THEME.accent;
    context.beginPath();
    context.moveTo(iconX + size * 2, iconY - size * 0.2);
    context.lineTo(iconX + size * 1.4, iconY - size * 1.1);
    context.lineTo(iconX + size * 2.6, iconY - size * 1.1);
    context.fill();
    painter.text(`${need - broken}`, iconX + size * 2, iconY - size * 1.35, { size: 0.75, display: true, align: 'center', color: THEME.accent, glow: THEME.accent });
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
      if (effect.kind === 'spark') {
        const head = at(eased);
        const tail = at(Math.max(0, eased - 0.12));
        context.strokeStyle = withAlpha(effect.color, 0.6);
        context.lineWidth = unit * 0.12 * effect.size;
        context.beginPath();
        context.moveTo(tail.x, tail.y);
        context.lineTo(head.x, head.y);
        context.stroke();
        context.shadowColor = effect.color;
        context.shadowBlur = unit * 0.5;
        context.fillStyle = '#ffffff';
        const s = unit * 0.16 * effect.size;
        context.fillRect(head.x - s / 2, head.y - s / 2, s, s);
        context.shadowBlur = 0;
      } else if (effect.kind === 'bolt' || effect.kind === 'junk') {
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
      } else if (effect.kind === 'orb') {
        const point = at(eased);
        const glow = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, unit * 0.9);
        glow.addColorStop(0, 'rgba(255,240,240,0.95)');
        glow.addColorStop(0.5, withAlpha(THEME.danger, 0.8));
        glow.addColorStop(1, withAlpha(THEME.danger, 0));
        context.fillStyle = glow;
        context.beginPath();
        context.arc(point.x, point.y, unit * 0.9, 0, Math.PI * 2);
        context.fill();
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
      painter.text('쓰러짐', cx, cy + unit * 3.4, { size: 0.7, weight: 900, align: 'center', color: THEME.danger });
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

  // ---------- 오른쪽 팀 카드 ----------
  drawRoster(painter, rect, bottomSpace) {
    const { context, unit } = painter;
    const variant = this.variant;
    const view = this.view;
    const members = variant.session.memberList();
    const me = variant.me;
    const time = painter.time;
    const dt = this.rosterTime === undefined ? 0 : Math.min(0.05, time - this.rosterTime);
    this.rosterTime = time;
    const left = rect.x + unit * 0.4;
    const innerWidth = rect.width - unit * 0.8;
    let cursorY = painter.panel(rect, `팀  ${members.length}명`);
    const session = variant.session;
    const link = session.offline ? '연습' : session.connected ? `방 ${session.room}${session.rtt !== null ? ` · ${session.rtt}ms` : ''}` : '연결 끊김';
    painter.label(link, rect.x + rect.width - unit * 0.5, rect.y + unit * 0.85, { align: 'right', size: 0.32, color: session.offline || session.connected ? THEME.quiet : THEME.danger });
    this.anchors.panel = { x: rect.x + rect.width / 2, y: cursorY };
    const cardHeight = unit * 1.55;
    const gap = unit * 0.15;
    const fits = Math.max(1, Math.floor((rect.y + rect.height - bottomSpace - cursorY) / (cardHeight + gap)));
    const ordered = [...members.filter((member) => member.id === me), ...members.filter((member) => member.id !== me)];
    const shown = ordered.slice(0, ordered.length > fits ? fits - 1 : fits);
    for (const member of shown) {
      const isMe = member.id === me;
      const color = this.memberColor(member.id);
      const stale = !member.bot && !member.connected && !isMe;
      const ratio = isMe ? variant.game.rpm / variant.game.targetRpm : member.ratio;
      const stack = isMe ? variant.stackHeight() : member.stack;
      const downed = isMe ? variant.down > 0 : member.downed;
      const y = cursorY;
      context.fillStyle = isMe ? withAlpha(color, 0.14) : 'rgba(255,255,255,0.04)';
      context.fillRect(left, y, innerWidth, cardHeight);
      context.fillStyle = stale || downed ? THEME.quiet : color;
      context.fillRect(left, y, 3, cardHeight);
      // 바퀴: 페달 속도만큼 돈다
      const wheel = { x: left + unit * 0.7, y: y + cardHeight / 2 };
      const spin = downed || stale ? 0 : clamp(ratio, 0, RAID.CADENCE_CAP);
      this.wheels[member.id] = (this.wheels[member.id] || 0) + spin * dt * 9;
      const wheelColor = downed || stale ? THEME.quiet : ratio >= 0.9 ? THEME.good : ratio >= 0.6 ? THEME.warn : THEME.danger;
      context.strokeStyle = wheelColor;
      context.lineWidth = Math.max(2, unit * 0.1);
      context.beginPath();
      context.arc(wheel.x, wheel.y, unit * 0.45, 0, Math.PI * 2);
      context.stroke();
      context.lineWidth = Math.max(1.5, unit * 0.06);
      for (let i = 0; i < 3; i++) {
        const a = this.wheels[member.id] + (i * Math.PI) / 3;
        context.beginPath();
        context.moveTo(wheel.x - Math.cos(a) * unit * 0.42, wheel.y - Math.sin(a) * unit * 0.42);
        context.lineTo(wheel.x + Math.cos(a) * unit * 0.42, wheel.y + Math.sin(a) * unit * 0.42);
        context.stroke();
      }
      if (spin > 0.9) {
        // 빨리 돌면 바퀴 뒤에 속도선
        context.strokeStyle = withAlpha(wheelColor, 0.5);
        for (let i = -1; i <= 1; i++) {
          context.beginPath();
          context.moveTo(wheel.x - unit * 0.6, wheel.y + i * unit * 0.2);
          context.lineTo(wheel.x - unit * 0.6 - unit * 0.25 * spin, wheel.y + i * unit * 0.2);
          context.stroke();
        }
      }
      this.anchors[`member:${member.id}`] = wheel;
      // 이름
      const name = isMe ? '나' : member.label.replace(' (봇)', '');
      painter.text(name, left + unit * 1.35, y + unit * 0.68, { size: isMe ? 0.5 : 0.42, weight: 700, color: stale ? THEME.quiet : isMe ? color : THEME.text });
      if (member.bot) painter.label('봇', left + unit * 1.35, y + unit * 1.2, { size: 0.3 });
      if (downed) painter.text('쓰러짐', left + unit * 1.35 + (member.bot ? unit * 0.5 : 0), y + unit * 1.22, { size: 0.32, weight: 700, color: THEME.danger });
      if (stale) painter.text('끊김', left + unit * 1.35, y + unit * 1.22, { size: 0.32, weight: 700, color: THEME.quiet });
      // 쌓인 높이: 작은 세로 막대 (높으면 빨강)
      const columnX = left + innerWidth - unit * 0.45;
      const columnHeight = cardHeight - unit * 0.3;
      context.fillStyle = 'rgba(255,255,255,0.08)';
      context.fillRect(columnX, y + unit * 0.15, unit * 0.25, columnHeight);
      const filled = clamp(stack / 20, 0, 1) * columnHeight;
      context.fillStyle = stack >= 15 ? THEME.danger : stack >= 10 ? THEME.warn : 'rgba(190,200,212,0.7)';
      context.fillRect(columnX, y + unit * 0.15 + columnHeight - filled, unit * 0.25, filled);
      // 노림 받는 중
      if (view?.attack?.kind === 'target' && view.attack.target === member.id) {
        const blink = 0.5 + 0.5 * Math.sin(time * 12);
        context.strokeStyle = withAlpha(THEME.danger, 0.5 + 0.5 * blink);
        context.lineWidth = 2;
        context.strokeRect(left + 1, y + 1, innerWidth - 2, cardHeight - 2);
        this.reticle(context, wheel.x, wheel.y, unit * 0.65, time, unit);
      }
      cursorY += cardHeight + gap;
    }
    if (ordered.length > shown.length) {
      painter.label(`+${ordered.length - shown.length}명`, left, cursorY + unit * 0.35, { size: 0.36 });
      for (const member of ordered.slice(shown.length)) this.anchors[`member:${member.id}`] = { x: left + unit * 0.7, y: cursorY + unit * 0.2 };
    }
  }
}
