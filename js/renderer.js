// 게임 화면 (캔버스). 가로 화면: 왼쪽 패널(홀드·점수) | 보드 | 오른쪽 패널(다음 블록·변형 패널)
import { BOARD_WIDTH, VISIBLE_ROWS, HIDDEN_ROWS, pieceCells } from './engine.js';
import { Painter, PIECE_COLORS, THEME } from './draw.js';

const SIDE_CELLS = 6.5;
const GAP_CELLS = 0.75;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.painter = new Painter(this.context);
    this.distance = 0;   // 배경이 흘러간 거리 (페달 속도에 비례)
    this.effects = [];   // { kind, timer, ... }
    this.shake = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const ratio = window.devicePixelRatio || 1;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const cell = Math.floor(Math.min((this.height * 0.92) / VISIBLE_ROWS, (this.width * 0.96) / (BOARD_WIDTH + 2 * (SIDE_CELLS + GAP_CELLS))));
    this.cell = cell;
    this.painter.unit = cell;
    this.board = { x: Math.round(this.width / 2 - (BOARD_WIDTH * cell) / 2), y: Math.round((this.height - VISIBLE_ROWS * cell) / 2),
      width: BOARD_WIDTH * cell, height: VISIBLE_ROWS * cell };
    const sideWidth = SIDE_CELLS * cell;
    this.leftX = this.board.x - GAP_CELLS * cell - sideWidth;
    this.rightX = this.board.x + this.board.width + GAP_CELLS * cell;
    this.sideWidth = sideWidth;
  }

  // 게임 이벤트로 화면 효과를 건다
  addEvents(events) {
    for (const event of events) {
      if (event.type === 'clear') {
        this.effects.push({ kind: 'flash', rows: event.rows, timer: 0.3 });
        const label = event.multiplier > 1 ? `+${event.points}  ×${event.multiplier}` : `+${event.points}`;
        this.effects.push({ kind: 'float', text: label, timer: 1.1, count: event.count });
      } else if (event.type === 'garbage') {
        this.shake = 0.25;
      } else if (event.type === 'hardDrop') {
        this.shake = Math.max(this.shake, 0.08);
      }
    }
  }

  advance(deltaSeconds, rpm) {
    this.distance += rpm * deltaSeconds;
    this.shake = Math.max(0, this.shake - deltaSeconds);
    for (const effect of this.effects) effect.timer -= deltaSeconds;
    this.effects = this.effects.filter((effect) => effect.timer > 0);
  }

  drawBackground() {
    const context = this.context;
    const gradient = context.createLinearGradient(0, 0, 0, this.height);
    gradient.addColorStop(0, '#1b2350');
    gradient.addColorStop(1, '#10152c');
    context.fillStyle = gradient;
    context.fillRect(0, 0, this.width, this.height);
    // 언덕 두 겹이 페달 속도만큼 흘러간다
    this.drawHills(this.height * 0.78, this.height * 0.07, 0.6, 'rgba(108,184,255,0.08)', 380);
    this.drawHills(this.height * 0.86, this.height * 0.06, 1.4, 'rgba(94,230,176,0.08)', 260);
  }

  drawHills(baseY, amplitude, speed, color, wavelength) {
    const context = this.context;
    const shift = (this.distance * speed) % wavelength;
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(0, this.height);
    for (let x = 0; x <= this.width + 20; x += 20) {
      context.lineTo(x, baseY - Math.sin(((x + shift) / wavelength) * Math.PI * 2) * amplitude);
    }
    context.lineTo(this.width, this.height);
    context.fill();
  }

  draw(game, overlay = null) {
    this.drawBackground();
    if (!game) return;
    const context = this.context;
    const painter = this.painter;
    const cell = this.cell;
    const shakeX = this.shake > 0 ? Math.sin(this.shake * 90) * cell * 0.12 : 0;
    context.save();
    context.translate(shakeX, 0);
    this.drawBoard(game);
    context.restore();
    this.drawLeftPanel(game);
    this.drawRightPanel(game);
    if (overlay) this.drawOverlay(overlay);
  }

  drawBoard(game) {
    const { context, painter, cell, board } = this;
    const engine = game.engine;
    const warmth = game.variant.frameWarmth();
    // 테두리: 평소 파랑, 위험할수록 빨강
    const edgeColor = `rgba(${Math.round(108 + 147 * warmth)}, ${Math.round(184 - 77 * warmth)}, ${Math.round(255 - 148 * warmth)}, ${0.5 + 0.5 * warmth})`;
    painter.roundRect(board.x - cell * 0.18, board.y - cell * 0.18, board.width + cell * 0.36, board.height + cell * 0.36, cell * 0.35, THEME.boardBackground, edgeColor, 2 + warmth * 4);
    context.strokeStyle = THEME.grid;
    context.lineWidth = 1;
    for (let column = 1; column < BOARD_WIDTH; column++) {
      context.beginPath();
      context.moveTo(board.x + column * cell, board.y);
      context.lineTo(board.x + column * cell, board.y + board.height);
      context.stroke();
    }
    for (let row = 1; row < VISIBLE_ROWS; row++) {
      context.beginPath();
      context.moveTo(board.x, board.y + row * cell);
      context.lineTo(board.x + board.width, board.y + row * cell);
      context.stroke();
    }
    const cellX = (column) => board.x + column * cell;
    const cellY = (row) => board.y + (row - HIDDEN_ROWS) * cell;
    engine.grid.forEach((rowCells, row) => {
      if (row < HIDDEN_ROWS) return;
      rowCells.forEach((type, column) => type && painter.block(cellX(column), cellY(row), cell, PIECE_COLORS[type]));
    });
    if (engine.piece) {
      const ghostY = engine.ghostY();
      const cells = pieceCells(engine.piece.type, engine.piece.rotation);
      const color = PIECE_COLORS[engine.piece.type];
      for (const [x, y] of cells) {
        const row = ghostY + y;
        if (row < HIDDEN_ROWS) continue;
        painter.roundRect(cellX(engine.piece.x + x) + 3, cellY(row) + 3, cell - 6, cell - 6, cell * 0.2, null, color, 2);
      }
      for (const [x, y] of cells) {
        const row = engine.piece.y + y;
        if (row >= HIDDEN_ROWS) painter.block(cellX(engine.piece.x + x), cellY(row), cell, color);
      }
    }
    // 줄 지우기 번쩍임
    for (const effect of this.effects) {
      if (effect.kind !== 'flash') continue;
      context.fillStyle = `rgba(255,255,255,${effect.timer / 0.3 * 0.6})`;
      for (const row of effect.rows) if (row >= HIDDEN_ROWS) context.fillRect(board.x, cellY(row), board.width, cell);
    }
    game.variant.drawBoardOverlay(painter, board);
    for (const effect of this.effects) {
      if (effect.kind !== 'float') continue;
      const rise = (1.1 - effect.timer) * cell * 1.5;
      context.globalAlpha = Math.min(1, effect.timer * 2);
      const words = ['', '싱글', '더블', '트리플', '쿼드'][effect.count] || '';
      painter.text(words, board.x + board.width / 2, board.y + board.height * 0.45 - rise, { size: 0.9, weight: 900, align: 'center', color: THEME.warn });
      painter.text(effect.text, board.x + board.width / 2, board.y + board.height * 0.45 + cell - rise, { size: 0.75, weight: 800, align: 'center' });
      context.globalAlpha = 1;
    }
  }

  drawLeftPanel(game) {
    const { painter, cell } = this;
    const left = this.leftX;
    const width = this.sideWidth;
    const holdRect = { x: left, y: this.board.y, width, height: cell * 4 };
    const holdTop = painter.panel(holdRect, '홀드');
    if (game.engine.holdType) {
      painter.piece(game.engine.holdType, left + width / 2, holdTop + cell * 1.2, cell * 0.8, game.engine.holdUsed ? 0.35 : 1);
    }
    const statsRect = { x: left, y: holdRect.y + holdRect.height + cell * 0.5, width, height: cell * 7.4 };
    let cursorY = painter.panel(statsRect, null) + cell * 0.6;
    const row = (label, value, big = false) => {
      painter.text(label, left + cell * 0.5, cursorY, { size: 0.5, color: THEME.quiet });
      painter.text(value, left + width - cell * 0.5, cursorY + (big ? cell * 1.15 : 0), { size: big ? 1.15 : 0.7, weight: 800, align: 'right' });
      cursorY += big ? cell * 2 : cell * 1.15;
    };
    row('점수', game.engine.score.toLocaleString('ko-KR'), true);
    row('줄', String(game.engine.lines));
    row('레벨', String(game.level));
    const remaining = Math.max(0, game.settings.maxSeconds - game.elapsed);
    row('시간', `${Math.floor(game.elapsed / 60)}:${String(Math.floor(game.elapsed % 60)).padStart(2, '0')}`);
    painter.text(`최대 ${Math.ceil(remaining / 60)}분 남음`, left + width - cell * 0.5, cursorY - cell * 0.35, { size: 0.42, color: THEME.quiet, align: 'right' });
    const labelRect = { x: left, y: statsRect.y + statsRect.height + cell * 0.5, width, height: cell * 1.6 };
    if (this.playerLabel) {
      painter.panel(labelRect, null);
      painter.text(this.playerLabel, left + width / 2, labelRect.y + cell * 1.02, { size: 0.6, weight: 700, align: 'center' });
    }
    // 변형 규칙의 안내 (보드 위를 가리지 않도록 왼쪽 아래에 크게)
    const status = game.variant.statusText();
    if (status) {
      const calloutY = labelRect.y + labelRect.height + cell * 0.5;
      const calloutRect = { x: left, y: calloutY, width, height: this.board.y + this.board.height - calloutY };
      painter.roundRect(calloutRect.x, calloutRect.y, calloutRect.width, calloutRect.height, cell * 0.4, 'rgba(255,216,77,0.12)', THEME.warn, 2);
      const parts = this.wrapText(status, 0, 0, width - cell, 0.72);
      const startY = calloutRect.y + calloutRect.height / 2 - ((parts.length - 1) * cell * 0.95) / 2 + cell * 0.25;
      parts.forEach((part, index) => painter.text(part, left + width / 2, startY + index * cell * 0.95, { size: 0.72, weight: 800, align: 'center', color: THEME.warn }));
    }
  }

  drawRightPanel(game) {
    const { painter, cell } = this;
    const left = this.rightX;
    const width = this.sideWidth;
    let panelTop = this.board.y;
    if (!game.variant.showsOwnQueue) {
      const nextRect = { x: left, y: panelTop, width, height: cell * 8.2 };
      const nextTop = painter.panel(nextRect, '다음');
      painter.piece(game.engine.queue[0], left + width / 2, nextTop + cell * 1.2, cell * 0.8);
      for (let i = 1; i < 4; i++) painter.piece(game.engine.queue[i], left + width / 2, nextTop + cell * 1.4 + i * cell * 1.55, cell * 0.55, 0.8);
      panelTop += nextRect.height + cell * 0.5;
    }
    const panelRect = { x: left, y: panelTop, width, height: this.board.y + this.board.height - panelTop };
    game.variant.drawPanel(painter, panelRect);
  }

  // overlay: { title, lines: [], big } — 카운트다운·일시정지
  drawOverlay(overlay) {
    const { context, painter, board, cell } = this;
    context.fillStyle = 'rgba(10,14,30,0.72)';
    context.fillRect(board.x, board.y, board.width, board.height);
    const centerX = board.x + board.width / 2;
    let cursorY = board.y + board.height * 0.32;
    if (overlay.big) {
      painter.text(overlay.big, centerX, cursorY + cell * 1.5, { size: 3.6, weight: 900, align: 'center', color: THEME.warn });
      cursorY += cell * 3;
    }
    if (overlay.title) {
      painter.text(overlay.title, centerX, cursorY, { size: 0.85, weight: 800, align: 'center' });
      cursorY += cell * 1.2;
    }
    for (const line of overlay.lines || []) {
      this.wrapText(line, centerX, cursorY, board.width - cell, 0.52).forEach((part) => {
        painter.text(part, centerX, cursorY, { size: 0.52, align: 'center', color: THEME.quiet });
        cursorY += cell * 0.8;
      });
      cursorY += cell * 0.2;
    }
  }

  wrapText(words, x, y, maxWidth, size) {
    const context = this.context;
    context.font = `500 ${Math.round(size * this.cell)}px "Pretendard", "Noto Sans KR", "Malgun Gothic", sans-serif`;
    const parts = [];
    let line = '';
    for (const word of words.split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (context.measureText(candidate).width > maxWidth && line) {
        parts.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) parts.push(line);
    return parts;
  }
}
