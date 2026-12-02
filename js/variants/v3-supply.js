// V3 블록 공급: 블록 하나마다 페달 몇 바퀴가 필요하다. 아래에서는 방해 줄이 점점 빨리 올라온다.
import { Variant, clamp } from './base.js';
import { THEME } from '../draw.js';

export class PieceSupply extends Variant {
  constructor(game) {
    super(game);
    this.stock = PieceSupply.START_STOCK; // 준비된 블록 수
    this.progress = 0;                    // 다음 블록까지 (0~1)
    this.junkInterval = PieceSupply.JUNK_START_SECONDS;
    this.junkTimer = this.junkInterval;
    this.waiting = false;                 // 블록이 없어 기다리는 중
  }

  // 블록 공급이 주 압박이라 낙하 속도는 천천히 오른다
  level() {
    const { startLevel, levelSeconds } = this.game.settings;
    return Math.min(15, startLevel + Math.floor(this.game.elapsed / (levelSeconds * 2)));
  }

  update(deltaSeconds) {
    if (this.stock < PieceSupply.STOCK_CAP) {
      this.progress += this.game.revolutionsDelta / this.game.settings.revolutionsPerPiece;
      while (this.progress >= 1 && this.stock < PieceSupply.STOCK_CAP) {
        this.progress -= 1;
        this.stock++;
      }
    }
    if (this.stock >= PieceSupply.STOCK_CAP) this.progress = 0; // 꽉 차면 더 쌓이지 않는다
    this.junkTimer -= deltaSeconds;
    if (this.junkTimer <= 0) {
      this.game.engine.addGarbage(1);
      this.junkInterval = Math.max(PieceSupply.JUNK_MIN_SECONDS, this.junkInterval - PieceSupply.JUNK_SPEEDUP_SECONDS);
      this.junkTimer = this.junkInterval;
    }
    this.waiting = !this.game.engine.piece && this.stock === 0;
  }

  takePiece() {
    if (this.stock <= 0) return false;
    this.stock--;
    return true;
  }

  frameWarmth() { return clamp(1 - this.junkTimer / 3, 0, 1) * 0.7; }
  statusText() { return this.waiting ? '페달을 밟아 블록을 만드세요!' : ''; }
  get showsOwnQueue() { return true; }

  drawPanel(painter, rect) {
    const unit = painter.unit;
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    let cursorY = painter.panel(rect, '블록 공장');
    const queue = this.game.engine.queue;
    const slotHeight = unit * 2.1;
    for (let slot = 0; slot < PieceSupply.STOCK_CAP; slot++) {
      const slotY = cursorY + slot * (slotHeight + unit * 0.25);
      const ready = slot < this.stock;
      const building = slot === this.stock;
      painter.roundRect(left, slotY, innerWidth, slotHeight, unit * 0.3,
        ready ? 'rgba(94,230,176,0.16)' : 'rgba(255,255,255,0.04)', ready ? THEME.good : THEME.panelEdge);
      painter.piece(queue[slot], left + innerWidth / 2, slotY + slotHeight / 2 - (building ? unit * 0.2 : 0), unit * 0.55,
        ready ? 1 : building ? 0.25 + this.progress * 0.5 : 0.12);
      if (building) {
        painter.bar({ x: left + unit * 0.4, y: slotY + slotHeight - unit * 0.55, width: innerWidth - unit * 0.8, height: unit * 0.3 },
          this.progress, THEME.warn);
      }
    }
    cursorY += PieceSupply.STOCK_CAP * (slotHeight + unit * 0.25) + unit * 0.3;
    painter.text(`${Math.round(this.game.rpm)} RPM`, left, cursorY + unit * 0.3, { size: 0.5, weight: 700, color: THEME.accent });
    painter.text(`방해 줄 ${Math.ceil(this.junkTimer)}초`, left + innerWidth, cursorY + unit * 0.3,
      { size: 0.5, weight: 700, color: this.junkTimer < 3 ? THEME.danger : THEME.quiet, align: 'right' });
    painter.bar({ x: left, y: cursorY + unit * 0.65, width: innerWidth, height: unit * 0.3 },
      this.junkTimer / this.junkInterval, this.junkTimer < 3 ? THEME.danger : THEME.quiet);
  }
}

PieceSupply.id = 'v3';
PieceSupply.title = 'V3 블록 공급';
PieceSupply.howTo = ['페달을 밟아야 다음 블록이 만들어져요.', '아래에서 방해 줄이 올라와요. 줄을 지워서 버티세요!'];
PieceSupply.START_STOCK = 2;
PieceSupply.STOCK_CAP = 3;
PieceSupply.JUNK_START_SECONDS = 14;
PieceSupply.JUNK_MIN_SECONDS = 4;
PieceSupply.JUNK_SPEEDUP_SECONDS = 0.8;
