// V2 파워 미터: 페달로 에너지를 모아 도우미 세 가지에 쓴다. 가격은 늘 같다 (무작위 보상 없음).
import { Variant, clamp } from './base.js';
import { THEME } from '../draw.js';

const HELPERS = [
  { name: '느리게', cost: 30, key: '1' },
  { name: '바꾸기', cost: 45, key: '2' },
  { name: '한 줄 지우기', cost: 70, key: '3' },
];

export class PowerMeter extends Variant {
  constructor(game) {
    super(game);
    this.energy = 20;
    this.slowSeconds = 0;  // 느리게 남은 시간
    this.flash = [0, 0, 0]; // 도우미를 썼을 때(+) / 못 썼을 때(-) 깜빡임
  }

  update(deltaSeconds) {
    // 목표 속도에서 가장 빨리 찬다. 목표보다 빨라도 더 빨리 차지 않는다
    const ratio = clamp(this.game.rpm / this.game.targetRpm, 0, 1);
    this.energy = Math.min(PowerMeter.MAX_ENERGY, this.energy + ratio * PowerMeter.FILL_PER_SECOND * deltaSeconds);
    this.slowSeconds = Math.max(0, this.slowSeconds - deltaSeconds);
    this.flash = this.flash.map((value) => Math.sign(value) * Math.max(0, Math.abs(value) - deltaSeconds));
  }

  gravityMultiplier() { return this.slowSeconds > 0 ? PowerMeter.SLOW_FACTOR : 1; }

  helper(index) {
    const helper = HELPERS[index];
    const engine = this.game.engine;
    if (this.energy < helper.cost) {
      this.flash[index] = -0.4;
      return;
    }
    let used = false;
    if (index === 0) {
      this.slowSeconds = PowerMeter.SLOW_SECONDS;
      used = true;
    } else if (index === 1) {
      used = engine.swapWithNext();
    } else if (index === 2) {
      engine.removeBottomRow();
      used = true;
    }
    if (used) {
      this.energy -= helper.cost;
      this.flash[index] = 0.5;
    } else {
      this.flash[index] = -0.4;
    }
  }

  statusText() {
    if (this.slowSeconds > 0) return `느리게! ${this.slowSeconds.toFixed(1)}초`;
    return '';
  }

  drawPanel(painter, rect) {
    const unit = painter.unit;
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    let cursorY = painter.panel(rect, '파워 미터');
    painter.bar({ x: left, y: cursorY + unit * 0.2, width: innerWidth, height: unit * 0.7 },
      this.energy / PowerMeter.MAX_ENERGY, THEME.accent, { ticks: HELPERS.map((helper) => helper.cost / PowerMeter.MAX_ENERGY) });
    painter.text(`${Math.floor(this.energy)}`, left, cursorY + unit * 1.75, { size: 0.55, weight: 700, color: THEME.accent });
    painter.text(`${Math.round(this.game.rpm)} RPM`, left + innerWidth, cursorY + unit * 1.75,
      { size: 0.45, color: THEME.quiet, align: 'right' });
    cursorY += unit * 2.3;
    const cardHeight = unit * 1.25;
    HELPERS.forEach((helper, index) => {
      const affordable = this.energy >= helper.cost;
      const flash = this.flash[index];
      const fill = flash > 0 ? 'rgba(94,230,176,0.45)' : flash < 0 ? 'rgba(255,107,107,0.4)'
        : affordable ? 'rgba(108,184,255,0.22)' : 'rgba(255,255,255,0.04)';
      const cardY = cursorY + index * (cardHeight + unit * 0.25);
      painter.roundRect(left, cardY, innerWidth, cardHeight, unit * 0.3, fill, affordable ? THEME.accent : THEME.panelEdge);
      painter.roundRect(left + unit * 0.25, cardY + unit * 0.22, unit * 0.8, unit * 0.8, unit * 0.15, 'rgba(255,255,255,0.15)');
      painter.text(helper.key, left + unit * 0.65, cardY + unit * 0.82, { size: 0.5, weight: 800, align: 'center' });
      painter.text(helper.name, left + unit * 1.35, cardY + unit * 0.82,
        { size: 0.52, weight: 700, color: affordable ? THEME.text : THEME.quiet });
      painter.text(`${helper.cost}`, left + innerWidth - unit * 0.3, cardY + unit * 0.82,
        { size: 0.5, weight: 700, color: affordable ? THEME.accent : THEME.quiet, align: 'right' });
    });
  }
}

PowerMeter.id = 'v2';
PowerMeter.title = 'V2 파워 미터';
PowerMeter.howTo = ['페달을 밟으면 파워가 모여요.', '파워로 도우미를 써요: 1 느리게 · 2 바꾸기 · 3 한 줄 지우기'];
PowerMeter.MAX_ENERGY = 100;
PowerMeter.FILL_PER_SECOND = 9;   // 목표 속도로 약 11초에 가득
PowerMeter.SLOW_SECONDS = 5;
PowerMeter.SLOW_FACTOR = 0.35;
