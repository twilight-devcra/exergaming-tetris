// 게임 화면 (캔버스). 가로 화면: 왼쪽(홀드·점수·알림 피드·플레이어 카드) | 보드 | 오른쪽(다음 블록·변형 패널)
// 스타일: e스포츠 HUD (js/draw.js)
import { BOARD_WIDTH, BOARD_HEIGHT, HIDDEN_ROWS, pieceCells } from './engine.js';
import { Painter, PIECE_COLORS, THEME, FONTS, LOOK, withAlpha } from './draw.js';

const SIDE_CELLS = 6.5;
const GAP_CELLS = 0.75;
const CLEAR_WORDS = ['', '한 줄', '두 줄', '세 줄', '네 줄!'];
const clearColor = (count) => ['', THEME.text, THEME.accent, THEME.good, THEME.warn][count];
const FEED_SECONDS = 5;
const FEED_MAX = 5;

const random = (low, high) => low + Math.random() * (high - low);
const easeOut = (p) => 1 - (1 - p) ** 3;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.painter = new Painter(this.context);
    this.distance = 0;   // 배경이 흘러간 거리 (페달 속도에 비례)
    this.time = 0;
    this.rpm = 0;
    this.effects = [];   // { kind, timer, ... }
    this.particles = []; // 줄 지울 때 튀는 조각 { x, y, vx, vy, color, size, life, age }
    this.shake = 0;
    this.topCells = 0;   // 변형이 보드 위에 쓰는 띠 높이 (칸)
    this.personalBest = 0; // main 이 판마다 정한다 (0 = 기록 없음)
    this.resetRound();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  // 판이 새로 시작할 때 화면 상태를 비운다
  resetRound() {
    this.effects = [];
    this.particles = [];
    this.feed = [];       // 알림 피드 { text, color, age }
    this.beatBest = false;
    this.lastLevel = null;
    this.speedState = null; // 'boost' | 'low' | null
    this.speedTimer = 0;
  }

  resize() {
    const ratio = window.devicePixelRatio || 1;
    // 캔버스 자리 (터치 버튼이 보이면 그만큼 작아진다: css body.touch-on)
    this.width = this.canvas.clientWidth || window.innerWidth;
    this.height = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    // 보드는 숨은 2줄(블록이 나오는 자리)까지 그린다: 새 블록이 처음부터 다 보인다. board = 22줄 전체 (맨 위 2줄은 출발 띠)
    const rows = BOARD_HEIGHT + this.topCells;
    const cell = Math.floor(Math.min((this.height * 0.92) / rows, (this.width * 0.96) / (BOARD_WIDTH + 2 * (SIDE_CELLS + GAP_CELLS))));
    this.cell = cell;
    this.painter.unit = cell;
    this.board = { x: Math.round(this.width / 2 - (BOARD_WIDTH * cell) / 2), y: Math.round((this.height - rows * cell) / 2 + this.topCells * cell),
      width: BOARD_WIDTH * cell, height: BOARD_HEIGHT * cell };
    const sideWidth = SIDE_CELLS * cell;
    this.leftX = this.board.x - GAP_CELLS * cell - sideWidth;
    this.rightX = this.board.x + this.board.width + GAP_CELLS * cell;
    this.sideWidth = sideWidth;
    this.strip = { x: 0, y: this.board.y - this.topCells * cell, width: this.width, height: this.topCells * cell };
  }

  pushFeed(text, color = THEME.text) {
    this.feed.unshift({ text, color, age: 0 });
    this.feed.length = Math.min(this.feed.length, FEED_MAX);
  }

  // 게임 이벤트로 화면 효과를 건다
  addEvents(events, game = null) {
    const { cell, board } = this;
    const cellY = (row) => board.y + row * cell;
    const hardDrop = events.find((event) => event.type === 'hardDrop');
    for (const event of events) {
      if (event.type === 'clear') {
        // 제목: T-스핀이면 "T-스핀 두 줄", 아니면 "두 줄". 부제: 점수와 붙은 보너스 (백투백, 콤보)
        const spinName = event.spin === 'full' ? 'T-스핀' : event.spin === 'mini' ? '미니 T-스핀' : '';
        const color = event.spin ? PIECE_COLORS.T : clearColor(event.count) || THEME.text;
        const bonuses = [event.backToBack ? '백투백 ×1.5' : '', event.combo >= 1 ? `${event.combo} 콤보` : ''].filter(Boolean);
        this.effects.push({ kind: 'flash', rows: event.rows, timer: 0.35 });
        this.effects.push({ kind: 'callout', title: spinName ? `${spinName} ${CLEAR_WORDS[event.count].replace('!', '')}` : CLEAR_WORDS[event.count] || '',
          color, sub: [`+${event.points.toLocaleString('ko-KR')}${event.multiplier > 1 ? `  ×${event.multiplier}` : ''}`, ...bonuses].join('  ·  '),
          timer: 1.6, duration: 1.6 });
        // 보너스는 피드에도 남긴다 (큰 알림보다 오래 보인다)
        if (spinName) this.pushFeed(`${spinName}!  ·  보너스 점수`, PIECE_COLORS.T);
        if (event.backToBack) this.pushFeed('백투백!  ·  점수 ×1.5', THEME.warn);
        if (event.combo >= 1) this.pushFeed(`${event.combo} 콤보!  ·  보너스 점수`, THEME.accent);
        const special = event.spin || event.backToBack || event.combo >= 2;
        for (const row of event.rows) {
          for (let i = 0; i < 8 + event.count * 3 + (special ? 8 : 0); i++) {
            const fromLeft = Math.random() < 0.5;
            this.particles.push({ x: fromLeft ? board.x : board.x + board.width, y: cellY(row) + Math.random() * cell,
              vx: (fromLeft ? -1 : 1) * random(6, 18) * cell, vy: random(-3, 3) * cell,
              color: Math.random() < 0.5 ? '#ffffff' : color === THEME.text ? THEME.accent : color, size: random(0.3, 0.9) * cell, life: random(0.25, 0.5), age: 0 });
          }
        }
        this.shake = Math.max(this.shake, 0.06 + event.count * 0.03 + (special ? 0.05 : 0));
      } else if (event.type === 'tspin') {
        // 줄을 못 지운 T-스핀
        const spinName = event.spin === 'full' ? 'T-스핀' : '미니 T-스핀';
        this.effects.push({ kind: 'callout', title: spinName, color: PIECE_COLORS.T,
          sub: `+${event.points.toLocaleString('ko-KR')}`, timer: 1.4, duration: 1.4 });
        this.pushFeed(`${spinName}!  ·  +${event.points.toLocaleString('ko-KR')}`, PIECE_COLORS.T);
        this.shake = Math.max(this.shake, 0.08);
      } else if (event.type === 'banner') {
        // 변형이 보내는 큰 띠 (추월, 한 바퀴 등). 새 띠가 오면 이전 띠는 지운다
        this.effects = this.effects.filter((effect) => effect.kind !== 'banner');
        this.effects.push({ kind: 'banner', title: event.title, sub: event.sub, color: event.color, strong: event.strong, timer: 1.8, duration: 1.8 });
      } else if (event.type === 'feed') {
        // 변형이 보내는 알림 (js/variants/v3r-race.js 등)
        this.pushFeed(event.text, event.color);
        if (event.shake) this.shake = Math.max(this.shake, 0.3);
      } else if (event.type === 'garbage') {
        this.shake = 0.22;
        this.effects.push({ kind: 'junk', timer: 0.4 });
        this.pushFeed(`방해 줄 +${event.count}`, THEME.danger);
      } else if (event.type === 'shake') {
        // 변형이 보내는 흔들림 (레이드: 내 공격이 모선에 맞을 때)
        this.shake = Math.max(this.shake, event.amount);
      } else if (event.type === 'hardDrop') {
        this.shake = Math.max(this.shake, 0.08);
      } else if (event.type === 'lock') {
        if (hardDrop && hardDrop.distance > 0) {
          const type = game?.engine.grid[event.cells[0][1]]?.[event.cells[0][0]] || 'I';
          this.effects.push({ kind: 'trail', cells: event.cells, distance: hardDrop.distance, color: PIECE_COLORS[type], timer: 0.22 });
        }
      }
    }
  }

  advance(deltaSeconds, rpm) {
    this.distance += rpm * deltaSeconds;
    this.rpm = rpm;
    this.time += deltaSeconds;
    this.painter.time = this.time;
    this.shake = Math.max(0, this.shake - deltaSeconds);
    for (const effect of this.effects) effect.timer -= deltaSeconds;
    this.effects = this.effects.filter((effect) => effect.timer > 0);
    for (const particle of this.particles) {
      particle.age += deltaSeconds;
      particle.x += particle.vx * deltaSeconds;
      particle.y += particle.vy * deltaSeconds;
      particle.vx *= 1 - 4 * deltaSeconds;
    }
    this.particles = this.particles.filter((particle) => particle.age < particle.life);
    for (const entry of this.feed) entry.age += deltaSeconds;
    this.feed = this.feed.filter((entry) => entry.age < FEED_SECONDS);
  }

  // 레벨·속도·개인 기록 변화를 알림 피드에 올린다
  watchGame(game, deltaSeconds) {
    if (this.lastLevel !== null && game.level > this.lastLevel) this.pushFeed(`레벨 업!  ·  레벨 ${game.level}`, THEME.accent);
    this.lastLevel = game.level;
    if (!this.beatBest && this.personalBest > 0 && game.variant.rankValue() > this.personalBest) {
      this.beatBest = true;
      this.pushFeed('최고 기록 돌파!', THEME.good);
    }
    const ratio = game.rpm / game.targetRpm;
    const zone = ratio >= 0.9 ? 'boost' : ratio < 0.6 ? 'low' : 'mid';
    this.speedTimer = zone === this.pendingZone ? this.speedTimer + deltaSeconds : 0;
    this.pendingZone = zone;
    if (this.speedTimer > 1.5 && zone !== this.speedState) {
      if (zone === 'boost' && this.speedState !== null) this.pushFeed('목표 속도 도달!', THEME.good);
      if (zone === 'low' && this.speedState !== null) this.pushFeed('속도 저하  ·  페달을 더 빨리', THEME.warn);
      this.speedState = zone;
    }
  }

  // ---------- 배경: 어두운 바탕 + 페달만큼 다가오는 원근 바닥 격자 ----------
  drawBackground() {
    const { context, width, height } = this;
    const gradient = context.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, THEME.bgTop);
    gradient.addColorStop(1, THEME.bgBottom);
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);

    const intensity = Math.min(1, this.rpm / 70);
    const horizon = height * 0.58;
    const vanishX = width / 2;
    context.save();
    context.beginPath();
    context.rect(0, horizon, width, height - horizon);
    context.clip();
    const floor = context.createLinearGradient(0, horizon, 0, height);
    floor.addColorStop(0, withAlpha(THEME.sceneLine, 0));
    floor.addColorStop(1, withAlpha(THEME.sceneLine, 0.05 + intensity * 0.05));
    context.fillStyle = floor;
    context.fillRect(0, horizon, width, height - horizon);
    context.strokeStyle = withAlpha(THEME.sceneLine, 0.07 + intensity * 0.1);
    context.lineWidth = 1;
    for (let i = -24; i <= 24; i++) {
      context.beginPath();
      context.moveTo(vanishX, horizon);
      context.lineTo(vanishX + i * width * 0.12, height);
      context.stroke();
    }
    const travel = (this.distance * 0.012) % 1;
    for (let i = 0; i < 14; i++) {
      const depth = (i + travel) / 14;
      const y = horizon + (height - horizon) * depth ** 2.2;
      context.globalAlpha = depth;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(width, y);
      context.stroke();
    }
    context.restore();
    context.globalAlpha = 1;
    // 지평선의 가는 빛
    const glow = context.createLinearGradient(0, 0, width, 0);
    glow.addColorStop(0, withAlpha(THEME.sceneLine, 0));
    glow.addColorStop(0.5, withAlpha(THEME.sceneLine, 0.25 + intensity * 0.3));
    glow.addColorStop(1, withAlpha(THEME.sceneLine, 0));
    context.fillStyle = glow;
    context.fillRect(0, horizon - 1, width, 2);

    // 위쪽의 가는 사선 장식
    context.strokeStyle = withAlpha(THEME.sceneMark, 0.03);
    context.lineWidth = 1;
    for (let x = -height; x < width; x += 28) {
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x + height * 0.35, height * 0.35);
      context.stroke();
    }

    // 빠르게 달리면 화면 양옆에 속도 선
    if (intensity > 0.75) {
      context.strokeStyle = withAlpha(THEME.sceneMark, (intensity - 0.75) * 0.6);
      for (let i = 0; i < 10; i++) {
        const y = ((i * 0.137 + 0.05) % 1) * height;
        const phase = (this.time * (1.6 + (i % 3) * 0.5) + i * 0.31) % 1;
        const length = width * 0.08 * (0.5 + (i % 4) * 0.25);
        for (const side of [-1, 1]) {
          const startX = side < 0 ? width * 0.18 - phase * width * 0.2 : width * 0.82 + phase * width * 0.2;
          context.beginPath();
          context.moveTo(startX, y);
          context.lineTo(startX + side * length, y);
          context.stroke();
        }
      }
    }
  }

  draw(game, overlay = null, deltaSeconds = 0) {
    // 판이 화면을 통째로 그리는 모드 (다리, js/bridge/bridge-draw.js)
    if (game?.drawScene) {
      const screen = { x: 0, y: 0, width: this.width, height: this.height };
      if (overlay?.scene) overlay.scene(this.painter, screen);
      else game.drawScene(this.painter, screen, overlay, deltaSeconds);
      return;
    }
    const topCells = game ? game.variant.topStripCells() : 0;
    if (topCells !== this.topCells) {
      this.topCells = topCells;
      this.resize();
    }
    if (!game?.variant.drawBackdrop(this.painter, { width: this.width, height: this.height, distance: this.distance, rpm: this.rpm })) this.drawBackground();
    if (!game) return;
    if (!overlay) this.watchGame(game, deltaSeconds);
    const context = this.context;
    const cell = this.cell;
    const shakeX = this.shake > 0 ? Math.sin(this.shake * 90) * cell * 0.12 : 0;
    const shakeY = this.shake > 0 ? Math.cos(this.shake * 70) * cell * 0.06 : 0;
    context.save();
    context.translate(shakeX, shakeY);
    this.drawBoard(game);
    context.restore();
    const layout = { board: this.board, strip: this.strip, leftX: this.leftX, rightX: this.rightX, sideWidth: this.sideWidth, width: this.width, height: this.height };
    if (!game.variant.drawHud(this.painter, layout)) {
      this.drawLeftPanel(game);
      this.drawRightPanel(game);
    }
    game.variant.drawBoardSurround(this.painter, this.board);
    if (this.topCells) game.variant.drawTopStrip(this.painter, this.strip, this.board);
    this.drawParticles();
    // scene: 변형이 화면 전체에 그리는 장면 (레이스 출발 그리드, 최종 순위)
    if (overlay?.scene) overlay.scene(this.painter, { x: 0, y: 0, width: this.width, height: this.height });
    else if (overlay) this.drawOverlay(overlay);
  }

  drawBoard(game) {
    const { context, painter, cell, board } = this;
    const engine = game.engine;
    const warmth = game.variant.frameWarmth();
    const danger = warmth > 0.3;
    const frameColor = danger ? THEME.danger : THEME.accent;
    const pulse = danger ? 0.55 + 0.45 * Math.sin(this.time * 10) : 1;
    // 보드 바탕과 격자
    const pad = cell * 0.25;
    // 변형이 보드 둘레를 직접 그리면 (V6e 우주선 선체) 기본 받침과 모서리 꺾쇠를 그리지 않는다
    const framed = game.variant.drawBoardFrame(painter, board, { warmth, danger, pulse });
    if (!framed) painter.chamfer(board.x - pad, board.y - pad, board.width + pad * 2, board.height + pad * 2, cell * 0.6, THEME.boardFrame, THEME.panelEdge, 1);
    context.fillStyle = THEME.boardBackground;
    context.fillRect(board.x, board.y, board.width, board.height);
    context.strokeStyle = THEME.grid;
    context.lineWidth = 1;
    for (let column = 1; column < BOARD_WIDTH; column++) {
      context.beginPath();
      context.moveTo(board.x + column * cell + 0.5, board.y);
      context.lineTo(board.x + column * cell + 0.5, board.y + board.height);
      context.stroke();
    }
    for (let row = 1; row < BOARD_HEIGHT; row++) {
      context.beginPath();
      context.moveTo(board.x, board.y + row * cell + 0.5);
      context.lineTo(board.x + board.width, board.y + row * cell + 0.5);
      context.stroke();
    }
    // 출발 띠 (숨은 2줄): 조금 어둡게, 아래에 경계선. 블록 전체가 이 띠 안에서 멈추면 끝 (lock out)
    context.fillStyle = THEME.spawnShade;
    context.fillRect(board.x, board.y, board.width, HIDDEN_ROWS * cell);
    context.fillStyle = THEME.spawnLine;
    context.fillRect(board.x, board.y + HIDDEN_ROWS * cell - 1, board.width, 2);
    // 위험하면 보드 가장자리가 붉게 물든다
    if (warmth > 0) {
      const vignette = context.createLinearGradient(0, board.y, 0, board.y + board.height);
      vignette.addColorStop(0, withAlpha(THEME.danger, 0.22 * warmth * pulse));
      vignette.addColorStop(0.35, withAlpha(THEME.danger, 0));
      vignette.addColorStop(1, withAlpha(THEME.danger, 0.12 * warmth * pulse));
      context.fillStyle = vignette;
      context.fillRect(board.x, board.y, board.width, board.height);
    }
    const junkFlash = this.effects.find((effect) => effect.kind === 'junk');
    if (junkFlash) {
      context.fillStyle = withAlpha(THEME.danger, junkFlash.timer * 0.8);
      context.fillRect(board.x, board.y + board.height - cell * 2, board.width, cell * 2);
    }
    const cellX = (column) => board.x + column * cell;
    const cellY = (row) => board.y + row * cell;
    engine.grid.forEach((rowCells, row) => {
      rowCells.forEach((type, column) => type && painter.block(cellX(column), cellY(row), cell, PIECE_COLORS[type]));
    });
    // 세게 떨어뜨린 자국
    for (const effect of this.effects) {
      if (effect.kind !== 'trail') continue;
      const tops = {};
      for (const [x, y] of effect.cells) tops[x] = Math.min(tops[x] ?? Infinity, y);
      for (const [x, y] of Object.entries(tops)) {
        const bottom = cellY(y);
        const top = Math.max(board.y, bottom - effect.distance * cell);
        const trail = context.createLinearGradient(0, top, 0, bottom);
        trail.addColorStop(0, withAlpha(effect.color, 0));
        trail.addColorStop(1, withAlpha(effect.color, (effect.timer / 0.22) * 0.45));
        context.fillStyle = trail;
        context.fillRect(cellX(Number(x)) + cell * 0.1, top, cell * 0.8, bottom - top);
      }
    }
    if (engine.piece) {
      const piece = engine.piece;
      const ghostY = engine.ghostY();
      const cells = pieceCells(piece.type, piece.rotation);
      const color = PIECE_COLORS[piece.type];
      for (const [x, y] of cells) {
        const row = ghostY + y;
        context.fillStyle = withAlpha(color, 0.1);
        context.fillRect(cellX(piece.x + x) + 2, cellY(row) + 2, cell - 4, cell - 4);
        context.strokeStyle = withAlpha(color, 0.7);
        context.lineWidth = 1.5;
        context.strokeRect(cellX(piece.x + x) + 2.5, cellY(row) + 2.5, cell - 5, cell - 5);
      }
      context.shadowColor = withAlpha(color, 0.6);
      context.shadowBlur = LOOK.glow ? cell * 0.4 : 0; // 클린 프로·블록 장난감은 빛 번짐 없음
      for (const [x, y] of cells) {
        const row = piece.y + y;
        painter.block(cellX(piece.x + x), cellY(row), cell, color);
      }
      context.shadowBlur = 0;
    }
    // 줄 지우기: 흰 빛이 가운데에서 양옆으로 사라진다
    for (const effect of this.effects) {
      if (effect.kind !== 'flash') continue;
      const progress = 1 - effect.timer / 0.35;
      const halfWidth = (board.width / 2) * (1 - easeOut(progress));
      context.fillStyle = withAlpha(THEME.flash, 0.9 - progress * 0.5);
      for (const row of effect.rows) {
        context.fillRect(board.x + board.width / 2 - halfWidth, cellY(row), halfWidth * 2, cell);
      }
    }
    game.variant.drawBoardOverlay(painter, board);
    if (framed) return;
    // 모서리 꺾쇠
    context.strokeStyle = frameColor;
    context.globalAlpha = pulse;
    context.lineWidth = 3;
    const arm = cell * 1.1;
    const edge = pad + 1;
    for (const [cornerX, cornerY, dx, dy] of [[board.x - edge, board.y - edge, 1, 1], [board.x + board.width + edge, board.y - edge, -1, 1],
      [board.x - edge, board.y + board.height + edge, 1, -1], [board.x + board.width + edge, board.y + board.height + edge, -1, -1]]) {
      context.beginPath();
      context.moveTo(cornerX, cornerY + dy * arm);
      context.lineTo(cornerX, cornerY);
      context.lineTo(cornerX + dx * arm, cornerY);
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  drawParticles() {
    const context = this.context;
    for (const particle of this.particles) {
      context.globalAlpha = 1 - particle.age / particle.life;
      context.fillStyle = particle.color;
      context.fillRect(particle.x, particle.y, particle.size * Math.sign(particle.vx), 2);
    }
    context.globalAlpha = 1;
  }

  // 큰 알림 (줄 지우기, 추월, 한 바퀴): 보드를 가리지 않도록 왼쪽 칸의 알림 피드 맨 위에 크게.
  // 보드 쪽(오른쪽)에서 미끄러져 들어오고, 끝날 때 흐려진다
  drawHero(effect, rect) {
    const { context, painter, cell } = this;
    const age = effect.duration - effect.timer;
    const enter = easeOut(Math.min(1, age / 0.2));
    const fade = Math.min(1, effect.timer / 0.3);
    const x = rect.x + (1 - enter) * rect.width * 0.5;
    context.save();
    context.beginPath();
    context.rect(rect.x, rect.y - 2, rect.width, rect.height + 4);
    context.clip();
    context.globalAlpha = fade * (0.4 + 0.6 * enter);
    const color = effect.color === THEME.text ? '#ffffff' : effect.color;
    painter.slant(x + rect.height * 0.15, rect.y, rect.width - rect.height * 0.3, rect.height, withAlpha(color, 0.94), 0.15);
    // 제목은 칸 너비에 맞게 줄인다
    const maxWidth = rect.width - cell * 1.1;
    let size = Math.min(0.9, (rect.height / cell) * 0.5);
    context.font = `italic 700 ${Math.round(size * cell)}px ${FONTS.hud}`;
    const measured = context.measureText(effect.title).width;
    if (measured > maxWidth) size *= maxWidth / measured;
    painter.text(effect.title, x + cell * 0.55, rect.y + rect.height * 0.55, { size, display: true, color: '#06090d' });
    if (effect.sub) painter.label(effect.sub, x + cell * 0.55, rect.y + rect.height * 0.85, { size: 0.36, color: 'rgba(6,9,13,0.8)' });
    context.restore();
  }

  drawLeftPanel(game) {
    const { painter, cell, context } = this;
    const left = this.leftX;
    const width = this.sideWidth;
    const right = left + width - cell * 0.5;
    const holdRect = { x: left, y: this.board.y, width, height: cell * 3.6 };
    const holdTop = painter.panel(holdRect, '보관');
    if (game.engine.holdType) {
      painter.piece(game.engine.holdType, left + width / 2, holdTop + cell * 0.9, cell * 0.8, game.engine.holdUsed ? 0.3 : 1);
    }
    const headline = game.variant.headline();
    const usesLevel = game.variant.usesLevel();
    const statsRect = { x: left, y: holdRect.y + holdRect.height + cell * 0.4, width,
      height: cell * ((headline ? 7.85 : 6.9) - (usesLevel ? 0 : 0.95)) };
    let cursorY = painter.panel(statsRect, headline ? headline.label : '점수');
    if (headline) {
      painter.label(headline.unit, right, cursorY + cell * 1.2, { align: 'right', size: 0.5 });
      context.font = `600 ${Math.round(0.5 * cell)}px ${FONTS.hud}`;
      const unitWidth = context.measureText(headline.unit).width + cell * 0.2;
      painter.text(headline.value, right - unitWidth, cursorY + cell * 1.2, { size: 1.45, display: true, align: 'right', color: THEME.text });
    } else {
      painter.text(game.engine.score.toLocaleString('ko-KR'), right, cursorY + cell * 1.2,
        { size: 1.45, display: true, align: 'right', color: THEME.text });
    }
    cursorY += cell * 1.75;
    context.fillStyle = THEME.track;
    context.fillRect(left + cell * 0.5, cursorY, width - cell, 1);
    cursorY += cell * 0.85;
    const row = (label, value, color = THEME.text) => {
      painter.label(label, left + cell * 0.5, cursorY);
      painter.text(value, right, cursorY + cell * 0.05, { size: 0.75, hud: true, weight: 700, align: 'right', color });
      cursorY += cell * 0.95;
    };
    if (headline) row('점수', game.engine.score.toLocaleString('ko-KR'));
    row('지운 줄', String(game.engine.lines));
    if (usesLevel) row('레벨', String(game.level), THEME.accent);
    const remaining = game.variant.remainingSeconds();
    row('시간', `${Math.floor(game.elapsed / 60)}:${String(Math.floor(game.elapsed % 60)).padStart(2, '0')}`);
    painter.label(`${Math.ceil(remaining / 60)}분 남음`, right, cursorY - cell * 0.3, { align: 'right', size: 0.36 });

    // 아래에서부터: 플레이어 카드, 변형 안내, 알림 피드
    const bottom = this.board.y + this.board.height;
    const cardHeight = cell * 2.9;
    const cardRect = { x: left, y: bottom - cardHeight, width, height: cardHeight };
    this.drawPlayerCard(game, cardRect);
    let feedBottom = cardRect.y - cell * 0.4;
    const status = game.variant.statusText();
    if (status) {
      const lines = this.wrapText(status, 0, 0, width - cell * 1.5, 0.52);
      const alertHeight = lines.length * cell * 0.7 + cell * 0.6;
      const alertY = feedBottom - alertHeight;
      const blink = 0.6 + 0.4 * Math.sin(this.time * 8);
      painter.chamfer(left, alertY, width, alertHeight, cell * 0.35, withAlpha(THEME.warn, 0.12), withAlpha(THEME.warn, 0.4 + 0.4 * blink), 1.5);
      context.fillStyle = THEME.warn;
      context.fillRect(left, alertY, cell * 0.18, alertHeight);
      lines.forEach((line, index) => painter.text(line, left + cell * 0.5, alertY + cell * 0.82 + index * cell * 0.7,
        { size: 0.52, weight: 700, color: THEME.warn }));
      feedBottom = alertY - cell * 0.4;
    }
    // 큰 알림이 있으면 피드 맨 위에 (가장 최근 것 하나)
    let feedTop = statsRect.y + statsRect.height + cell * 0.4;
    const hero = this.effects.filter((effect) => effect.kind === 'callout' || effect.kind === 'banner').pop();
    if (hero) {
      const heroHeight = Math.min(cell * 1.6, feedBottom - feedTop);
      if (heroHeight >= cell * 1.1) {
        this.drawHero(hero, { x: left, y: feedTop, width, height: heroHeight });
        feedTop += heroHeight + cell * 0.3;
      }
    }
    this.drawFeed({ x: left, y: feedTop, width, bottom: feedBottom });
  }

  // 알림 피드: 새 알림이 위로, 오래된 것은 흐려진다
  drawFeed(area) {
    const { painter, cell, context } = this;
    const rowHeight = cell * 0.85;
    const space = Math.floor((area.bottom - area.y) / (rowHeight + cell * 0.15));
    context.save();
    context.beginPath();
    context.rect(area.x, area.y - 2, area.width, area.bottom - area.y + 4);
    context.clip();
    this.feed.slice(0, space).forEach((entry, index) => {
      const y = area.y + index * (rowHeight + cell * 0.15);
      const slideIn = easeOut(Math.min(1, entry.age / 0.2));
      const fade = Math.min(1, (FEED_SECONDS - entry.age) / 0.8) * (1 - index * 0.12);
      context.globalAlpha = Math.max(0, fade) * slideIn;
      const x = area.x - (1 - slideIn) * cell * 2;
      painter.slant(x + cell * 0.15, y, area.width - cell * 0.3, rowHeight, THEME.panel, 0.25);
      context.fillStyle = entry.color;
      context.fillRect(x + cell * 0.05, y, 3, rowHeight);
      painter.text('›', x + cell * 0.4, y + rowHeight * 0.72, { size: 0.6, hud: true, weight: 700, color: entry.color });
      painter.text(entry.text, x + cell * 0.8, y + rowHeight * 0.68, { size: 0.45, hud: true, weight: 700, color: entry.color });
    });
    context.restore();
    context.globalAlpha = 1;
  }

  drawPlayerCard(game, rect) {
    const { painter, cell } = this;
    const left = rect.x + cell * 0.5;
    const innerWidth = rect.width - cell;
    painter.panel(rect, null, { accent: THEME.good });
    painter.label('선수', left, rect.y + cell * 0.8);
    painter.text(this.playerLabel || '-', left, rect.y + cell * 1.5, { size: 0.6, weight: 700 });
    const score = game.variant.rankValue();
    if (this.personalBest > 0) {
      const beaten = score > this.personalBest;
      painter.label(beaten ? '최고 기록!' : `최고 ${this.personalBest.toLocaleString('ko-KR')}`, left, rect.y + cell * 2.2,
        { color: beaten ? THEME.good : THEME.quiet });
      painter.label(beaten ? `+${(score - this.personalBest).toLocaleString('ko-KR')}` : `${Math.round((score / this.personalBest) * 100)}%`,
        left + innerWidth, rect.y + cell * 2.2, { align: 'right', color: beaten ? THEME.good : THEME.text });
      painter.bar({ x: left, y: rect.y + cell * 2.4, width: innerWidth, height: cell * 0.14 }, score / this.personalBest, beaten ? THEME.good : THEME.accent);
    } else {
      painter.label('첫 기록 도전', left, rect.y + cell * 2.3);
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
      painter.piece(game.engine.queue[0], left + width / 2, nextTop + cell * 1.1, cell * 0.85);
      for (let i = 1; i < 4; i++) painter.piece(game.engine.queue[i], left + width / 2, nextTop + cell * 1.4 + i * cell * 1.55, cell * 0.55, 0.7);
      panelTop += nextRect.height + cell * 0.4;
    }
    const panelRect = { x: left, y: panelTop, width, height: this.board.y + this.board.height - panelTop };
    game.variant.drawPanel(painter, panelRect);
  }

  // overlay: { title, lines: [], big } — 카운트다운·일시정지. { scene: (painter, screen) => ... } 는 draw 가 따로 부른다
  drawOverlay(overlay) {
    const { context, painter, board, cell } = this;
    context.fillStyle = withAlpha(THEME.scrim, 0.82);
    context.fillRect(board.x, board.y, board.width, board.height);
    const centerX = board.x + board.width / 2;
    let cursorY = board.y + board.height * 0.3;
    if (overlay.big) {
      if (overlay.big !== this.lastBig) {
        this.lastBig = overlay.big;
        this.bigTime = this.time;
      }
      const age = this.time - this.bigTime;
      const enter = easeOut(Math.min(1, age / 0.25));
      context.save();
      context.globalAlpha = enter;
      context.fillStyle = THEME.accent;
      const lineWidth = board.width * 0.7 * enter;
      context.fillRect(centerX - lineWidth / 2, cursorY - cell * 1.6, lineWidth, 2);
      context.fillRect(centerX - lineWidth / 2, cursorY + cell * 2.3, lineWidth, 2);
      painter.text(overlay.big, centerX, cursorY + cell * 1.7, { size: 4 - enter * 0.6 + 0.6, display: true, align: 'center', color: THEME.text, glow: THEME.accent });
      context.restore();
      cursorY += cell * 4;
    }
    if (overlay.title) {
      painter.text(overlay.title, centerX, cursorY, { size: 0.8, display: true, align: 'center', color: THEME.accent, spacing: 0.03 });
      cursorY += cell * 1.2;
    }
    for (const line of overlay.lines || []) {
      this.wrapText(line, centerX, cursorY, board.width - cell * 1.2, 0.5).forEach((part) => {
        painter.text(part, centerX, cursorY, { size: 0.5, weight: 500, align: 'center', color: THEME.quiet });
        cursorY += cell * 0.78;
      });
      cursorY += cell * 0.2;
    }
  }

  wrapText(words, x, y, maxWidth, size) {
    const context = this.context;
    context.font = `700 ${Math.round(size * this.cell)}px ${FONTS.body}`;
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
