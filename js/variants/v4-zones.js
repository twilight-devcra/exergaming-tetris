// V4 인터벌 구간: 크루즈(목표 근처)와 스프린트(목표보다 조금 빠르게)가 번갈아 나온다.
// 구간 안에 있으면 줄 점수가 크루즈 ×2, 스프린트 ×3. 구간 밖에 몇 초 있으면 방해 줄이 하나 올라온다.
import { Variant } from './base.js';
import { THEME } from '../draw.js';

const PHASES = [
  { name: '크루즈', seconds: 25, zone: [0.85, 1.15], multiplier: 2, color: 'rgba(94,230,176,0.3)' },
  { name: '스프린트!', seconds: 15, zone: [1.15, 1.45], multiplier: 3, color: 'rgba(255,159,74,0.4)' },
];

export class IntervalZones extends Variant {
  constructor(game) {
    super(game);
    this.phaseIndex = 0;
    this.phaseTimer = PHASES[0].seconds;
    this.outSeconds = 0;   // 구간 밖에 있은 시간
    this.inZone = false;
  }

  get phase() { return PHASES[this.phaseIndex % PHASES.length]; }

  update(deltaSeconds) {
    this.phaseTimer -= deltaSeconds;
    if (this.phaseTimer <= 0) {
      this.phaseIndex++;
      this.phaseTimer += this.phase.seconds;
      this.outSeconds = 0;
    }
    const ratio = this.game.rpm / this.game.targetRpm;
    const [low, high] = this.phase.zone;
    this.inZone = ratio >= low && ratio <= high;
    if (this.inZone) {
      this.outSeconds = Math.max(0, this.outSeconds - deltaSeconds * 2);
    } else {
      this.outSeconds += deltaSeconds;
      if (this.outSeconds >= IntervalZones.GRACE_SECONDS) {
        this.game.engine.addGarbage(1);
        this.outSeconds = 0;
      }
    }
  }

  pointsMultiplier() { return this.inZone ? this.phase.multiplier : 1; }
  frameWarmth() { return this.inZone ? 0 : (this.outSeconds / IntervalZones.GRACE_SECONDS) * 0.8; }

  statusText() {
    if (this.phaseTimer <= 3) return `${Math.ceil(this.phaseTimer)}초 뒤 ${PHASES[(this.phaseIndex + 1) % PHASES.length].name}`;
    if (!this.inZone) return this.game.rpm / this.game.targetRpm < this.phase.zone[0] ? '더 빠르게!' : '조금 천천히!';
    return '';
  }

  drawPanel(painter, rect) {
    const unit = painter.unit;
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    let cursorY = painter.panel(rect, '인터벌');
    const phase = this.phase;
    painter.text(phase.name, left, cursorY + unit * 0.7, { size: 0.9, weight: 800, color: phase.multiplier === 3 ? THEME.warn : THEME.good });
    painter.text(`${Math.ceil(this.phaseTimer)}초`, left + innerWidth, cursorY + unit * 0.7, { size: 0.55, color: THEME.quiet, align: 'right' });
    cursorY += unit * 1.2;
    painter.bar({ x: left, y: cursorY, width: innerWidth, height: unit * 0.22 }, this.phaseTimer / phase.seconds, THEME.quiet);
    cursorY += unit * 0.7;
    painter.gauge({ x: left, y: cursorY, width: innerWidth, height: unit * 0.8 }, this.game.rpm, this.game.targetRpm,
      { zone: phase.zone, zoneColor: phase.color });
    cursorY += unit * 2.5;
    painter.text('점수 배율', left, cursorY, { size: 0.5, color: THEME.quiet });
    painter.text(this.inZone ? `×${phase.multiplier}` : '×1', left + innerWidth, cursorY + unit * 0.15,
      { size: 1.1, weight: 800, color: this.inZone ? THEME.good : THEME.quiet, align: 'right' });
    if (!this.inZone) {
      cursorY += unit * 0.7;
      painter.bar({ x: left, y: cursorY, width: innerWidth, height: unit * 0.25 },
        this.outSeconds / IntervalZones.GRACE_SECONDS, THEME.danger);
    }
  }
}

IntervalZones.id = 'v4';
IntervalZones.title = 'V4 인터벌 구간';
IntervalZones.howTo = ['초록 구간 안의 속도로 밟으면 점수가 2배, 스프린트는 3배!', '구간 밖에 오래 있으면 방해 줄이 올라와요.'];
IntervalZones.GRACE_SECONDS = 4;
