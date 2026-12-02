// V5 달리기 & 쌓기: 달리기 구간(보드가 멈춤)에 페달로 블록을 모으고, 쌓기 구간에 모은 블록을 놓는다.
// 쌓기 구간은 갈수록 빨라진다. 남은 블록은 다음 구간으로 넘어간다.
import { Variant } from './base.js';
import { THEME } from '../draw.js';

export class RideAndBuild extends Variant {
  constructor(game) {
    super(game);
    this.phase = 'ride';
    this.phaseTimer = RideAndBuild.FIRST_RIDE_SECONDS;
    this.buildCount = 0;   // 지금까지 시작한 쌓기 구간 수
    this.stock = 0;        // 모은 블록 수
    this.progress = 0;     // 다음 블록까지 (0~1)
    this.roadOffset = 0;
  }

  level() {
    return Math.min(15, this.game.settings.startLevel + Math.max(0, this.buildCount - 1) * RideAndBuild.LEVELS_PER_BUILD);
  }

  update(deltaSeconds) {
    this.phaseTimer -= deltaSeconds;
    if (this.phase === 'ride') {
      this.roadOffset += this.game.rpm * deltaSeconds * 0.05;
      if (this.stock < RideAndBuild.STOCK_CAP) {
        this.progress += this.game.revolutionsDelta / this.game.settings.revolutionsPerRidePiece;
        while (this.progress >= 1 && this.stock < RideAndBuild.STOCK_CAP) {
          this.progress -= 1;
          this.stock++;
        }
      }
      if (this.phaseTimer <= 0) this.startBuild();
    } else {
      const outOfPieces = this.stock === 0 && !this.game.engine.piece;
      // 시간이 다 되면 지금 블록을 놓을 때까지 기다렸다가 넘어간다
      if (outOfPieces || (this.phaseTimer <= 0 && !this.game.engine.piece)) this.startRide();
    }
  }

  startBuild() {
    this.phase = 'build';
    this.buildCount++;
    this.phaseTimer = RideAndBuild.BUILD_SECONDS;
    this.progress = 0;
  }

  startRide() {
    this.phase = 'ride';
    this.phaseTimer = RideAndBuild.RIDE_SECONDS;
  }

  boardFrozen() { return this.phase === 'ride'; }

  takePiece() {
    // 쌓기 시간이 끝나면 새 블록은 내보내지 않는다
    if (this.phase !== 'build' || this.stock <= 0 || this.phaseTimer <= 0) return false;
    this.stock--;
    return true;
  }

  statusText() {
    if (this.phase === 'ride') return `달리기! ${Math.ceil(this.phaseTimer)}초`;
    return `쌓기 ${Math.max(0, Math.ceil(this.phaseTimer))}초 · 남은 블록 ${this.stock}`;
  }

  drawPanel(painter, rect) {
    const unit = painter.unit;
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    let cursorY = painter.panel(rect, this.phase === 'ride' ? '달리기 구간' : `쌓기 구간 ${this.buildCount}`);
    const total = this.phase === 'ride' ? (this.buildCount ? RideAndBuild.RIDE_SECONDS : RideAndBuild.FIRST_RIDE_SECONDS)
      : RideAndBuild.BUILD_SECONDS;
    painter.text(`${Math.max(0, Math.ceil(this.phaseTimer))}초`, left, cursorY + unit * 0.8,
      { size: 1, weight: 800, color: this.phase === 'ride' ? THEME.warn : THEME.accent });
    cursorY += unit * 1.2;
    painter.bar({ x: left, y: cursorY, width: innerWidth, height: unit * 0.3 }, Math.max(0, this.phaseTimer) / total,
      this.phase === 'ride' ? THEME.warn : THEME.accent);
    cursorY += unit * 1.1;
    painter.text('모은 블록', left, cursorY, { size: 0.5, color: THEME.quiet });
    painter.text(`${this.stock}`, left + innerWidth, cursorY + unit * 0.2, { size: 1.1, weight: 800, align: 'right' });
    cursorY += unit * 0.6;
    this.drawCrates(painter, left, cursorY, innerWidth, unit * 0.55);
    cursorY += unit * 2.3;
    painter.gauge({ x: left, y: cursorY, width: innerWidth, height: unit * 0.6 }, this.game.rpm, this.game.targetRpm);
  }

  // 상자 아이콘으로 모은 블록 수를 보여 준다 (한 줄 7개)
  drawCrates(painter, left, topY, width, size) {
    const perRow = 7;
    const gap = (width - perRow * size) / (perRow - 1);
    for (let i = 0; i < RideAndBuild.STOCK_CAP; i++) {
      const crateX = left + (i % perRow) * (size + gap);
      const crateY = topY + Math.floor(i / perRow) * (size + gap);
      const filled = i < this.stock;
      painter.roundRect(crateX, crateY, size, size, size * 0.2, filled ? '#ffb35c' : 'rgba(255,255,255,0.06)',
        filled ? null : THEME.panelEdge);
      if (filled) {
        painter.context.fillStyle = 'rgba(0,0,0,0.18)';
        painter.context.fillRect(crateX + size * 0.45, crateY, size * 0.1, size);
      }
    }
  }

  // 달리기 구간에는 보드 위에 길 풍경과 큰 상자 수를 그린다
  drawBoardOverlay(painter, rect) {
    if (this.phase !== 'ride') return;
    const context = painter.context;
    const unit = painter.unit;
    context.fillStyle = 'rgba(13,18,38,0.82)';
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    // 길: 가운데 점선이 페달 속도만큼 흘러간다
    const roadLeft = rect.x + rect.width * 0.25;
    const roadWidth = rect.width * 0.5;
    context.fillStyle = '#2a3150';
    context.fillRect(roadLeft, rect.y, roadWidth, rect.height);
    context.fillStyle = 'rgba(255,255,255,0.7)';
    const dash = unit * 1.2;
    const shift = (this.roadOffset * unit) % (dash * 2);
    for (let dashY = rect.y - dash * 2 + shift; dashY < rect.y + rect.height; dashY += dash * 2) {
      context.fillRect(rect.x + rect.width / 2 - 2, Math.max(rect.y, dashY), 4, Math.min(dash, rect.y + rect.height - dashY));
    }
    const centerX = rect.x + rect.width / 2;
    painter.roundRect(rect.x + unit * 0.5, rect.y + rect.height * 0.3, rect.width - unit, unit * 5.2, unit * 0.5, 'rgba(20,26,51,0.92)', THEME.panelEdge);
    painter.text('달려서 블록을 모으세요!', centerX, rect.y + rect.height * 0.3 + unit * 1.3, { size: 0.65, weight: 800, align: 'center' });
    painter.text(`${this.stock}`, centerX, rect.y + rect.height * 0.3 + unit * 3.6, { size: 2.2, weight: 900, color: '#ffb35c', align: 'center' });
    painter.text('개', centerX, rect.y + rect.height * 0.3 + unit * 4.6, { size: 0.55, color: THEME.quiet, align: 'center' });
  }
}

RideAndBuild.id = 'v5';
RideAndBuild.title = 'V5 달리기 & 쌓기';
RideAndBuild.howTo = ['달리기 시간에는 힘껏 밟아서 블록을 모아요.', '쌓기 시간에는 모은 블록으로 줄을 지워요.'];
RideAndBuild.FIRST_RIDE_SECONDS = 15;
RideAndBuild.RIDE_SECONDS = 20;
RideAndBuild.BUILD_SECONDS = 30;
RideAndBuild.STOCK_CAP = 14;
RideAndBuild.LEVELS_PER_BUILD = 2;
