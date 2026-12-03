// V3c 컨베이어: V3 블록 공급과 규칙은 같고 화면이 다르다.
// 보드 위 띠에 천장 레일이 있다. 오른쪽 공장에서 페달로 블록을 한 칸씩 만들고, 다 되면 고리에 걸어 보드 위로 실어 온다.
// 맨 앞 고리가 보드 위(투입구)에 도착해야 블록이 들어간다. 컨베이어는 페달을 밟을수록 빨라진다.
import { clamp, approach } from './base.js';
import { PieceSupply } from './v3-supply.js';
import { PIECE_COLORS, THEME, withAlpha } from '../draw.js';
import { pieceCells } from '../engine.js';

// 블록 모양의 칸 (가로·세로 0부터) 과 크기
function pieceShape(type) {
  const cells = pieceCells(type, 0);
  const minX = Math.min(...cells.map(([x]) => x));
  const minY = Math.min(...cells.map(([, y]) => y));
  const shifted = cells.map(([x, y]) => [x - minX, y - minY]);
  return { cells: shifted, width: Math.max(...shifted.map(([x]) => x)) + 1, height: Math.max(...shifted.map(([, y]) => y)) + 1 };
}

export class ConveyorSupply extends PieceSupply {
  constructor(game) {
    super(game);
    this.beltSpeed = 0; // 칸/초 (페달에서, 부드럽게)
    this.chain = 0;     // 체인이 흘러간 거리 (칸, 그림용)
    // 준비된 블록이 걸린 고리. i 번째 = engine.queue[i]. x = 투입구에서 오른쪽으로 몇 칸
    this.hangers = [];
    for (let i = 0; i < this.stock; i++) this.hangers.push({ x: i * ConveyorSupply.SPACING, swing: 0, swingVelocity: 0 });
    this.drops = [];    // 고리에서 떨어져 보드로 들어가는 블록 { type, x, swing, time }
    this.pressFlash = 0;
    this.showDropMarker = true;
  }

  get frontArrived() { return this.hangers.length > 0 && this.hangers[0].x === 0; }

  update(deltaSeconds) {
    super.update(deltaSeconds);
    while (this.hangers.length < this.stock) {
      this.hangers.push({ x: ConveyorSupply.FACTORY_X, swing: 0, swingVelocity: 0 });
      this.pressFlash = 0.3;
    }
    const pedalSpeed = deltaSeconds > 0 ? (this.game.revolutionsDelta * ConveyorSupply.CELLS_PER_REVOLUTION) / deltaSeconds : 0;
    this.beltSpeed = approach(this.beltSpeed, pedalSpeed, deltaSeconds, 0.25);
    const hangerSpeed = clamp(this.beltSpeed, ConveyorSupply.MIN_SPEED, ConveyorSupply.MAX_SPEED);
    let moving = false;
    this.hangers.forEach((hanger, index) => {
      const before = hanger.x;
      hanger.x = Math.max(index * ConveyorSupply.SPACING, hanger.x - hangerSpeed * deltaSeconds);
      const velocity = deltaSeconds > 0 ? (hanger.x - before) / deltaSeconds : 0;
      if (velocity !== 0) moving = true;
      // 매달린 블록이 흔들린다: 왼쪽으로 가면 아래쪽이 뒤(오른쪽)로 처진다
      const target = clamp(velocity * 0.035, -0.45, 0.45);
      hanger.swingVelocity += ((target - hanger.swing) * 70 - hanger.swingVelocity * 4.5) * deltaSeconds;
      hanger.swing += hanger.swingVelocity * deltaSeconds;
    });
    this.chain += Math.max(this.beltSpeed, moving ? ConveyorSupply.MIN_SPEED : 0) * deltaSeconds;
    for (const drop of this.drops) drop.time += deltaSeconds;
    this.drops = this.drops.filter((drop) => drop.time < ConveyorSupply.DROP_SECONDS);
    this.pressFlash = Math.max(0, this.pressFlash - deltaSeconds);
    this.enRoute = !this.game.engine.piece && this.stock > 0 && !this.frontArrived;
  }

  takePiece() {
    if (!this.frontArrived) return false;
    if (!super.takePiece()) return false;
    const hanger = this.hangers.shift();
    // 이 직후에 엔진이 queue[0] 을 꺼내 보드에 내보낸다
    this.drops.push({ type: this.game.engine.queue[0], x: hanger.x, swing: hanger.swing, time: 0 });
    return true;
  }

  statusText() {
    if (this.waiting) return '페달을 밟아 블록을 만드세요!';
    if (this.enRoute) return '블록이 오고 있어요. 페달을 밟으면 빨라져요!';
    return '';
  }

  topStripCells() { return ConveyorSupply.STRIP_CELLS; }

  drawTopStrip(painter, strip, board) {
    const { context, unit } = painter;
    const dropX = board.x + board.width / 2;
    const toScreenX = (x) => dropX + x * unit;
    const railY = strip.y + unit * 0.6;
    const hookDrop = unit * 0.4;   // 레일에서 고리 끝까지
    const pieceCell = unit * ConveyorSupply.PIECE_CELL;
    const railLeft = toScreenX(-1.8);
    const railRight = toScreenX(ConveyorSupply.FACTORY_X + 1.2);
    const running = this.beltSpeed > 0.5;

    // 레일을 천장에 거는 받침
    context.fillStyle = 'rgba(255,255,255,0.18)';
    for (const x of [railLeft + unit * 0.3, toScreenX(ConveyorSupply.SPACING * 1.5)]) context.fillRect(x - 1, strip.y - unit, 2, railY - strip.y + unit);
    // 레일: 어두운 철제 + 위아래 가는 선. 체인 눈금이 페달만큼 흐른다
    context.fillStyle = '#1a232e';
    context.fillRect(railLeft, railY - unit * 0.13, railRight - railLeft, unit * 0.26);
    context.fillStyle = running ? THEME.accent : 'rgba(255,255,255,0.25)';
    context.fillRect(railLeft, railY - unit * 0.13, railRight - railLeft, 1);
    context.fillRect(railLeft, railY + unit * 0.13 - 1, railRight - railLeft, 1);
    const linkGap = unit * 0.4;
    const shift = ((this.chain * unit) % linkGap + linkGap) % linkGap;
    context.fillStyle = running ? withAlpha(THEME.accent, 0.8) : 'rgba(255,255,255,0.25)';
    for (let x = railRight - shift; x > railLeft + unit * 0.1; x -= linkGap) context.fillRect(x - unit * 0.1, railY - 1, unit * 0.2, 2);

    // 투입구 표시 (보드 가운데 위): 도착하면 라임색 꺾쇠가 깜빡인다. 보드 둘레에 길을 그리는 변형은 끈다
    const ready = this.frontArrived;
    if (this.showDropMarker) {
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
    painter.label(ready ? 'DROP READY' : 'DROP', dropX - unit * 0.6, markY - unit * 0.05, { align: 'right', size: 0.34, color: ready ? THEME.good : THEME.quiet });
    }

    // 고리에 걸린 블록
    this.hangers.forEach((hanger, index) => {
      const type = this.game.engine.queue[index];
      this.drawHanger(painter, toScreenX(hanger.x), railY, hookDrop, hanger.swing, (x, y) => this.drawPiece(painter, type, x, y, pieceCell, 1));
    });

    // 공장: 페달로 다음 블록을 한 칸씩 만든다
    const factoryX = toScreenX(ConveyorSupply.FACTORY_X);
    const full = this.stock >= PieceSupply.STOCK_CAP;
    const buildType = this.game.engine.queue[this.stock];
    if (buildType && !full) {
      const shape = pieceShape(buildType);
      const pieceTop = railY + unit * 0.7;
      // 방금 나간 고리가 공장에서 충분히 멀어진 뒤에 다음 블록 자리가 나타난다
      const last = this.hangers[this.hangers.length - 1];
      const clearance = last ? clamp((ConveyorSupply.FACTORY_X - last.x) / 2.5, 0, 1) : 1;
      if (clearance > 0) this.drawPiece(painter, buildType, factoryX, pieceTop + (shape.height * pieceCell) / 2, pieceCell, this.progress, true, clearance);
    }
    const boxWidth = unit * 2.8;
    const boxTop = strip.y + unit * 0.02;
    const boxHeight = railY + unit * 0.5 - boxTop;
    const boxLeft = factoryX - boxWidth / 2;
    const stateColor = full ? THEME.quiet : THEME.warn;
    painter.chamfer(boxLeft, boxTop, boxWidth, boxHeight, unit * 0.3, 'rgba(16,24,34,0.95)', withAlpha(stateColor, 0.7), 1.5);
    if (this.pressFlash > 0) painter.chamfer(boxLeft, boxTop, boxWidth, boxHeight, unit * 0.3, withAlpha(THEME.good, this.pressFlash * 2));
    painter.label('FAB', boxLeft + unit * 0.3, boxTop + unit * 0.5, { color: stateColor, size: 0.36 });
    // 진행 칸 4개
    const segmentWidth = (boxWidth - unit * 0.6 - 3 * 3) / 4;
    for (let segment = 0; segment < 4; segment++) {
      const amount = full ? 1 : clamp(this.progress * 4 - segment, 0, 1);
      const x = boxLeft + unit * 0.3 + segment * (segmentWidth + 3);
      context.fillStyle = 'rgba(255,255,255,0.08)';
      context.fillRect(x, boxTop + unit * 0.68, segmentWidth, unit * 0.2);
      if (amount > 0) {
        context.fillStyle = full ? THEME.quiet : THEME.warn;
        context.fillRect(x, boxTop + unit * 0.68, segmentWidth * amount, unit * 0.2);
      }
    }
    painter.label(full ? 'FULL' : `${Math.floor(this.progress * 4)}/4`, boxLeft + boxWidth - unit * 0.3, boxTop + unit * 0.5,
      { align: 'right', color: full ? THEME.quiet : THEME.text, size: 0.36 });

    // 투입구에서 떨어지는 블록 (보드 위로 사라진다)
    for (const drop of this.drops) {
      const fall = 0.5 * 60 * drop.time * drop.time * unit;
      const alpha = 1 - drop.time / ConveyorSupply.DROP_SECONDS;
      this.drawPiece(painter, drop.type, toScreenX(drop.x), railY + hookDrop + unit * 0.14 + fall, pieceCell, alpha);
    }
  }

  // 레일 위 바퀴, 매단 줄, 고리, 그리고 블록 (흔들림 = 바퀴를 축으로 회전)
  drawHanger(painter, x, railY, hookDrop, swing, drawLoad) {
    const { context, unit } = painter;
    context.save();
    context.translate(x, railY);
    context.rotate(swing);
    context.strokeStyle = '#9aa6b4';
    context.lineWidth = Math.max(1.5, unit * 0.06);
    context.lineCap = 'square';
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(0, hookDrop);
    context.lineTo(-unit * 0.18, hookDrop + unit * 0.1);
    context.stroke();
    drawLoad(0, hookDrop + unit * 0.14);
    context.restore();
    context.fillStyle = '#d9e0e8';
    context.fillRect(x - unit * 0.18, railY - unit * 0.1, unit * 0.36, unit * 0.2);
    context.fillStyle = THEME.accent;
    context.fillRect(x - unit * 0.18, railY - unit * 0.1, unit * 0.36, 2);
  }

  // 블록을 (centerX, 위쪽 기준 y) 아래로 그린다. built = true 면 progress 만큼 칸이 차례로 채워진다
  drawPiece(painter, type, centerX, y, cell, amount, built = false, fade = 1) {
    const shape = pieceShape(type);
    const left = centerX - (shape.width * cell) / 2;
    const top = built ? y - (shape.height * cell) / 2 : y;
    const color = PIECE_COLORS[type];
    if (!built) {
      for (const [x, cy] of shape.cells) painter.block(left + x * cell, top + cy * cell, cell, color, amount);
      return;
    }
    // 만드는 중: 와이어프레임 칸이 차례로 채워진다
    const filled = amount * shape.cells.length;
    const context = painter.context;
    shape.cells.forEach(([x, cy], index) => {
      const cellX = left + x * cell;
      const cellY = top + cy * cell;
      const share = clamp(filled - index, 0, 1);
      context.strokeStyle = withAlpha(color, 0.75 * fade);
      context.lineWidth = 1;
      context.strokeRect(cellX + 2.5, cellY + 2.5, cell - 5, cell - 5);
      if (share > 0) {
        painter.block(cellX, cellY + (cell * (1 - share)), cell, color, fade);
        if (share < 1) {
          context.fillStyle = THEME.boardBackground;
          context.fillRect(cellX, cellY, cell, cell * (1 - share)); // 아래에서 위로 차오른다
          context.fillStyle = withAlpha('#ffffff', 0.9 * fade);
          context.fillRect(cellX + 2, cellY + cell * (1 - share), cell - 4, 2);
        }
      }
    });
  }

  // 오른쪽 패널: 블록 그림은 위 컨베이어에 있으니 숫자만
  drawPanel(painter, rect) {
    const unit = painter.unit;
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    let cursorY = painter.panel(rect, 'SUPPLY');
    painter.label('READY', left, cursorY + unit * 0.5);
    painter.text(`${this.stock}`, left + innerWidth - unit * 1.1, cursorY + unit * 0.75,
      { size: 1.3, display: true, align: 'right', color: this.stock ? THEME.good : THEME.danger });
    painter.label(`/ ${PieceSupply.STOCK_CAP}`, left + innerWidth, cursorY + unit * 0.75, { align: 'right', size: 0.5 });
    cursorY += unit * 1.5;
    painter.label('NEXT BLOCK', left, cursorY);
    const full = this.stock >= PieceSupply.STOCK_CAP;
    painter.bar({ x: left, y: cursorY + unit * 0.3, width: innerWidth, height: unit * 0.22 }, full ? 1 : this.progress, full ? THEME.quiet : THEME.warn);
    cursorY += unit * 1.5;
    painter.gauge({ x: left, y: cursorY, width: innerWidth, height: unit * 0.4 }, this.game.rpm, this.game.targetRpm);
    cursorY += unit * 2.2;
    const urgent = this.junkTimer < 3;
    painter.label('JUNK ROW IN', left, cursorY, { color: urgent ? THEME.danger : THEME.quiet });
    painter.text(`${Math.ceil(this.junkTimer)}s`, left + innerWidth, cursorY + unit * 0.05,
      { size: 0.7, hud: true, weight: 700, align: 'right', color: urgent ? THEME.danger : THEME.text });
    painter.bar({ x: left, y: cursorY + unit * 0.35, width: innerWidth, height: unit * 0.18 },
      this.junkTimer / this.junkInterval, urgent ? THEME.danger : THEME.quiet);
  }
}

ConveyorSupply.id = 'v3c';
ConveyorSupply.title = 'V3c 블록 컨베이어';
ConveyorSupply.howTo = ['페달을 밟으면 공장에서 블록이 만들어져 컨베이어로 실려 와요.', '아래에서 방해 줄이 올라와요. 줄을 지워서 버티세요!'];
ConveyorSupply.STRIP_CELLS = 3.4;          // 보드 위 컨베이어 띠의 높이 (칸)
ConveyorSupply.PIECE_CELL = 0.8;           // 매달린 블록의 칸 크기 (보드 칸 대비)
ConveyorSupply.SPACING = 3.5;                // 고리 사이 간격 (칸)
ConveyorSupply.FACTORY_X = 10.8;           // 투입구에서 공장까지 (칸)
ConveyorSupply.CELLS_PER_REVOLUTION = 7;   // 페달 한 바퀴에 컨베이어가 가는 거리
ConveyorSupply.MIN_SPEED = 3;              // 페달을 안 밟아도 이만큼은 움직인다 (칸/초)
ConveyorSupply.MAX_SPEED = 14;
ConveyorSupply.DROP_SECONDS = 0.3;
