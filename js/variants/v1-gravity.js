// V1 페달 중력: 목표 속도로 밟으면 낙하 속도가 그대로, 느려지면 최대 3배까지 빨라진다.
import { Variant, clamp, approach } from './base.js';
import { THEME } from '../draw.js';

export class PedalGravity extends Variant {
  constructor(game) {
    super(game);
    this.penalty = 1; // 지금 낙하 속도 배율 (1 ~ MAX_PENALTY)
  }

  update(deltaSeconds) {
    const ratio = this.game.rpm / this.game.targetRpm;
    // 목표의 90% 이상이면 벌칙 없음, 0 RPM 이면 최대
    const shortfall = clamp((PedalGravity.FULL_SPEED_RATIO - ratio) / PedalGravity.FULL_SPEED_RATIO, 0, 1);
    const wanted = 1 + (PedalGravity.MAX_PENALTY - 1) * shortfall;
    this.penalty = approach(this.penalty, wanted, deltaSeconds, PedalGravity.RESPONSE_SECONDS);
  }

  gravityMultiplier() { return this.penalty; }
  frameWarmth() { return (this.penalty - 1) / (PedalGravity.MAX_PENALTY - 1); }

  statusText() {
    return this.penalty > 1.3 ? '페달을 밟아서 블록을 늦추세요!' : '';
  }

  drawPanel(painter, rect) {
    const unit = painter.unit;
    let cursorY = painter.panel(rect, '페달 속도');
    painter.gauge({ x: rect.x + unit * 0.5, y: cursorY + unit * 0.2, width: rect.width - unit, height: unit * 0.7 },
      this.game.rpm, this.game.targetRpm, { zone: [PedalGravity.FULL_SPEED_RATIO, 1.6] });
    cursorY += unit * 2.6;
    const warmth = this.frameWarmth();
    const color = warmth < 0.15 ? THEME.good : warmth < 0.5 ? THEME.warn : THEME.danger;
    painter.text('낙하 속도', rect.x + unit * 0.5, cursorY, { size: 0.5, color: THEME.quiet });
    painter.text(`×${this.penalty.toFixed(1)}`, rect.x + rect.width - unit * 0.5, cursorY + unit * 0.15,
      { size: 1.1, weight: 800, color, align: 'right' });
  }
}

PedalGravity.id = 'v1';
PedalGravity.title = 'V1 페달 중력';
PedalGravity.howTo = ['페달을 계속 밟으면 블록이 천천히 내려와요.', '멈추면 블록이 점점 빨라져요!'];
PedalGravity.MAX_PENALTY = 3;
PedalGravity.FULL_SPEED_RATIO = 0.9;
PedalGravity.RESPONSE_SECONDS = 0.8;
