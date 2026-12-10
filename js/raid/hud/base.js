// 레이드 화면의 바탕 (js/raid/hud/space.js 가 상속한다): 외침, 시계, 연결 끊김, 보관 칸, 체력 막대, 페달 막대, 레이저, 끝 장면.
// 원칙: 설명 글, 알림 피드, 점수·줄·기록 표, 라벨을 모두 뺀다. 보이는 글은 시계와 짧은 외침(한두 낱말)뿐.
// - 외침: 단계, 충전(밟아!), 기절, 보호막, 깨짐, 폭주, 네 줄, T-스핀. 보스 공격·도움·팀원 소식은 그림으로만 (raid-scene.js).
import { THEME, PIECE_COLORS, withAlpha } from '../../draw.js';
import { RAID } from '../boss.js';

const easeOut = (p) => 1 - (1 - Math.max(0, Math.min(1, p))) ** 3;
export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const GOLD = '#ffd23d';

// from → to 선분이 타원(center, { rx, ry })에 처음 닿는 점. 안쪽에서 시작하거나 안 만나면 null
export function ellipseHit(from, to, center, { rx, ry }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const fx = (from.x - center.x) / rx;
  const fy = (from.y - center.y) / ry;
  const ex = dx / rx;
  const ey = dy / ry;
  const a = ex * ex + ey * ey;
  const b = 2 * (fx * ex + fy * ey);
  const c = fx * fx + fy * fy - 1;
  const disc = b * b - 4 * a * c;
  if (c < 0 || disc < 0) return null;
  const q = (-b - Math.sqrt(disc)) / (2 * a);
  if (q < 0 || q > 1) return null;
  return { x: from.x + dx * q, y: from.y + dy * q };
}

export class RaidHud {
  constructor(variant) {
    this.variant = variant;
    this.shoutNow = null; // { text, color, at, size }
  }

  get scene() { return this.variant.scene; }
  get view() { return this.variant.view; }
  get game() { return this.variant.game; }

  // 보드 위 띠에서 블록 공급 자리: 띠의 맨 아래 3.4칸
  conveyorStrip(strip, unit) {
    const height = unit * 3.4;
    return { ...strip, y: strip.y + strip.height - height, height };
  }

  // ---------- 외침 ----------
  react(entry) {
    switch (entry.type) {
      case 'phase': this.shout(`${entry.phase}단계`, THEME.warn); break;
      case 'charge-start': this.shout('밟아!', THEME.danger); break;
      case 'charge-result': if (entry.ok) this.shout('기절!', THEME.good); break;
      case 'shield-up': this.shout('보호막', THEME.accent); break;
      case 'shield-down': this.shout('깨짐!', THEME.accent); break;
      case 'enrage': this.shout('폭주!', THEME.danger); break;
      default: break;
    }
  }

  // 고장·폭탄·운석 (js/raid/hazards.js 의 events)
  reactHazard(event) {
    switch (event.type) {
      case 'jam': this.shout('고장! 밟아!', '#5cc8ff'); break;
      case 'unjam': this.shout('고쳤다!', THEME.good, 0.7); break;
      case 'bomb': this.shout('폭탄!', '#ff5a3c'); break;
      case 'defuse': this.shout('해체!', THEME.good, 0.9); break;
      case 'explode': this.shout('펑!', '#ff7a2f', 0.9); break;
      case 'meteor': this.shout('운석!', '#ffb347'); break;
      default: break;
    }
  }

  reactClear(event) {
    if (event.spin === 'full') this.shout('T-스핀!', PIECE_COLORS.T, 0.8);
    else if (event.count >= 4) this.shout('네 줄!', PIECE_COLORS.I, 0.8);
  }

  shout(text, color, size = 1) {
    // 더 큰 외침(보스 소식)이 떠 있으면 줄 지우기 외침이 덮지 않는다
    const current = this.shoutNow;
    if (current && size < current.size && this.scene.now - current.at < 0.8) return;
    this.shoutNow = { text, color, size, at: this.scene.now };
  }

  // 한 낱말을 비스듬한 판에 크게. (x, y) = 가운데
  drawShout(painter, x, y, scale = 1) {
    const shout = this.shoutNow;
    if (!shout) return;
    const age = this.scene.now - shout.at;
    const life = 1.5;
    if (age > life) {
      this.shoutNow = null;
      return;
    }
    const { context, unit } = painter;
    const pop = age < 0.12 ? 1.35 - (age / 0.12) * 0.35 : 1;
    const fade = Math.min(1, (life - age) / 0.35);
    const size = 1.5 * scale * shout.size * pop;
    context.save();
    context.globalAlpha = fade;
    context.font = `italic 700 ${Math.round(size * unit)}px "Chakra Petch", "Noto Sans KR", sans-serif`;
    const width = context.measureText(shout.text).width + unit * 1.4 * scale;
    const height = size * unit * 1.25;
    painter.slant(x - width / 2, y - height / 2, width, height, withAlpha(shout.color, 0.95), 0.2);
    painter.text(shout.text, x, y + size * unit * 0.36, { size, display: true, align: 'center', color: '#06090d' });
    context.restore();
  }

  // ---------- 작은 도우미 ----------
  remaining() { return Math.max(0, RAID.SECONDS - Math.max(0, this.variant.raidTime)); }

  drawClock(painter, x, y, { size = 0.8, align = 'right' } = {}) {
    const remaining = this.remaining();
    const text = `${Math.floor(remaining / 60)}:${String(Math.floor(remaining % 60)).padStart(2, '0')}`;
    const urgent = remaining < 30;
    painter.text(text, x, y, { size, hud: true, weight: 700, align, color: urgent ? THEME.danger : THEME.text, glow: urgent ? THEME.danger : null });
  }

  // 연결이 끊기면 깜빡이는 끊어진 고리 (글 없이)
  drawLinkLost(painter, x, y) {
    const session = this.variant.session;
    if (session.offline || session.connected) return;
    const { context, unit } = painter;
    const r = unit * 0.28;
    context.save();
    context.globalAlpha = 0.5 + 0.5 * Math.sin(painter.time * 8);
    context.strokeStyle = THEME.danger;
    context.lineWidth = Math.max(2, unit * 0.1);
    context.beginPath();
    context.arc(x - r * 0.9, y, r, Math.PI * 0.25, Math.PI * 1.75);
    context.stroke();
    context.beginPath();
    context.arc(x + r * 0.9, y, r, Math.PI * 1.25, Math.PI * 2.75);
    context.stroke();
    context.restore();
  }

  // 보관 블록: 라벨 없는 빈 칸 하나
  drawHold(painter, x, y, width, height) {
    const unit = painter.unit;
    const engine = this.game.engine;
    painter.chamfer(x, y, width, height, unit * 0.35, 'rgba(10,15,21,0.75)', 'rgba(255,255,255,0.1)', 1);
    if (engine.holdType) painter.piece(engine.holdType, x + width / 2, y + height / 2, Math.min(unit * 0.7, width / 5), engine.holdUsed ? 0.3 : 1);
  }

  // 보스 체력 막대 색 (기절 초록, 폭주 빨강, 단계마다)
  bossColor() {
    const view = this.view;
    if (this.variant.raidTime < view.stunUntil) return THEME.good;
    if (view.enraged) return THEME.danger;
    return view.phase === 3 ? '#ff5c8a' : view.phase === 2 ? THEME.warn : '#ff7a3d';
  }

  // 체력 막대 (흰 꼬리 + 색 막대 + 단계 경계 + 보호막 줄무늬 + 기절/보호막 배율)
  drawBossBar(painter, bar, { skew = 0, badge = true } = {}) {
    const { context, unit } = painter;
    const view = this.view;
    const scene = this.scene;
    const color = this.bossColor();
    const fraction = clamp((scene.shownHp ?? view.hp) / view.maxHp, 0, 1);
    const trail = clamp((scene.trailHp ?? view.hp) / view.maxHp, 0, 1);
    context.save();
    if (skew) {
      // 끝을 비스듬히 자른다
      const cut = bar.height * skew;
      context.beginPath();
      context.moveTo(bar.x + cut, bar.y);
      context.lineTo(bar.x + bar.width, bar.y);
      context.lineTo(bar.x + bar.width - cut, bar.y + bar.height);
      context.lineTo(bar.x, bar.y + bar.height);
      context.closePath();
      context.clip();
    }
    context.fillStyle = 'rgba(255,255,255,0.08)';
    context.fillRect(bar.x, bar.y, bar.width, bar.height);
    context.fillStyle = 'rgba(255,255,255,0.8)';
    context.fillRect(bar.x, bar.y, bar.width * trail, bar.height);
    const pulse = view.enraged ? 0.75 + 0.25 * Math.sin(painter.time * 10) : 1;
    context.fillStyle = withAlpha(color, pulse);
    context.fillRect(bar.x, bar.y, bar.width * fraction, bar.height);
    context.fillStyle = 'rgba(255,255,255,0.3)';
    context.fillRect(bar.x, bar.y, bar.width * fraction, bar.height * 0.25);
    if (view.shield) {
      context.beginPath();
      context.rect(bar.x, bar.y, bar.width * fraction, bar.height);
      context.clip();
      context.fillStyle = withAlpha(THEME.accent, 0.55);
      const step = Math.max(unit * 0.45, bar.height);
      for (let x = bar.x - bar.height + ((painter.time * 25) % step); x < bar.x + bar.width; x += step) {
        context.beginPath();
        context.moveTo(x, bar.y + bar.height);
        context.lineTo(x + step * 0.4, bar.y + bar.height);
        context.lineTo(x + step * 0.4 + bar.height, bar.y);
        context.lineTo(x + bar.height, bar.y);
        context.fill();
      }
    }
    context.restore();
    for (const mark of [RAID.PHASE2_AT, RAID.PHASE3_AT]) {
      context.fillStyle = 'rgba(255,255,255,0.85)';
      context.fillRect(bar.x + bar.width * mark - 1, bar.y - 2, 2, bar.height + 4);
    }
    if (!badge) return;
    const midY = bar.y + bar.height / 2;
    if (this.variant.raidTime < view.stunUntil) scene.badge(painter, bar.x + bar.width * fraction, midY, `×${RAID.STUN_MULTIPLIER}`, THEME.good);
    else if (view.shield) scene.badge(painter, bar.x + bar.width * fraction, midY, `×${RAID.SHIELD_LEAK}`, THEME.accent);
  }

  // 페달 막대 (세로). 목표 100% 눈금, 130% 이상은 더 세지 않는다 (꼭대기에서 빛난다)
  drawPedalColumn(painter, rect, ratio) {
    const { context, unit } = painter;
    const cap = RAID.CADENCE_CAP;
    const fill = clamp(ratio / cap, 0, 1);
    const color = ratio >= 0.9 ? THEME.good : ratio >= 0.6 ? THEME.warn : THEME.danger;
    context.fillStyle = 'rgba(255,255,255,0.06)';
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    const height = rect.height * fill;
    const gradient = context.createLinearGradient(0, rect.y + rect.height, 0, rect.y + rect.height - height);
    gradient.addColorStop(0, withAlpha(color, 0.5));
    gradient.addColorStop(1, color);
    context.fillStyle = gradient;
    context.fillRect(rect.x, rect.y + rect.height - height, rect.width, height);
    if (fill >= 1) {
      context.shadowColor = THEME.good;
      context.shadowBlur = unit * (0.6 + 0.3 * Math.sin(painter.time * 12));
      context.fillStyle = '#ffffff';
      context.fillRect(rect.x, rect.y, rect.width, 3);
      context.shadowBlur = 0;
    }
    const targetY = rect.y + rect.height * (1 - 1 / cap);
    context.fillStyle = THEME.text;
    context.fillRect(rect.x - 3, targetY - 1, rect.width + 6, 2);
  }

  // 빛줄기 (페달 레이저): 굵기 = ratio (130% 까지), 흘러가는 빛 알갱이, 끝에서 번쩍. 기절 중엔 금빛으로 굵게.
  // blocked = 보호막에 막힘 (끝이 보호막 색으로 튄다). via = 휘게 할 때 조절점 (없으면 곧게)
  drawLaser(painter, from, to, { ratio, color, scale = 1, blocked = false, via = null }) {
    const { context, unit } = painter;
    const stunned = this.variant.raidTime < this.view.stunUntil;
    const width = unit * (0.12 + 0.55 * ratio) * scale;
    const beamColor = stunned ? GOLD : color;
    const control = via || { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const pointAt = (q) => ({
      x: (1 - q) * (1 - q) * from.x + 2 * (1 - q) * q * control.x + q * q * to.x,
      y: (1 - q) * (1 - q) * from.y + 2 * (1 - q) * q * control.y + q * q * to.y,
    });
    context.save();
    context.lineCap = 'round';
    context.globalCompositeOperation = 'lighter';
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.quadraticCurveTo(control.x, control.y, to.x, to.y);
    context.strokeStyle = withAlpha(beamColor, 0.18 + 0.1 * Math.sin(painter.time * 20 + from.x));
    context.lineWidth = width * (stunned ? 3.2 : 2.4);
    context.stroke();
    context.strokeStyle = withAlpha(beamColor, 0.85);
    context.lineWidth = width;
    context.stroke();
    context.strokeStyle = 'rgba(255,255,255,0.8)';
    context.lineWidth = Math.max(1, width * 0.3);
    context.stroke();
    // 흘러가는 빛 알갱이 (길이는 대충: 곧은 거리 + 휜 만큼)
    const length = Math.hypot(control.x - from.x, control.y - from.y) + Math.hypot(to.x - control.x, to.y - control.y);
    const spacing = unit * 0.9;
    const flow = (painter.time * unit * (6 + ratio * 10)) % spacing;
    context.fillStyle = '#ffffff';
    for (let d = flow; d < length; d += spacing) {
      const p = pointAt(d / length);
      const s = width * 0.9;
      context.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    const splash = width * (blocked ? 1.6 : 2.2) * (0.8 + 0.2 * Math.sin(painter.time * 30));
    const glow = context.createRadialGradient(to.x, to.y, 0, to.x, to.y, splash * 1.6);
    glow.addColorStop(0, 'rgba(255,255,255,0.9)');
    glow.addColorStop(0.4, withAlpha(blocked ? THEME.accent : beamColor, 0.6));
    glow.addColorStop(1, withAlpha(blocked ? THEME.accent : beamColor, 0));
    context.fillStyle = glow;
    context.beginPath();
    context.arc(to.x, to.y, splash * 1.6, 0, Math.PI * 2);
    context.fill();
    context.restore();
    if (blocked && Math.random() < 0.25 * ratio) this.scene.burst(to.x, to.y, THEME.accent, 1, 0.4);
  }

  // ---------- 끝 장면: 큰 한 마디와 팀 ----------
  drawFinish(painter, screen, t) {
    const { context, unit } = painter;
    const won = this.variant.result === 'won';
    // 이기면 덜 어둡게: 보스가 무너지는 게 보이도록
    context.fillStyle = withAlpha(THEME.background, (won ? 0.5 : 0.85) * easeOut(t / 0.4));
    context.fillRect(screen.x, screen.y, screen.width, screen.height);
    const centerX = screen.x + screen.width / 2;
    const centerY = screen.y + screen.height * 0.4;
    const enter = easeOut(t / 0.5);
    const color = won ? THEME.good : THEME.warn;
    context.globalAlpha = enter;
    painter.text(won ? '토벌!' : '도망쳤다…', centerX, centerY, { size: 3.4 - enter * 0.4, display: true, align: 'center', color: THEME.text, glow: color });
    if (!won) {
      // 남은 체력만 막대로
      const hpLeft = this.variant.endInfo?.hpLeft ?? (this.view ? this.view.hp / this.view.maxHp : 0);
      const width = Math.min(screen.width * 0.5, unit * 16);
      painter.bar({ x: centerX - width / 2, y: centerY + unit * 1.2, width, height: unit * 0.4 }, hpLeft, THEME.danger);
    }
    // 함께한 팀: 우주선이 줄지어 들어온다 (drawFinishMember)
    const team = this.scene.team();
    const size = unit * 1.3;
    const step = size * 2.6;
    team.forEach((state, index) => {
      const appear = easeOut((t - 0.6 - index * 0.12) / 0.4);
      if (appear <= 0) return;
      const x = centerX + (index - (team.length - 1) / 2) * step + (1 - appear) * unit * 3;
      context.globalAlpha = appear;
      const y = centerY + unit * 5;
      if (state.isMe) {
        context.fillStyle = withAlpha(state.color, 0.25);
        context.beginPath();
        context.ellipse(x, y + unit * 0.1, size * 1.3, size * 0.25, 0, 0, Math.PI * 2);
        context.fill();
      }
      this.drawFinishMember(painter, x, y, size, { ...state, downed: false, stale: false, ratio: won ? 1 : 0.4 }, won);
    });
    context.globalAlpha = 1;
  }
}
