// 레이드 화면 (우주): 모두의 보드가 우주선이다. 팀원 보드가 내 보드 양옆에 나란히 서고 (바닥을 맞춰 쌓인 높이 비교),
// 보드마다 선체(두 갈래 뱃머리, 뒤로 젖힌 날개)를 두르고, 꼬리에 엔진(불꽃 길이 = 그 사람 페달), 뱃머리 뿔에 포탑이 있어
// 머리 위 모선에 레이저를 쏜다 (굵기 = 페달).
// - 모선: 화면 위를 가로지르는 거대한 전함 (블록이 아니라 선체 그림). 체력이 줄면 그을음과 불꽃이 늘고,
//   쓰러뜨리면 폭발하며 두 동강 난다. 아래 주포가 공격 전에 달아오르고 (고리 = 남은 시간), 쏘면 반동과 섬광.
//   기절 = 심장이 초록, 창이 꺼지고 선체에 전기가 튄다. 폭주 = 테두리와 창이 빨갛게. 충전 공격 = 주포 아래 구슬.
//   보호막 = 선체를 감싼 막 (레이저가 막에 막혀 튄다).
// - 블록 공급: 공장 레일 대신 오른쪽 차원문에서 블록이 만들어져 견인 광선을 타고 투입구로 떠 온다 (규칙은 V3c 그대로).
// - 배경: 별이 위에서 아래로 흐른다. 페달을 빨리 밟을수록 빨라지고, 목표를 넘으면 가까운 별이 길게 늘어난다.
import { THEME, withAlpha, shade } from '../../draw.js';
import { RAID } from '../boss.js';
import { PieceSupply } from '../../variants/v3-supply.js';
import { ConveyorSupply, pieceShape } from '../../variants/v3c-conveyor.js';
import { RaidHud, clamp, ellipseHit } from './base.js';

// 선체 윤곽 (u = 가운데에서 반 너비 비율, v = 위에서 높이 비율)
const HULL = [[-1, 0.3], [-0.82, 0.05], [-0.3, 0], [0.3, 0], [0.82, 0.05], [1, 0.3], [0.7, 0.62], [0.3, 0.8], [0.12, 1], [-0.12, 1], [-0.3, 0.8], [-0.7, 0.62]];
const HULL_BOTTOM = [[-1, 0.3], [-0.7, 0.62], [-0.3, 0.8], [-0.12, 1], [0.12, 1], [0.3, 0.8], [0.7, 0.62], [1, 0.3]];
const GUN_U = -0.42; // 주포 자리 (블록 공급 광선과 겹치지 않게 왼쪽)
const ENGINE_COLOR = '#7fe8ff';

const JUNK_COLOR = '#56616e';
// 팀원마다 고정된 들쭉날쭉한 윗면 (실제 모양은 모른다: 높이만 정확하다)
const ragged = (seed, column) => ((seed * 31 + column * 17) % 7) < 4;
const hashOf = (text) => [...String(text)].reduce((sum, ch) => (sum * 33 + ch.charCodeAt(0)) % 9973, 7);

export class SpaceHud extends RaidHud {
  constructor(variant) {
    super(variant);
    this.scene.pedalSparks = false; // 페달은 레이저로 (팀원의 큰 피해만 화살로)
    let seed = 11;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    this.stars = Array.from({ length: 220 }, () => ({ x: random(), y: random(), depth: 0.15 + random() * 0.85, tint: random() }));
    // 체력이 줄면 하나씩 생기는 상처 (선체 안의 자리)
    this.scars = Array.from({ length: 14 }, () => ({ u: (random() - 0.5) * 1.5, v: 0.15 + random() * 0.5, size: 0.5 + random() * 0.6 }));
    this.turrets = [];
  }

  topStripCells() { return 1.0 + 3.6 + 3.4; }

  // ---------- 배경: 흐르는 별 ----------
  drawBackdrop(painter, { width, height, distance, rpm }) {
    const context = painter.context;
    const gradient = context.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, '#05070d');
    gradient.addColorStop(1, '#0a0f1c');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    const nebula = context.createRadialGradient(width * 0.15, height * 0.65, 0, width * 0.15, height * 0.65, width * 0.4);
    nebula.addColorStop(0, 'rgba(120,60,200,0.12)');
    nebula.addColorStop(1, 'rgba(120,60,200,0)');
    context.fillStyle = nebula;
    context.fillRect(0, 0, width, height);
    const warp = clamp(rpm / (this.game.targetRpm || 60), 0, RAID.CADENCE_CAP);
    for (const star of this.stars) {
      const y = ((star.y + distance * 0.0006 * star.depth) % 1) * height;
      const size = 0.6 + star.depth * 1.6;
      // 목표를 넘으면 가까운 별부터 늘어난다 (130% 에서 가장 길게)
      const streak = warp > 1 ? ((warp - 1) / (RAID.CADENCE_CAP - 1)) * star.depth ** 2 * painter.unit * 2.2 : 0;
      context.fillStyle = star.tint > 0.8 ? `rgba(160,220,255,${0.3 + star.depth * 0.6})` : `rgba(255,255,255,${0.25 + star.depth * 0.6})`;
      context.fillRect(star.x * width - size / 2, y - streak, size, size + streak);
    }
    return true;
  }

  // ---------- 화면 ----------
  drawHud(painter, layout) {
    const { unit } = painter;
    const board = layout.board;
    const scene = this.scene;
    scene.begin(painter, board);
    const halfWidth = Math.min(layout.width / 2 - unit * 0.3, unit * 17);
    const recoil = scene.recoil * unit * 0.25;
    // 모선은 화면 위로 삐져나갈 만큼 크다 (체력 막대가 그 위에 얹힌다)
    this.ship = { cx: board.x + board.width / 2, top: layout.strip.y - unit * 1.2 - recoil + Math.sin(painter.time * 1.1) * unit * 0.08, height: unit * 5.6, halfWidth };
    // 블록 공급 차원문 자리 (레이저가 피해 간다)
    const supply = this.conveyorStrip(layout.strip, unit);
    this.portal = { x: board.x + board.width / 2 + ConveyorSupply.FACTORY_X * unit, y: supply.y + supply.height * 0.45, r: unit * 1.35 };
    this.drawMothership(painter, board);

    // 팀원 보드 — drawMateCrew 가 엔진과 포탑을 달고 포탑 자리를 모은다
    this.turrets = [];
    this.drawMates(painter, layout);
    // 내 우주선의 포탑은 drawBoardFrame 이 (보드와 함께 흔들리며) 그렸다
    if (this.myTurret) this.turrets.push(this.myTurret);
    // 레이저
    if (!this.variant.result) for (const turret of this.turrets) this.drawTurretLaser(painter, turret);
    // 보호막, 충전 구슬
    const ship = this.ship;
    this.shieldShape = { center: { x: ship.cx, y: ship.top + ship.height * 0.5 }, rx: ship.halfWidth * 1.04, ry: ship.height * 0.78 };
    scene.drawShield(painter, this.shieldShape.center.x, this.shieldShape.center.y, unit * 0.6, { rx: this.shieldShape.rx, ry: this.shieldShape.ry });
    scene.drawOrb(painter, unit * 0.6);
    this.drawHold(painter, board.x - unit * 4.5, board.y, unit * 3.1, unit * 2.3);
  }

  // 선체 아래쪽 가장자리의 높이 (화면 y)
  hullBottomAt(x) {
    const { cx, top, height, halfWidth } = this.ship;
    const u = clamp((x - cx) / halfWidth, -1, 1);
    for (let i = 1; i < HULL_BOTTOM.length; i++) {
      const [u0, v0] = HULL_BOTTOM[i - 1];
      const [u1, v1] = HULL_BOTTOM[i];
      if (u <= u1) return top + height * (v0 + ((u - u0) / (u1 - u0)) * (v1 - v0));
    }
    return top + height * 0.3;
  }

  // ---------- 모선 ----------
  drawMothership(painter, board) {
    const { context, unit } = painter;
    const scene = this.scene;
    const view = this.view;
    const time = painter.time;
    const ship = this.ship;
    const at = (u, v) => ({ x: ship.cx + u * ship.halfWidth, y: ship.top + v * ship.height });
    scene.anchors.boss = at(0, 0.55);
    // 주포: 내 보드 쪽을 겨눈다
    const gunBase = { x: ship.cx + GUN_U * ship.halfWidth, y: this.hullBottomAt(ship.cx + GUN_U * ship.halfWidth) };
    const aim = Math.atan2(board.y + board.height * 0.6 - gunBase.y, board.x + board.width / 2 - gunBase.x);
    const since = scene.now - scene.throwAt;
    const kick = since >= 0 && since < 0.3 ? 1 - since / 0.3 : 0;
    const barrel = unit * (1.3 - kick * 0.5);
    const muzzle = { x: gunBase.x + Math.cos(aim) * barrel, y: gunBase.y + Math.sin(aim) * barrel };
    scene.anchors.fist = muzzle;
    scene.anchors.orb = { x: muzzle.x, y: muzzle.y + unit * 1.5 };

    // 쓰러뜨리면: 0.8초 동안 폭발, 0.6초부터 두 동강 나며 흩어진다
    if (this.variant.result === 'won' && this.wonAt === undefined) this.wonAt = time;
    const sinceWin = this.wonAt === undefined ? -1 : time - this.wonAt;
    if (sinceWin >= 0 && sinceWin < 0.8 && Math.random() < 0.5) {
      const spot = at((Math.random() - 0.5) * 1.8, 0.2 + Math.random() * 0.6);
      scene.burst(spot.x, spot.y, Math.random() < 0.5 ? '#ffb020' : '#ffffff', 6, 0.8);
    }
    const split = sinceWin < 0.6 ? 0 : clamp((sinceWin - 0.6) / 1.0, 0, 1);
    if (split >= 1) return;
    if (split > 0) {
      for (const side of [-1, 1]) {
        context.save();
        context.globalAlpha = 1 - split;
        context.beginPath();
        if (side < 0) context.rect(0, 0, ship.cx, ship.top + ship.height * 2);
        else context.rect(ship.cx, 0, ship.cx * 4, ship.top + ship.height * 2);
        context.clip();
        context.translate(side * split * unit * 3, split * split * unit * 4);
        context.translate(ship.cx, ship.top);
        context.rotate(side * split * 0.15);
        context.translate(-ship.cx, -ship.top);
        this.drawHull(painter, at, gunBase, aim, barrel);
        context.restore();
      }
      return;
    }
    this.drawHull(painter, at, gunBase, aim, barrel);

    // 공격 준비: 포구가 달아오른다 (고리 = 남은 시간, 작은 방해 블록 = 올 줄 수)
    const attack = view.attack;
    const t = this.variant.raidTime;
    if (attack && !view.charge) {
      const left = clamp((attack.at - t) / RAID.WARN_SECONDS, 0, 1);
      const radius = unit * (0.5 + (1 - left) * 0.8);
      const glow = context.createRadialGradient(muzzle.x, muzzle.y, 0, muzzle.x, muzzle.y, radius * 1.8);
      glow.addColorStop(0, 'rgba(255,255,255,0.95)');
      glow.addColorStop(0.3, withAlpha(THEME.danger, 0.85));
      glow.addColorStop(1, withAlpha(THEME.danger, 0));
      context.fillStyle = glow;
      context.beginPath();
      context.arc(muzzle.x, muzzle.y, radius * 1.8, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = THEME.danger;
      context.lineWidth = Math.max(2, unit * 0.12);
      context.beginPath();
      context.arc(muzzle.x, muzzle.y, radius * 1.3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left);
      context.stroke();
      for (let row = 0; row < attack.rows; row++) painter.block(muzzle.x - radius * 2.2 - row * unit * 0.45, muzzle.y - unit * 0.2, unit * 0.4, '#56616e');
    }
    if (kick > 0) {
      context.fillStyle = withAlpha('#ffffff', kick);
      context.beginPath();
      context.arc(muzzle.x, muzzle.y, unit * 1.1 * kick, 0, Math.PI * 2);
      context.fill();
    }
  }

  // 선체 그림 (at = 선체 좌표 → 화면)
  drawHull(painter, at, gunBase, aim, barrel) {
    const { context, unit } = painter;
    const scene = this.scene;
    const view = this.view;
    const time = painter.time;
    const ship = this.ship;
    const stunned = this.variant.raidTime < view.stunUntil;
    const fraction = clamp((scene.shownHp ?? view.hp) / view.maxHp, 0, 1);
    const coreColor = stunned ? THEME.good : view.charge ? THEME.danger : this.bossColor();
    const tilt = stunned ? Math.sin(time * 3) * 0.025 : 0;
    context.save();
    context.translate(ship.cx, ship.top + ship.height / 2);
    context.rotate(tilt);
    context.translate(-ship.cx, -(ship.top + ship.height / 2));
    // 위쪽 엔진 빛 (모선은 화면 밖 위쪽으로 추진)
    for (const u of [-0.6, -0.2, 0.2, 0.6]) {
      const p = at(u, 0.02);
      const glow = context.createRadialGradient(p.x, p.y, 0, p.x, p.y, unit * 1.2);
      glow.addColorStop(0, withAlpha(view.enraged ? THEME.danger : ENGINE_COLOR, 0.55));
      glow.addColorStop(1, withAlpha(ENGINE_COLOR, 0));
      context.fillStyle = glow;
      context.fillRect(p.x - unit * 1.2, p.y - unit * 1.2, unit * 2.4, unit * 2.4);
    }
    // 주포 (선체 뒤)
    context.save();
    context.translate(gunBase.x, gunBase.y);
    context.rotate(aim);
    context.fillStyle = '#4a5666';
    context.fillRect(0, -unit * 0.22, barrel, unit * 0.44);
    context.fillStyle = '#2a313b';
    context.fillRect(barrel - unit * 0.3, -unit * 0.28, unit * 0.3, unit * 0.56);
    context.restore();
    context.fillStyle = '#3a4554';
    context.beginPath();
    context.arc(gunBase.x, gunBase.y, unit * 0.55, 0, Math.PI);
    context.fill();
    // 선체
    const path = new Path2D();
    HULL.forEach(([u, v], index) => {
      const p = at(u, v);
      if (index) path.lineTo(p.x, p.y);
      else path.moveTo(p.x, p.y);
    });
    path.closePath();
    const body = context.createLinearGradient(0, ship.top, 0, ship.top + ship.height);
    body.addColorStop(0, '#3e4a5b');
    body.addColorStop(1, '#161c25');
    context.fillStyle = body;
    context.fill(path);
    if (view.enraged) {
      context.shadowColor = THEME.danger;
      context.shadowBlur = unit * (0.6 + 0.4 * Math.sin(time * 10));
    }
    context.strokeStyle = view.enraged ? withAlpha(THEME.danger, 0.9) : '#62758b';
    context.lineWidth = 1.5;
    context.stroke(path);
    context.shadowBlur = 0;
    context.save();
    context.clip(path);
    // 가운데 등줄기와 판 이음새
    context.fillStyle = 'rgba(255,255,255,0.05)';
    context.beginPath();
    [[-0.35, 0], [0.35, 0], [0.18, 0.95], [-0.18, 0.95]].forEach(([u, v], index) => {
      const p = at(u, v);
      if (index) context.lineTo(p.x, p.y);
      else context.moveTo(p.x, p.y);
    });
    context.fill();
    context.strokeStyle = 'rgba(255,255,255,0.07)';
    context.lineWidth = 1;
    for (const u of [-0.75, -0.55, 0.55, 0.75]) {
      const a = at(u, 0.05);
      const b = at(u * 0.85, 0.7);
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
    }
    // 창: 두 줄로 늘어선 불빛 (기절하면 깜빡이며 꺼짐, 폭주하면 빨강)
    const windowColor = view.enraged ? THEME.danger : '#ffc35c';
    for (const [v, span] of [[0.22, 0.78], [0.4, 0.6]]) {
      for (let u = -span; u <= span + 0.001; u += 0.08) {
        if (Math.abs(u) < 0.2 && v > 0.3) continue; // 심장 자리
        const lit = stunned ? Math.sin(time * 20 + u * 40) > 0.85 : Math.sin(u * 91 + v * 13) > -0.6;
        if (!lit) continue;
        const p = at(u, v);
        context.fillStyle = withAlpha(windowColor, 0.85);
        context.fillRect(p.x - unit * 0.1, p.y - unit * 0.05, unit * 0.2, unit * 0.1);
      }
    }
    // 상처: 체력이 줄수록 그을음과 깜빡이는 불이 늘어난다
    const scars = Math.round((1 - fraction) * this.scars.length);
    for (const scar of this.scars.slice(0, scars)) {
      const p = at(scar.u, scar.v);
      const r = unit * scar.size;
      const soot = context.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      soot.addColorStop(0, 'rgba(0,0,0,0.75)');
      soot.addColorStop(1, 'rgba(0,0,0,0)');
      context.fillStyle = soot;
      context.fillRect(p.x - r, p.y - r, r * 2, r * 2);
      const flicker = 0.5 + 0.5 * Math.sin(time * 17 + scar.u * 50);
      context.fillStyle = withAlpha('#ff8a3d', 0.4 + 0.5 * flicker);
      context.beginPath();
      context.arc(p.x, p.y, r * 0.18 * (0.7 + flicker * 0.5), 0, Math.PI * 2);
      context.fill();
    }
    // 맞으면 번쩍
    if (scene.flash > 0) {
      context.fillStyle = withAlpha('#ffffff', scene.flash * 0.35);
      context.fill(path);
    }
    context.restore();
    // 심장
    const core = at(0, 0.55);
    const pulse = 0.55 + 0.45 * Math.sin(time * (view.charge ? 14 : 4));
    const coreRadius = ship.height * 0.15;
    const glow = context.createRadialGradient(core.x, core.y, 0, core.x, core.y, coreRadius * 2.4);
    glow.addColorStop(0, '#ffffff');
    glow.addColorStop(0.35, withAlpha(coreColor, 0.9));
    glow.addColorStop(1, withAlpha(coreColor, 0));
    context.fillStyle = glow;
    context.globalAlpha = 0.6 + 0.4 * pulse;
    context.beginPath();
    context.arc(core.x, core.y, coreRadius * 2.4, 0, Math.PI * 2);
    context.fill();
    context.globalAlpha = 1;
    context.strokeStyle = '#62758b';
    context.lineWidth = 2;
    context.beginPath();
    context.arc(core.x, core.y, coreRadius, 0, Math.PI * 2);
    context.stroke();
    // 날개 끝 표시등
    for (const [u, color] of [[-1, THEME.danger], [1, THEME.good]]) {
      const p = at(u, 0.3);
      context.fillStyle = withAlpha(color, Math.sin(time * 3) > 0 ? 1 : 0.25);
      context.beginPath();
      context.arc(p.x, p.y, unit * 0.12, 0, Math.PI * 2);
      context.fill();
    }
    // 기절: 선체 위로 튀는 전기
    if (stunned) {
      context.strokeStyle = withAlpha(THEME.good, 0.9);
      context.lineWidth = 1.5;
      for (let i = 0; i < 3; i++) {
        const seed = Math.floor(time * 12) + i * 7;
        let p = at(((seed * 37) % 100) / 60 - 0.8, 0.15);
        context.beginPath();
        context.moveTo(p.x, p.y);
        for (let k = 0; k < 5; k++) {
          p = { x: p.x + (((seed * (k + 3)) % 9) - 4) * unit * 0.12, y: p.y + unit * 0.25 };
          context.lineTo(p.x, p.y);
        }
        context.stroke();
      }
    }
    context.restore();
  }

  // ---------- 우주선 선체 (보드 둘레) ----------
  // 보드 rect 를 감싼 선체 윤곽. k = 칸 크기, wall = 옆벽 두께.
  // 앞(위)은 두 갈래 뱃머리: 양쪽 위 모서리에서 뿔이 솟고, 그 사이가 블록이 들어오는 투입구.
  // 아래 절반 양옆에 뒤로 젖힌 짧은 날개, 꼬리는 좁아지며 엔진이 달린다
  hullPoints(rect, k, wall) {
    const { x, y, width: w, height: h } = rect;
    const L = x - wall;
    const R = x + w + wall;
    const B = y + h;
    const prong = 1.5 * k; // 뿔 높이
    const wing = 0.95 * k; // 날개가 옆벽 밖으로 나온 만큼
    const tipL = { x: x + 0.7 * k, y: y - prong };
    const tipR = { x: x + w - 0.7 * k, y: y - prong };
    return {
      points: [
        // 왼쪽 뿔: 옆벽에서 비스듬히 올라가 뾰족한 끝, 안쪽으로 내려와 투입구
        [L, y + 0.6 * k], [L + 0.15 * k, y - 0.4 * k], [tipL.x, tipL.y], [x + 1.6 * k, y - 0.5 * k], [x + 2.4 * k, y - 0.2 * k],
        [x + w - 2.4 * k, y - 0.2 * k], [x + w - 1.6 * k, y - 0.5 * k], [tipR.x, tipR.y], [R - 0.15 * k, y - 0.4 * k], [R, y + 0.6 * k],
        // 오른쪽 날개: 뒤로 젖혀 뻗었다가 꼬리 쪽으로 되돌아온다
        [R, B - 7.5 * k], [R + wing, B - 2.6 * k], [R + wing, B - 1.2 * k], [R + wing * 0.4, B - 1.2 * k], [R, B - 0.4 * k],
        // 꼬리: 좁아지는 엔진 묶음
        [x + w - 1.2 * k, B + 0.7 * k], [x + 1.2 * k, B + 0.7 * k],
        [L, B - 0.4 * k], [L - wing * 0.4, B - 1.2 * k], [L - wing, B - 1.2 * k], [L - wing, B - 2.6 * k], [L, B - 7.5 * k],
      ],
      prongs: [tipL, tipR],
      wings: [[[L, B - 7.5 * k], [L - wing, B - 2.6 * k]], [[R, B - 7.5 * k], [R + wing, B - 2.6 * k]]],
      stern: B + 0.7 * k,
      sternSpan: { x: x + 1.2 * k, width: w - 2.4 * k },
    };
  }

  // 선체: 어두운 금속 + 팀원 색 테두리 (위험하면 빨갛게 깜빡) + 날개 앞전 색 줄 + 뿔 끝 불빛
  drawShipHull(painter, rect, k, wall, color, { danger = false, pulse = 1, dim = false, lineWidth = 2 } = {}) {
    const context = painter.context;
    const hull = this.hullPoints(rect, k, wall);
    const path = new Path2D();
    hull.points.forEach(([x, y], index) => (index ? path.lineTo(x, y) : path.moveTo(x, y)));
    path.closePath();
    const metal = context.createLinearGradient(rect.x - wall, 0, rect.x + rect.width + wall, 0);
    metal.addColorStop(0, '#2e3845');
    metal.addColorStop(0.5, '#1a2029');
    metal.addColorStop(1, '#2e3845');
    context.fillStyle = metal;
    context.fill(path);
    const edge = dim ? THEME.quiet : color;
    // 날개 앞전: 팀원 색 줄
    context.strokeStyle = withAlpha(edge, 0.9);
    context.lineWidth = Math.max(2, k * 0.14);
    for (const [[x0, y0], [x1, y1]] of hull.wings) {
      context.beginPath();
      context.moveTo(x0, y0);
      context.lineTo(x1, y1);
      context.stroke();
    }
    context.strokeStyle = danger ? withAlpha(THEME.danger, pulse) : withAlpha(edge, 0.75);
    context.lineWidth = lineWidth;
    context.stroke(path);
    // 뿔 끝 불빛
    for (const tip of hull.prongs) {
      context.fillStyle = withAlpha(dim ? THEME.quiet : '#ffffff', 0.5 + 0.5 * Math.sin(painter.time * 3 + tip.x));
      context.beginPath();
      context.arc(tip.x, tip.y + k * 0.35, Math.max(1.5, k * 0.08), 0, Math.PI * 2);
      context.fill();
    }
    return hull;
  }

  // 내 보드: 선체 (옆벽이 두껍다: 오른쪽 벽 안에 페달 막대, 왼쪽 벽에 흐르는 불빛), 꼬리 엔진, 왼쪽 뿔의 포탑
  drawBoardFrame(painter, board, { danger, pulse }) {
    const { context, unit } = painter;
    const me = this.scene.team()[0];
    const down = this.variant.down > 0;
    const ratio = down ? 0 : clamp(this.game.rpm / this.game.targetRpm, 0, RAID.CADENCE_CAP);
    const wall = unit * 0.6;
    const hull = this.drawShipHull(painter, board, unit, wall, me.color, { danger, pulse });
    this.drawEngines(painter, { ...hull.sternSpan, width: hull.sternSpan.width, y: board.y }, hull.stern, ratio, me.color, 3);
    // 오른쪽 벽: 페달 막대
    this.drawPedalColumn(painter, { x: board.x + board.width + unit * 0.17, y: board.y + unit * 0.4, width: unit * 0.26, height: board.height - unit * 1.2 }, ratio);
    // 왼쪽 벽: 위로 흐르는 불빛 (페달만큼 빠르게)
    const step = unit * 1.2;
    const flow = (this.scene.wheelAngle(painter, { ...me, ratio, downed: down }) * unit * 0.4) % step;
    for (let y = board.y + board.height - unit * 0.8 - flow; y > board.y + unit * 0.4; y -= step) {
      context.fillStyle = withAlpha(me.color, down ? 0.15 : 0.55);
      context.fillRect(board.x - unit * 0.38, y, unit * 0.16, unit * 0.35);
    }
    this.myTurret = { state: { ...me, ratio, downed: down }, x: hull.prongs[0].x, y: hull.prongs[0].y + unit * 0.2, outward: 0, scale: 1 };
    this.drawTurret(painter, this.myTurret, unit * 0.4);
    return true;
  }

  // 선체 꼬리 아래 엔진: 노즐 count 개 (rect 너비에 고르게), bottom = 꼬리 끝 y
  drawEngines(painter, rect, bottom, ratio, color, count) {
    const { context, unit } = painter;
    const scale = Math.max(0.5, rect.width / (unit * 10));
    for (let i = 0; i < count; i++) {
      const x = rect.x + (rect.width * (i + 0.5)) / count;
      const half = unit * 0.32 * scale;
      context.fillStyle = '#2a313b';
      context.beginPath();
      context.moveTo(x - half, bottom + 1);
      context.lineTo(x + half, bottom + 1);
      context.lineTo(x + half * 0.7, bottom + half * 0.9);
      context.lineTo(x - half * 0.7, bottom + half * 0.9);
      context.fill();
      if (ratio < 0.05) continue;
      const length = unit * (0.3 + ratio * 1.2) * Math.max(0.6, scale) * (0.9 + 0.1 * Math.sin(painter.time * 25 + i));
      const top = bottom + half * 0.9;
      const hot = ratio >= 1 ? ENGINE_COLOR : color;
      const flame = context.createLinearGradient(0, top, 0, top + length);
      flame.addColorStop(0, '#ffffff');
      flame.addColorStop(0.3, hot);
      flame.addColorStop(1, withAlpha(hot, 0));
      context.fillStyle = flame;
      context.beginPath();
      context.moveTo(x - half * 0.6, top);
      context.lineTo(x, top + length);
      context.lineTo(x + half * 0.6, top);
      context.fill();
    }
  }

  // 포탑: 작은 돔과 위를 향한 포신
  drawTurret(painter, turret, size) {
    const context = painter.context;
    const state = turret.state;
    const color = state.downed || state.stale ? THEME.quiet : state.color;
    context.fillStyle = withAlpha(color, 0.9);
    context.fillRect(turret.x - size * 0.16, turret.y - size * 1.1, size * 0.32, size * 1.1);
    context.fillStyle = '#2a313b';
    context.beginPath();
    context.arc(turret.x, turret.y + size * 0.15, size * 0.55, Math.PI, 0);
    context.fill();
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.stroke();
    turret.tip = { x: turret.x, y: turret.y - size * 1.1 };
  }

  drawTurretLaser(painter, turret) {
    const view = this.view;
    const state = turret.state;
    const ratio = state.downed || state.stale ? 0 : clamp(state.ratio, 0, RAID.CADENCE_CAP);
    if (ratio < 0.15 || !turret.tip) return;
    const ship = this.ship;
    const from = turret.tip;
    let to;
    if (view.charge && this.scene.anchors.orb) to = this.scene.anchors.orb;
    else {
      let x = from.x + turret.outward * painter.unit * 2.5;
      // 오른쪽 팀원: 차원문 오른쪽으로 지나가게 더 바깥을 겨눈다
      const portal = this.portal;
      if (turret.outward > 0 && portal && from.y > portal.y) {
        const roughTop = this.hullBottomAt(x);
        const q = (from.y - portal.y) / Math.max(1, from.y - roughTop);
        x = Math.max(x, from.x + (portal.x + portal.r + painter.unit * 0.5 - from.x) / Math.max(0.2, q));
      }
      x = clamp(x, ship.cx - ship.halfWidth * 0.95, ship.cx + ship.halfWidth * 0.95);
      to = { x, y: this.hullBottomAt(x) - painter.unit * 0.15 };
    }
    const hit = view.shield && !view.charge && this.shieldShape ? ellipseHit(from, to, this.shieldShape.center, this.shieldShape) : null;
    // 충전 구슬로 모일 때 내 보드를 가로지르게 되면 (오른쪽 팀원) 위로 솟았다가 휘어 넘어간다
    const board = this.scene.boardRect;
    const crosses = view.charge && board && Math.sign(from.x - (board.x + board.width / 2)) !== Math.sign(to.x - (board.x + board.width / 2));
    const via = crosses ? { x: from.x, y: Math.min(to.y, this.ship.top + this.ship.height * 0.6) } : null;
    this.drawLaser(painter, from, hit || to, { ratio, color: state.color, scale: turret.scale, blocked: !!hit, via });
  }

  // 팀원 보드에: 아래 엔진, 위 가운데 포탑 (레이저는 바깥쪽 위로 비스듬히: 블록 공급 광선을 피한다)
  // ---------- 팀원 보드 (바닥을 맞춰 쌓인 높이를 바로 비교) ----------
  // 팀원 보드: 왼쪽·오른쪽 번갈아, 내 보드에서 바깥으로
  drawMates(painter, layout) {
    const { unit } = painter;
    const board = layout.board;
    const mates = this.scene.team().filter((state) => !state.isMe);
    const sides = [[], []];
    mates.forEach((state, index) => sides[index % 2].push(state));
    const perSide = Math.max(1, sides[0].length, sides[1].length);
    const spacing = SpaceHud.MATE_SPACING;
    const leftRoom = board.x - unit * spacing.left - unit * 0.5;
    const rightRoom = layout.width - (board.x + board.width + unit * spacing.right) - unit * 0.5;
    const room = Math.min(leftRoom, rightRoom);
    const gap = unit * spacing.gap;
    const mini = Math.min(unit * 0.52, (room / perSide - gap) / 10, (board.height - unit * 5.5) / 20);
    const width = mini * 10;
    const bottom = board.y + board.height;
    sides[0].forEach((state, index) => {
      const x = board.x - unit * spacing.left - (index + 1) * (width + gap) + gap;
      this.drawMate(painter, state, { x, y: bottom - mini * 20, width, height: mini * 20 }, mini, 1);
    });
    sides[1].forEach((state, index) => {
      const x = board.x + board.width + unit * spacing.right + index * (width + gap);
      this.drawMate(painter, state, { x, y: bottom - mini * 20, width, height: mini * 20 }, mini, -1);
    });
    // 외침: 오른쪽 위 빈 곳
    const shoutX = board.x + board.width + unit * spacing.right + Math.min(rightRoom, unit * 9) / 2;
    this.shoutAt = { x: shoutX, y: board.y + unit * 2 };
  }

  drawMate(painter, state, rect, mini, facing) {
    const { context, unit } = painter;
    const scene = this.scene;
    const view = this.view;
    const danger = state.stack >= 15 && !state.downed;
    const pulse = danger ? 0.5 + 0.5 * Math.sin(painter.time * 10) : 1;
    // 선체: 내 우주선과 같은 모양을 작게 (옆벽은 얇게)
    const k = rect.width / 10;
    this.drawShipHull(painter, rect, k, k * 0.3, state.color, { danger, pulse, dim: state.downed || state.stale, lineWidth: 1.5 });
    // 바탕
    context.fillStyle = THEME.boardBackground;
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    context.strokeStyle = 'rgba(255,255,255,0.04)';
    context.lineWidth = 1;
    for (let row = 1; row < 20; row += 1) {
      context.beginPath();
      context.moveTo(rect.x, rect.y + row * mini + 0.5);
      context.lineTo(rect.x + rect.width, rect.y + row * mini + 0.5);
      context.stroke();
    }
    // 쌓인 블록: 아래는 방해 줄(구멍 하나), 위는 팀원 색. 맨 윗줄은 들쭉날쭉
    const seed = hashOf(state.id);
    const stack = clamp(Math.round(state.stack), 0, 20);
    const junk = clamp(Math.round(state.junk), 0, stack);
    const blockColor = shade(state.color, -0.35);
    for (let level = 0; level < stack; level++) {
      const y = rect.y + rect.height - (level + 1) * mini;
      const isJunk = level < junk;
      const hole = (seed + level * 3) % 10;
      for (let column = 0; column < 10; column++) {
        if (isJunk && column === hole) continue;
        if (!isJunk && level === stack - 1 && !ragged(seed + level, column)) continue;
        painter.block(rect.x + column * mini, y, mini, isJunk ? JUNK_COLOR : blockColor);
      }
    }
    // 올라올 줄 (모두 공격 / 이 팀원을 노림 / 충전 실패 대비)
    const attack = view.attack;
    let rows = 0;
    if (attack && !state.downed && (attack.kind === 'all' || attack.target === state.id)) rows = attack.rows;
    else if (view.charge && !state.downed) rows = RAID.CHARGE_FAIL_ROWS;
    if (rows) {
      const urgency = attack ? 1 - clamp((attack.at - this.variant.raidTime) / RAID.WARN_SECONDS, 0, 1) : 0.15;
      const blink = 0.5 + 0.5 * Math.sin(painter.time * (4 + urgency * 16));
      const y = rect.y + rect.height - rows * mini;
      context.fillStyle = withAlpha(THEME.danger, 0.3 + 0.35 * urgency * blink);
      context.fillRect(rect.x, y, rect.width, rows * mini);
      context.fillStyle = withAlpha(THEME.danger, 0.7 + 0.3 * blink);
      context.fillRect(rect.x, y - 2, rect.width, 3);
      // 밀려 올라온다는 꺾쇠
      context.strokeStyle = THEME.danger;
      context.lineWidth = 2;
      for (const fx of [0.3, 0.7]) {
        const lift = ((painter.time * 1.5) % 1) * mini;
        context.beginPath();
        context.moveTo(rect.x + rect.width * fx - mini * 0.6, y - mini * 0.4 - lift);
        context.lineTo(rect.x + rect.width * fx, y - mini - lift);
        context.lineTo(rect.x + rect.width * fx + mini * 0.6, y - mini * 0.4 - lift);
        context.stroke();
      }
    }
    // 쓰러짐: 어둡게 + 별
    if (state.downed || state.stale) {
      context.fillStyle = 'rgba(6,9,13,0.7)';
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    if (state.downed) {
      for (let i = 0; i < 3; i++) {
        const a = painter.time * 4 + (i * Math.PI * 2) / 3;
        scene.star(context, rect.x + rect.width / 2 + Math.cos(a) * rect.width * 0.25, rect.y + rect.height * 0.45 + Math.sin(a) * mini, mini * 0.9, '#ffe14d');
      }
    }
    this.drawMateCrew(painter, state, rect, facing);
    scene.anchors[`member:${state.id}`] = { x: rect.x + rect.width / 2, y: rect.y + rect.height * 0.35 };
    if (state.targeted) scene.reticle(context, rect.x + rect.width / 2, rect.y + rect.height * 0.55, rect.width * 0.45, painter.time, unit);
  }

  // 팀원 우주선 부품: 꼬리 엔진, 바깥쪽 뿔 끝 포탑
  drawMateCrew(painter, state, rect, facing) {
    const k = rect.width / 10;
    const ratio = state.downed || state.stale ? 0 : clamp(state.ratio, 0, RAID.CADENCE_CAP);
    const hull = this.hullPoints(rect, k, k * 0.3);
    this.drawEngines(painter, { ...hull.sternSpan, y: rect.y }, hull.stern, ratio, state.color, 2);
    const prong = hull.prongs[facing > 0 ? 0 : 1];
    const turret = { state, x: prong.x, y: prong.y + k * 0.2, outward: -facing, scale: 0.55 };
    this.drawTurret(painter, turret, k * 0.75);
    this.turrets.push(turret);
  }

  // ---------- 블록 공급: 차원문 → 견인 광선 → 투입구 ----------
  drawSupply(painter, strip, board) {
    const { context, unit } = painter;
    const variant = this.variant;
    const engine = this.game.engine;
    const dropX = board.x + board.width / 2;
    const toX = (x) => dropX + x * unit;
    const pieceCell = unit * ConveyorSupply.PIECE_CELL;
    const mid = strip.y + strip.height * 0.45;
    const bandHalf = unit * 1.05;
    const left = toX(-1.6);
    const portalX = toX(ConveyorSupply.FACTORY_X);
    const running = variant.beltSpeed > 0.5;
    // 광선 띠
    const band = context.createLinearGradient(0, mid - bandHalf, 0, mid + bandHalf);
    band.addColorStop(0, withAlpha(THEME.accent, 0));
    band.addColorStop(0.5, withAlpha(THEME.accent, running ? 0.16 : 0.08));
    band.addColorStop(1, withAlpha(THEME.accent, 0));
    context.fillStyle = band;
    context.fillRect(left, mid - bandHalf, portalX - left, bandHalf * 2);
    context.fillStyle = withAlpha(THEME.accent, 0.25);
    context.fillRect(left, mid - bandHalf, portalX - left, 1);
    context.fillRect(left, mid + bandHalf, portalX - left, 1);
    // 흐르는 빛: 블록이 오는 방향(왼쪽)으로, 페달만큼 빠르게
    const gap = unit * 0.7;
    const shift = ((variant.chain * unit) % gap + gap) % gap;
    for (let x = portalX - shift, k = 0; x > left; x -= gap, k++) {
      context.fillStyle = withAlpha('#ffffff', running ? 0.55 : 0.2);
      context.fillRect(x, mid + Math.sin(k * 2.3) * bandHalf * 0.7, unit * 0.25, 1.5);
    }
    // 떠 오는 블록 (흔들림 = 살짝 기울기), 뒤에 은은한 빛
    variant.hangers.forEach((hanger, index) => {
      const type = engine.queue[index];
      if (!type) return;
      const shape = pieceShape(type);
      const x = toX(hanger.x);
      const halo = context.createRadialGradient(x, mid, 0, x, mid, unit * 1.6);
      halo.addColorStop(0, withAlpha(THEME.accent, 0.22));
      halo.addColorStop(1, withAlpha(THEME.accent, 0));
      context.fillStyle = halo;
      context.fillRect(x - unit * 1.6, mid - unit * 1.6, unit * 3.2, unit * 3.2);
      context.save();
      context.translate(x, mid);
      context.rotate(hanger.swing * 0.4 + Math.sin(painter.time * 2 + index) * 0.03);
      variant.drawPiece(painter, type, 0, -(shape.height * pieceCell) / 2, pieceCell, 1);
      context.restore();
    });
    // 차원문: 소용돌이 + 만드는 진행 고리 (가득이면 회색). 다음 블록이 안에서 생겨난다
    const full = variant.stock >= PieceSupply.STOCK_CAP;
    const radius = unit * 1.35;
    const swirl = context.createRadialGradient(portalX, mid, 0, portalX, mid, radius);
    swirl.addColorStop(0, withAlpha('#a66bff', full ? 0.15 : 0.45));
    swirl.addColorStop(0.7, withAlpha(THEME.accent, full ? 0.08 : 0.25));
    swirl.addColorStop(1, withAlpha(THEME.accent, 0));
    context.fillStyle = swirl;
    context.beginPath();
    context.arc(portalX, mid, radius, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = withAlpha('#a66bff', full ? 0.3 : 0.7);
    context.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const a = painter.time * (full ? 0.5 : 2.5) + (i * Math.PI * 2) / 3;
      context.beginPath();
      context.arc(portalX, mid, radius * (0.45 + i * 0.15), a, a + 1.6);
      context.stroke();
    }
    context.lineWidth = Math.max(3, unit * 0.14);
    context.strokeStyle = 'rgba(255,255,255,0.1)';
    context.beginPath();
    context.arc(portalX, mid, radius, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = full ? THEME.quiet : THEME.warn;
    context.beginPath();
    context.arc(portalX, mid, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (full ? 1 : variant.progress));
    context.stroke();
    if (variant.pressFlash > 0) {
      context.fillStyle = withAlpha('#ffffff', variant.pressFlash * 1.5);
      context.beginPath();
      context.arc(portalX, mid, radius, 0, Math.PI * 2);
      context.fill();
    }
    const buildType = engine.queue[variant.stock];
    if (buildType && !full) {
      const last = variant.hangers[variant.hangers.length - 1];
      const clearance = last ? clamp((ConveyorSupply.FACTORY_X - last.x) / 2.5, 0, 1) : 1;
      if (clearance > 0) variant.drawPiece(painter, buildType, portalX, mid, pieceCell * 0.8, variant.progress, true, clearance);
    }
    // 투입구: 보드 위 가운데 꺾쇠 (블록이 도착하면 라임색으로 깜빡)
    const ready = variant.frontArrived;
    const markY = strip.y + strip.height - unit * 0.35;
    context.strokeStyle = ready ? THEME.good : 'rgba(255,255,255,0.25)';
    context.globalAlpha = ready ? 0.6 + 0.4 * Math.sin(painter.time * 10) : 1;
    context.lineWidth = 2;
    for (const offset of [0, unit * 0.18]) {
      context.beginPath();
      context.moveTo(dropX - unit * 0.3, markY - unit * 0.2 + offset);
      context.lineTo(dropX, markY + offset);
      context.lineTo(dropX + unit * 0.3, markY - unit * 0.2 + offset);
      context.stroke();
    }
    context.globalAlpha = 1;
    // 투입구에서 보드로 내려가는 블록
    for (const drop of variant.drops) {
      const shape = pieceShape(drop.type);
      const fall = 0.5 * 60 * drop.time * drop.time * unit;
      variant.drawPiece(painter, drop.type, toX(drop.x), mid - (shape.height * pieceCell) / 2 + fall, pieceCell, 1 - drop.time / ConveyorSupply.DROP_SECONDS);
    }
  }

  drawTopStrip(painter, strip, board) {
    const { unit } = painter;
    if (!this.view || !this.ship) return;
    this.drawSupply(painter, this.conveyorStrip(strip, unit), board);
    // 위: 체력 막대 (모선 위), 시계
    const ship = this.ship;
    const left = Math.max(unit * 0.8, ship.cx - ship.halfWidth * 0.8);
    const right = Math.min(strip.width - unit * 0.8, ship.cx + ship.halfWidth * 0.8);
    const y = strip.y + unit * 0.2;
    const clockWidth = unit * 2.6;
    this.drawBossBar(painter, { x: left, y, width: right - left - clockWidth, height: unit * 0.45 });
    this.drawClock(painter, right, y + unit * 0.5, { size: 0.7 });
    this.drawLinkLost(painter, right - clockWidth - unit * 0.6, y + unit * 1.0);
    if (this.shoutAt) this.drawShout(painter, this.shoutAt.x, this.shoutAt.y, 0.9);
    this.scene.drawFlying(painter, unit * 0.6);
  }

  // 끝 장면: 작은 우주선 편대 ((x, y) = 바닥 가운데)
  drawFinishMember(painter, x, y, size, state, won) {
    const context = painter.context;
    const s = size * 0.9;
    const cy = y - s;
    const flame = s * (won ? 1.4 : 0.6) * (0.9 + 0.1 * Math.sin(painter.time * 25));
    const gradient = context.createLinearGradient(0, cy + s * 0.4, 0, cy + s * 0.4 + flame);
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(0.3, state.color);
    gradient.addColorStop(1, withAlpha(state.color, 0));
    context.fillStyle = gradient;
    context.beginPath();
    context.moveTo(x - s * 0.25, cy + s * 0.4);
    context.lineTo(x, cy + s * 0.4 + flame);
    context.lineTo(x + s * 0.25, cy + s * 0.4);
    context.fill();
    context.fillStyle = state.color;
    context.beginPath();
    context.moveTo(x, cy - s);
    context.lineTo(x + s * 0.75, cy + s * 0.6);
    context.lineTo(x, cy + s * 0.3);
    context.lineTo(x - s * 0.75, cy + s * 0.6);
    context.closePath();
    context.fill();
    context.fillStyle = '#e8f6ff';
    context.beginPath();
    context.ellipse(x, cy - s * 0.1, s * 0.14, s * 0.3, 0, 0, Math.PI * 2);
    context.fill();
  }
}

SpaceHud.MATE_SPACING = { left: 2.4, right: 2.4, gap: 1.5 }; // 내 보드와 팀원 보드 사이, 팀원 보드끼리 (칸)
