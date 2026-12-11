// 다리 모드 화면: 위 = 다리 장면 (판자, 걷는 친구, 낭떠러지), 아래 = 넓은 보드 하나, 양옆 = 내 홀드·페달 | 다음 블록.
// 보드: 구역 경계는 점선, 내 구역은 살짝 밝게. 팀원의 떨어지는 블록은 반투명 + 그 사람 색 테두리 + 번호표.
import { THEME, withAlpha } from '../draw.js';
import { BRIDGE, BOARD_ROWS, FOG_TOP, cellsOf } from './rules.js';

// 위험 요소 글 (알림 / 시작). mine = 내가 걸렸을 때, others = 팀원이 걸렸을 때
const HAZARD_WORDS = {
  fog: { title: '안개', mine: '내 구역 아래가 안 보여요 · 친구가 알려 줘요', others: '그 친구는 아래가 안 보여요 · 알려 주세요!' },
  weird: { title: '괴상한 조각', mine: '다음 블록이 이상한 모양! · 놓을 자리를 찾아요', others: '큰 조각이 와요 · 자리를 같이 찾아 주세요' },
};
// 안개 구름 색 (테마와 상관없이 같은 구름)
const FOG_COLOR = '#d5dde6';
const FOG_SHADE = '#aab6c4';
const FOG_LABEL = '#6f7d8c';

const STRIP_ROWS = 5;
const SIDE_CELLS = 4.4;
const GAP_CELLS = 0.5;
const CLEAR_WORDS = ['', '한 줄', '두 줄!', '세 줄!!', '네 줄!!!'];
const WOOD = '#b07a45';
const WOOD_DARK = '#6e4626';
// 지운 줄 → 다리 판자: 줄이 가운데로 오므라들어 판자가 되고 (SQUEEZE), 다리 끝으로 날아가 놓인다 (FLY)
const SQUEEZE = 0.3;
const FLY = 0.6;
const ROW_STAGGER = 0.08;
const easeOut = (p) => 1 - (1 - Math.max(0, Math.min(1, p))) ** 3;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export class BridgeView {
  constructor(game) {
    this.game = game;
    this.time = 0;
    this.effects = [];    // { kind, until, ... }
    this.particles = [];
    this.plankBorn = {};  // 판자 번호 → 생긴 시각
    this.plankFlown = {}; // 판자 번호 → 지운 줄이 날아와 놓였는가 (그러면 위에서 떨어지지 않고 살짝 내려앉는다)
    this.flightLands = 0; // 날아가는 판자가 다리에 닿는 시각 (그때까지 새 판자는 숨긴다)
    this.shake = 0;
  }

  // 내 태블릿의 사건 (js/bridge/client.js) → 효과
  take(events) {
    for (const event of events) {
      if (event.type === 'clear') {
        const count = Math.min(4, event.rows.length);
        const who = this.game.players.find((player) => player.id === event.by);
        this.effects.push({ kind: 'callout', text: CLEAR_WORDS[count], sub: `판자 +${event.planks}`, color: who?.color || THEME.accent,
          start: this.time, until: this.time + 1.4 });
        this.shake = Math.max(this.shake, 0.12 + count * 0.04);
        this.burst(event.rows, who?.color || THEME.accent);
        // 지운 줄마다 판자 하나가 다리 끝으로 날아간다. 판자 수가 줄 수보다 많으면 (여러 줄 한 번에) 그만큼 나눠 맡는다
        const bridgeEnd = this.game.me.bridge.planks;
        const share = event.planks / Math.max(1, event.rows.length);
        event.rows.forEach((row, index) => {
          const start = this.time + index * ROW_STAGGER;
          this.effects.push({ kind: 'plankFlight', row, cells: event.contents?.[index] || [], start, until: start + SQUEEZE + FLY,
            target: bridgeEnd + (index + 0.5) * share - 0.5, span: share });
        });
        this.flightLands = Math.max(this.flightLands, this.time + (event.rows.length - 1) * ROW_STAGGER + SQUEEZE + FLY);
      } else if (event.type === 'planks') {
        // 판자는 날아온 줄이 닿을 때 놓인다 (날아오는 것이 없으면 바로)
        const flown = this.flightLands > this.time;
        const base = flown ? this.flightLands : this.time;
        for (let i = Math.floor(event.from); i < event.to; i++) {
          this.plankBorn[i] = base + (i - event.from) * (flown ? 0.03 : 0.08);
          if (flown) this.plankFlown[i] = true;
        }
      } else if (event.type === 'wipe') {
        // 구역이 꼭대기까지 차서 비워짐: 칸들이 아래로 쏟아지고 구역이 붉게 번쩍
        const who = this.game.players[event.zone];
        this.effects.push({ kind: 'wipe', start: this.time, until: this.time + 0.7, from: event.start, to: event.end });
        this.effects.push({ kind: 'falling', cells: event.cells, start: this.time, until: this.time + 0.9 });
        if (event.mine) {
          this.effects.push({ kind: 'callout', text: '구역 비움', sub: '다시 채워요!', color: THEME.danger, start: this.time, until: this.time + 1.4 });
          this.shake = Math.max(this.shake, 0.3);
        } else {
          this.effects.push({ kind: 'tagpop', zone: event.zone, color: who?.color || THEME.text, start: this.time, until: this.time + 1.2 });
        }
      } else if (event.type === 'merged') {
        // 겹쳐서 버려진 내 칸: 그 자리에서 흐려지며 사라진다
        this.effects.push({ kind: 'merged', cells: event.cells, pieceType: event.pieceType, start: this.time, until: this.time + 0.5 });
      } else if (event.type === 'landed') {
        const who = this.game.players.find((player) => player.id === event.player);
        this.effects.push({ kind: 'landed', cells: event.cells, color: who?.color || THEME.text, start: this.time, until: this.time + 0.35 });
      } else if (event.type === 'place') {
        this.shake = Math.max(this.shake, 0.05);
      } else if (event.type === 'hazard') {
        // 알림: 누구에게 무엇이 오는지. 시작: 내가 걸렸으면 한 번 더 크게
        const who = this.game.players.find((player) => player.id === event.hazard.target);
        const words = HAZARD_WORDS[event.hazard.kind];
        if (!who || !words) continue;
        if (event.phase === 'warn') {
          this.effects.push({ kind: 'callout', text: event.mine ? `곧 ${words.title}!` : `${who.label}번에게 ${words.title}`,
            sub: event.mine ? words.mine : words.others, color: who.color, start: this.time, until: this.time + 2.4 });
        } else if (event.mine) {
          this.shake = Math.max(this.shake, 0.2);
        }
      }
    }
  }

  burst(rows, color) {
    this.pendingBurst = { rows, color };
  }

  // 보드 칸 값(놓은 사람 번호) → 그 사람 색. 다리 모드에서는 블록 종류와 상관없이 사람마다 한 색
  colorOf(owner) { return this.game.players[Number(owner)]?.color || THEME.quiet; }

  layout(screen) {
    const columns = this.game.width;
    const rows = BOARD_ROWS; // 숨은 2줄(블록이 나오는 자리)까지 그린다: 새 블록이 처음부터 다 보인다
    const cell = Math.floor(Math.min((screen.height * 0.95) / (rows + STRIP_ROWS + 0.6), (screen.width * 0.98) / (columns + 2 * (SIDE_CELLS + GAP_CELLS))));
    const totalHeight = (rows + STRIP_ROWS + 0.6) * cell;
    const top = Math.round((screen.height - totalHeight) / 2);
    const board = { x: Math.round((screen.width - columns * cell) / 2), y: Math.round(top + (STRIP_ROWS + 0.6) * cell), width: columns * cell, height: rows * cell };
    const sideWidth = SIDE_CELLS * cell;
    const left = board.x - GAP_CELLS * cell - sideWidth;
    const right = board.x + board.width + GAP_CELLS * cell;
    const strip = { x: left, y: top, width: right + sideWidth - left, height: STRIP_ROWS * cell };
    return { cell, board, strip, left, right, sideWidth };
  }

  draw(painter, screen, overlay = null, deltaSeconds = 0, fallT = null) {
    this.time += deltaSeconds;
    this.frameDelta = deltaSeconds;
    this.shake = Math.max(0, this.shake - deltaSeconds);
    const savedUnit = painter.unit;
    const layout = this.layout(screen);
    painter.unit = layout.cell;
    this.drawSky(painter, screen);
    this.drawStrip(painter, layout, fallT);
    const context = painter.context;
    context.save();
    if (this.shake > 0) context.translate(Math.sin(this.shake * 90) * layout.cell * 0.1, Math.cos(this.shake * 70) * layout.cell * 0.05);
    this.drawBoard(painter, layout);
    context.restore();
    this.drawSides(painter, layout);
    this.drawFlights(painter, layout);
    this.drawCallouts(painter, layout);
    if (overlay && !overlay.scene) this.drawOverlay(painter, layout, overlay);
    this.effects = this.effects.filter((effect) => effect.until > this.time);
    painter.unit = savedUnit;
  }

  drawSky(painter, screen) {
    const context = painter.context;
    const gradient = context.createLinearGradient(0, 0, 0, screen.height);
    gradient.addColorStop(0, THEME.deepTop);
    gradient.addColorStop(1, THEME.deepBottom);
    context.fillStyle = gradient;
    context.fillRect(0, 0, screen.width, screen.height);
  }

  // ---------- 다리 장면 ----------
  drawStrip(painter, { strip, cell }, fallT) {
    const context = painter.context;
    const client = this.game.me;
    const bridge = client.bridge;
    const walked = client.walkedNow();
    const planks = bridge.planks;
    const atEdge = walked >= planks - 0.001 && bridge.status === 'running';
    const edgeTime = atEdge ? bridge.edge + bridge.since : 0;
    context.save();
    context.beginPath();
    context.rect(strip.x, strip.y, strip.width, strip.height);
    context.clip();
    // 하늘과 먼 산 (걸은 만큼 천천히 흐른다)
    const sky = context.createLinearGradient(0, strip.y, 0, strip.y + strip.height);
    sky.addColorStop(0, THEME.skyTop);
    sky.addColorStop(1, THEME.skyBottom);
    context.fillStyle = sky;
    context.fillRect(strip.x, strip.y, strip.width, strip.height);
    const groundY = strip.y + strip.height * 0.66;
    context.fillStyle = THEME.hills;
    for (let i = -1; i < 12; i++) {
      const span = strip.width / 5;
      const baseX = strip.x + ((i * span - walked * cell * 0.15) % (span * 12) + span * 12) % (span * 12) - span;
      context.beginPath();
      context.moveTo(baseX, groundY);
      context.lineTo(baseX + span * 0.5, groundY - strip.height * (0.3 + 0.2 * ((i * 7) % 3) / 2));
      context.lineTo(baseX + span, groundY);
      context.fill();
    }
    // 낭떠러지 아래 어둠
    const chasm = context.createLinearGradient(0, groundY, 0, strip.y + strip.height);
    chasm.addColorStop(0, THEME.chasmTop);
    chasm.addColorStop(1, THEME.chasmBottom);
    context.fillStyle = chasm;
    context.fillRect(strip.x, groundY, strip.width, strip.height);

    const plankWidth = cell * 0.8;
    const walkerX = strip.x + strip.width * 0.3;
    const plankX = (index) => walkerX + (index - walked) * plankWidth;
    // 출발 절벽
    const cliffRight = plankX(0);
    if (cliffRight > strip.x) {
      context.fillStyle = THEME.rock;
      context.fillRect(strip.x, groundY, cliffRight - strip.x, strip.height);
      context.fillStyle = THEME.rockTop;
      context.fillRect(strip.x, groundY, cliffRight - strip.x, cell * 0.15);
    }
    // 판자
    const first = Math.max(0, Math.floor(walked - (walkerX - strip.x) / plankWidth) - 1);
    const last = Math.min(planks, Math.ceil(walked + (strip.x + strip.width - walkerX) / plankWidth) + 1);
    const plankHeight = cell * 0.28;
    for (let index = first; index < last; index++) {
      const born = this.plankBorn[index];
      const age = born === undefined ? 1 : (this.time - born) / 0.35;
      if (age < 0) continue;
      const drop = (1 - easeOut(age)) * (this.plankFlown[index] ? cell * 0.4 : strip.height * 0.6);
      const x = plankX(index);
      context.fillStyle = WOOD;
      context.fillRect(x + 1, groundY - drop, plankWidth - 2, plankHeight);
      context.fillStyle = WOOD_DARK;
      context.fillRect(x + 1, groundY - drop + plankHeight * 0.7, plankWidth - 2, plankHeight * 0.3);
      if (age < 1) {
        context.fillStyle = withAlpha('#ffe3a0', 1 - age);
        context.fillRect(x + 1, groundY - drop, plankWidth - 2, plankHeight);
      }
      // 기둥과 밧줄 (판자 4개마다)
      if (index % 4 === 0) {
        context.fillStyle = WOOD_DARK;
        context.fillRect(x - cell * 0.05, groundY - cell * 0.75 - drop, cell * 0.1, cell * 0.75);
      }
      // 10m 마다 깃발
      if (index > 0 && index % 10 === 0) {
        context.fillStyle = THEME.quiet;
        context.fillRect(x, groundY - cell * 1.6, 2, cell * 1.6);
        context.fillStyle = THEME.good;
        context.beginPath();
        context.moveTo(x + 2, groundY - cell * 1.6);
        context.lineTo(x + cell * 0.7, groundY - cell * 1.35);
        context.lineTo(x + 2, groundY - cell * 1.1);
        context.fill();
        painter.text(`${index}`, x + cell * 0.1, groundY - cell * 1.7, { size: 0.4, hud: true, color: THEME.good });
      }
    }
    // 밧줄
    if (last > first) {
      context.strokeStyle = withAlpha(WOOD, 0.7);
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(Math.max(strip.x, plankX(first)), groundY - cell * 0.6);
      context.lineTo(plankX(last), groundY - cell * 0.6);
      context.stroke();
    }
    // 아직 없는 판자 자리 (점선)
    context.setLineDash([3, 3]);
    context.strokeStyle = withAlpha(THEME.danger, 0.5);
    for (let index = planks; index < planks + 3; index++) {
      const x = plankX(index);
      if (x > strip.x + strip.width) break;
      context.strokeRect(x + 1.5, groundY + 0.5, plankWidth - 3, plankHeight);
    }
    context.setLineDash([]);
    // 걷는 친구
    const left = planks - walked;
    this.drawWalker(painter, walkerX, groundY, cell, atEdge, edgeTime, fallT);
    context.restore();
    // 글: 걸은 거리, 남은 다리
    painter.text(`${Math.floor(walked)}`, strip.x + cell * 0.4, strip.y + cell * 1.25, { size: 1.2, display: true, color: THEME.text });
    painter.label('m', strip.x + cell * 0.45 + String(Math.floor(walked)).length * cell * 0.72, strip.y + cell * 1.25, { size: 0.5 });
    const leftColor = left > 6 ? THEME.good : left > 2.5 ? THEME.warn : THEME.danger;
    painter.text(`${Math.max(0, Math.ceil(left))}`, strip.x + strip.width - cell * 0.4, strip.y + cell * 1.25, { size: 1.2, display: true, align: 'right', color: leftColor,
      glow: left <= 2.5 ? THEME.danger : null });
    painter.label('남은 다리', strip.x + strip.width - cell * 0.4, strip.y + cell * 1.85, { align: 'right', color: leftColor });
  }

  drawWalker(painter, x, groundY, cell, atEdge, edgeTime, fallT) {
    const context = painter.context;
    const fall = fallT === null ? 0 : fallT;
    const y = groundY + (fall > 0 ? (fall * fall * 4) * cell : 0);
    const stride = atEdge || fall > 0 ? 0 : Math.sin(this.time * 8) * 0.35;
    const wobble = atEdge ? Math.sin(this.time * 14) * 0.25 : 0;
    context.save();
    context.translate(x, y);
    context.rotate(wobble + (fall > 0 ? fall * 2 : 0));
    context.strokeStyle = THEME.text;
    context.lineWidth = Math.max(2, cell * 0.12);
    context.lineCap = 'round';
    const hip = -cell * 0.6;
    // 다리
    context.beginPath();
    context.moveTo(0, hip);
    context.lineTo(Math.sin(stride) * cell * 0.35, 0);
    context.moveTo(0, hip);
    context.lineTo(-Math.sin(stride) * cell * 0.35, 0);
    // 몸통과 팔
    context.moveTo(0, hip);
    context.lineTo(0, hip - cell * 0.6);
    const arm = atEdge ? -1.2 + Math.sin(this.time * 18) * 0.6 : stride;
    context.moveTo(0, hip - cell * 0.5);
    context.lineTo(Math.sin(arm) * cell * 0.35, hip - cell * 0.5 + Math.cos(arm) * cell * 0.3 * (atEdge ? -1 : 1));
    context.moveTo(0, hip - cell * 0.5);
    context.lineTo(-Math.sin(arm) * cell * 0.35, hip - cell * 0.5 + Math.cos(arm) * cell * 0.3 * (atEdge ? -1 : 1));
    context.stroke();
    context.fillStyle = THEME.accent;
    context.beginPath();
    context.arc(0, hip - cell * 0.85, cell * 0.25, 0, Math.PI * 2);
    context.fill();
    context.restore();
    // 끝에서 버티는 중: 느낌표와 남은 시간 고리
    if (atEdge && fall === 0) {
      const share = clamp(1 - edgeTime / BRIDGE.EDGE_GRACE, 0, 1);
      const cx = x;
      const cy = groundY - cell * 2.3;
      context.fillStyle = withAlpha(THEME.danger, 0.25);
      context.beginPath();
      context.arc(cx, cy, cell * 0.45, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = THEME.danger;
      context.lineWidth = 3;
      context.beginPath();
      context.arc(cx, cy, cell * 0.45, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
      context.stroke();
      painter.text('!', cx, cy + cell * 0.22, { size: 0.65, display: true, align: 'center', color: THEME.danger });
    }
  }

  // ---------- 보드 ----------
  drawBoard(painter, { board, cell }) {
    const context = painter.context;
    const game = this.game;
    const client = game.me;
    const mine = game.players[0].color;
    const hidden = BRIDGE.HIDDEN_ROWS;
    const cellX = (x) => board.x + x * cell;
    const cellY = (y) => board.y + y * cell;
    const left = client.bridge.planks - client.walkedNow();
    const danger = clamp(1 - left / 3, 0, 1);
    const pulse = 0.6 + 0.4 * Math.sin(this.time * 10);
    painter.chamfer(board.x - cell * 0.25, board.y - cell * 0.25, board.width + cell * 0.5, board.height + cell * 0.5, cell * 0.6, THEME.boardFrame,
      danger > 0 ? withAlpha(THEME.danger, 0.4 + 0.6 * danger * pulse) : THEME.panelEdge, danger > 0 ? 2 : 1);
    context.fillStyle = THEME.boardBackground;
    context.fillRect(board.x, board.y, board.width, board.height);
    // 내 구역
    const zone = client.zone;
    context.fillStyle = withAlpha(game.players[0].color, 0.05);
    context.fillRect(cellX(zone.start), board.y, (zone.end - zone.start) * cell, board.height);
    // 격자
    context.strokeStyle = THEME.grid;
    context.lineWidth = 1;
    for (let x = 1; x < game.width; x++) {
      context.beginPath();
      context.moveTo(cellX(x) + 0.5, board.y);
      context.lineTo(cellX(x) + 0.5, board.y + board.height);
      context.stroke();
    }
    for (let y = 1; y < BOARD_ROWS; y++) {
      context.beginPath();
      context.moveTo(board.x, board.y + y * cell + 0.5);
      context.lineTo(board.x + board.width, board.y + y * cell + 0.5);
      context.stroke();
    }
    // 출발 띠 (숨은 2줄): 조금 어둡게, 아래에 경계선. 여기까지 쌓이면 그 구역은 비워진다
    context.fillStyle = THEME.spawnShade;
    context.fillRect(board.x, board.y, board.width, hidden * cell);
    context.fillStyle = THEME.spawnLine;
    context.fillRect(board.x, board.y + hidden * cell - 1, board.width, 2);
    // 구역 경계 (점선)과 아래 색 띠
    context.setLineDash([4, 6]);
    context.strokeStyle = THEME.line;
    for (const other of game.clients) {
      if (other.zone.start === 0) continue;
      context.beginPath();
      context.moveTo(cellX(other.zone.start) + 0.5, board.y);
      context.lineTo(cellX(other.zone.start) + 0.5, board.y + board.height);
      context.stroke();
    }
    context.setLineDash([]);
    for (const [index, other] of game.clients.entries()) {
      const color = game.players[index].color;
      context.fillStyle = withAlpha(color, index === 0 ? 0.9 : 0.45);
      context.fillRect(cellX(other.zone.start) + 2, board.y + board.height + cell * 0.12, (other.zone.end - other.zone.start) * cell - 4, cell * 0.12);
    }
    // 확정 칸 + 내 예상 칸
    for (let y = 0; y < BOARD_ROWS; y++) {
      for (let x = 0; x < game.width; x++) {
        const type = client.grid[y][x];
        if (type) painter.block(cellX(x), cellY(y), cell, this.colorOf(type));
      }
    }
    for (const lock of client.pending) {
      for (const [x, y] of lock.cells) painter.block(cellX(x), cellY(y), cell, mine, 0.85);
    }
    // 효과: 줄 번쩍, 팀원 블록 착지, 내 블록 밀려 올라감
    for (const effect of this.effects) {
      const p = (this.time - effect.start) / (effect.until - effect.start);
      if (effect.kind === 'flash') {
        context.fillStyle = withAlpha(THEME.flash, 0.75 * (1 - p));
        for (const row of effect.rows) context.fillRect(board.x, cellY(row), board.width, cell);
      } else if (effect.kind === 'landed') {
        context.strokeStyle = withAlpha(effect.color, 1 - p);
        context.lineWidth = 2;
        for (const [x, y] of effect.cells) context.strokeRect(cellX(x) + 1, cellY(y) + 1, cell - 2, cell - 2);
      } else if (effect.kind === 'wipe') {
        context.fillStyle = withAlpha(THEME.danger, 0.45 * (1 - p));
        context.fillRect(cellX(effect.from), board.y, (effect.to - effect.from) * cell, board.height);
      } else if (effect.kind === 'falling') {
        // 비워진 칸이 아래로 떨어지며 흐려진다
        const drop = p * p * cell * 8;
        for (const [x, y, type] of effect.cells) {
          painter.block(cellX(x), cellY(y) + drop, cell, this.colorOf(type), 0.8 * (1 - p));
        }
      } else if (effect.kind === 'tagpop') {
        const zone = game.clients[effect.zone].zone;
        painter.text('비움!', cellX(zone.center), board.y + board.height * 0.5 - p * cell, { size: 0.7, display: true, align: 'center', color: withAlpha(effect.color, 1 - p) });
      } else if (effect.kind === 'merged') {
        // 버려진 칸: 조금 작아지며 흐려진다 (그 자리 블록 위에 겹쳐 보인다)
        const shrink = cell * 0.25 * p;
        for (const [x, y] of effect.cells) {
          painter.block(cellX(x) + shrink, cellY(y) + shrink, cell - shrink * 2, mine, 0.6 * (1 - p));
        }
      }
    }
    // 팀원의 떨어지는 블록
    for (const [index, other] of game.clients.entries()) {
      if (index === 0) continue;
      const known = client.remote[other.id];
      if (!known?.piece) continue;
      const color = game.players[index].color;
      const cells = cellsOf(known.piece);
      for (const [x, y] of cells) {
        painter.block(cellX(x), cellY(y), cell, color, 0.42);
        context.strokeStyle = withAlpha(color, 0.9);
        context.lineWidth = 2;
        context.strokeRect(cellX(x) + 1.5, cellY(y) + 1.5, cell - 3, cell - 3);
      }
      this.drawTag(painter, cells, cellX, cellY, cell, game.players[index].label, color);
    }
    // 내 블록: 그림자 + 블록 + 표
    const piece = client.pilot.piece;
    if (piece) {
      const grid = client.collisionGrid();
      const ghost = { ...piece, y: client.pilot.ghostY(grid) };
      context.strokeStyle = withAlpha(mine, 0.6);
      context.lineWidth = 1.5;
      for (const [x, y] of cellsOf(ghost)) context.strokeRect(cellX(x) + 2.5, cellY(y) + 2.5, cell - 5, cell - 5);
      const cells = cellsOf(piece);
      for (const [x, y] of cells) painter.block(cellX(x), cellY(y), cell, mine);
      this.drawTag(painter, cells, cellX, cellY, cell, '나', game.players[0].color);
    }
    // 줄 지울 때 튀는 조각
    if (this.pendingBurst) {
      for (const row of this.pendingBurst.rows) {
        for (let i = 0; i < 24; i++) {
          this.particles.push({ x: board.x + Math.random() * board.width, y: cellY(row) + Math.random() * cell,
            vx: (Math.random() - 0.5) * cell * 10, vy: -Math.random() * cell * 8, color: Math.random() < 0.5 ? '#ffffff' : this.pendingBurst.color,
            size: cell * (0.2 + Math.random() * 0.3), age: 0, life: 0.4 + Math.random() * 0.3 });
        }
      }
      this.pendingBurst = null;
    }
    for (const particle of this.particles) {
      particle.age += this.frameDelta;
      particle.x += particle.vx * this.frameDelta;
      particle.y += particle.vy * this.frameDelta;
      particle.vy += cell * 25 * this.frameDelta;
      context.globalAlpha = clamp(1 - particle.age / particle.life, 0, 1);
      context.fillStyle = particle.color;
      context.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    context.globalAlpha = 1;
    this.particles = this.particles.filter((particle) => particle.age < particle.life);
    this.drawHazards(painter, board, cell, cellX, cellY);
  }

  // 위험 요소: 알림 중이면 그 구역 테두리가 깜빡이고 위에 남은 초. 안개는 걸린 사람 태블릿에서만 아래쪽을 덮는다
  // (팀원 태블릿에는 옅은 안개 + 글자만: 그 친구가 못 보는 곳을 알려 줄 수 있게)
  drawHazards(painter, board, cell, cellX, cellY) {
    const game = this.game;
    const context = painter.context;
    for (const hazard of game.me.hazards) {
      const index = game.players.findIndex((player) => player.id === hazard.target);
      const words = HAZARD_WORDS[hazard.kind];
      if (index < 0 || !words) continue;
      const zone = game.clients[index].zone;
      const x = cellX(zone.start);
      const width = (zone.end - zone.start) * cell;
      const color = game.players[index].color;
      const mine = index === 0;
      if (hazard.warn > 0) {
        const blink = 0.5 + 0.5 * Math.sin(this.time * 12);
        context.strokeStyle = withAlpha(color, 0.4 + 0.6 * blink);
        context.lineWidth = 3;
        context.strokeRect(x + 1.5, board.y + 1.5, width - 3, board.height - 3);
        painter.text(`${words.title} ${Math.ceil(hazard.warn)}`, x + width / 2, board.y + cell * 1.4,
          { size: 0.55, display: true, align: 'center', color });
        continue;
      }
      if (hazard.kind === 'fog') {
        const top = cellY(FOG_TOP);
        const height = board.y + board.height - top;
        const fade = clamp(hazard.left / 0.6, 0, 1); // 끝날 때 걷힌다
        if (mine) this.drawFog(context, x, top, width, height, cell, fade);
        else {
          context.fillStyle = withAlpha(FOG_COLOR, 0.28 * fade);
          context.fillRect(x, top, width, height);
        }
        context.globalAlpha = fade;
        painter.text(mine ? '안개' : `안개 · ${game.players[index].label}번은 안 보여요`, x + width / 2, top + cell * 0.75,
          { size: mine ? 0.6 : 0.4, display: mine, hud: true, weight: 700, align: 'center', color: mine ? FOG_LABEL : color });
        context.globalAlpha = 1;
      } else if (hazard.kind === 'weird') {
        painter.text(words.title, x + width / 2, board.y + cell * 1.4, { size: 0.5, display: true, align: 'center', color });
      }
    }
  }

  // 안개 구름: 안개 줄 위로 한 칸만큼 흐리게 번지고, 안개 줄부터는 불투명. 둥근 덩어리가 천천히 옆으로 흐른다
  drawFog(context, x, y, width, height, cell, fade) {
    context.save();
    context.beginPath();
    context.rect(x, y - cell, width, height + cell);
    context.clip();
    context.globalAlpha = fade;
    const edge = context.createLinearGradient(0, y - cell, 0, y);
    edge.addColorStop(0, withAlpha(FOG_COLOR, 0));
    edge.addColorStop(1, FOG_COLOR);
    context.fillStyle = edge;
    context.fillRect(x, y - cell, width, cell);
    context.fillStyle = FOG_COLOR; // 불투명: 안개 속 칸은 전혀 보이지 않는다
    context.fillRect(x, y, width, height);
    for (let i = 0; i < 9; i++) {
      const drift = ((this.time * cell * (0.3 + (i % 3) * 0.15) + i * width * 0.37) % (width + cell * 4)) - cell * 2;
      const puffY = y + ((i * 0.41) % 1) * height;
      context.fillStyle = withAlpha(i % 2 ? '#ffffff' : FOG_SHADE, 0.35);
      context.beginPath();
      context.arc(x + drift, puffY, cell * (1.2 + (i % 4) * 0.4), 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }

  drawTag(painter, cells, cellX, cellY, cell, label, color) {
    const top = Math.min(...cells.map(([, y]) => y));
    const xs = cells.map(([x]) => x);
    const cx = cellX((Math.min(...xs) + Math.max(...xs) + 1) / 2);
    const y = Math.max(cellY(0) - cell * 0.6, cellY(top) - cell * 0.75);
    const width = cell * (label.length > 1 ? 1.1 : 0.8);
    painter.roundRect(cx - width / 2, y, width, cell * 0.58, cell * 0.15, color);
    painter.text(label, cx, y + cell * 0.45, { size: 0.42, weight: 800, align: 'center', color: '#0b1016' });
  }

  // ---------- 양옆 ----------
  drawSides(painter, { left, right, sideWidth, board, cell }) {
    const game = this.game;
    const pilot = game.me.pilot;
    // 왼쪽: 홀드, 페달
    let y = painter.panel({ x: left, y: board.y, width: sideWidth, height: cell * 3.6 }, '홀드');
    if (pilot.holdType) painter.piece(pilot.holdType, left + sideWidth / 2, y + cell * 1.1, cell * 0.7, pilot.holdUsed ? 0.35 : 1, game.players[0].color);
    const gear = game.me.gear;
    const gaugeTop = board.y + cell * 4;
    const gaugeHeight = board.height - cell * 4;
    y = painter.panel({ x: left, y: gaugeTop, width: sideWidth, height: gaugeHeight }, '페달');
    // 페달 막대: 숫자·눈금 없이 하나뿐. 최근 몇 초 동안 밟은 만큼 천천히 차오르고 (블록이 떨어지는 빠르기와 같은 값),
    // 목표 속도면 꽉 찬다. 목표보다 빠르면 반짝인다. 색: 빨강 → 노랑 → 초록
    const barWidth = cell * 1.6;
    const barX = left + (sideWidth - barWidth) / 2;
    const barTop = y + cell * 0.3;
    const barHeight = gaugeTop + gaugeHeight - barTop - cell * 1.6;
    const context = painter.context;
    painter.roundRect(barX, barTop, barWidth, barHeight, cell * 0.3, THEME.track);
    const shown = clamp(gear, 0, 1);
    const color = gear >= 0.85 ? THEME.good : gear >= 0.55 ? THEME.warn : THEME.danger;
    if (shown > 0.01) painter.roundRect(barX, barTop + barHeight * (1 - shown), barWidth, barHeight * shown, cell * 0.3, color);
    if (gear > 1.05) {
      context.globalAlpha = 0.25 + 0.25 * Math.sin(this.time * 8);
      painter.roundRect(barX, barTop, barWidth, barHeight, cell * 0.3, '#ffffff');
      context.globalAlpha = 1;
    }
    // 팀
    const teamY = gaugeTop + gaugeHeight - cell * 1.15;
    game.players.forEach((player, index) => {
      const x = left + cell * 0.6 + index * cell * 0.62;
      painter.roundRect(x, teamY, cell * 0.5, cell * 0.5, cell * 0.12, player.color);
      painter.text(player.label === '나' ? '나' : player.label, x + cell * 0.25, teamY + cell * 0.38, { size: 0.32, weight: 800, align: 'center', color: '#0b1016' });
    });
    // 오른쪽: 다음 블록
    y = painter.panel({ x: right, y: board.y, width: sideWidth, height: cell * 8.6 }, '다음');
    pilot.queue.slice(0, 3).forEach((type, index) => painter.piece(type, right + sideWidth / 2, y + cell * (1.1 + index * 2.3), cell * (index ? 0.55 : 0.75), index ? 0.7 : 1, game.players[0].color));
    // 오른쪽 아래: 팀 줄
    const statsY = board.y + cell * 9;
    painter.panel({ x: right, y: statsY, width: sideWidth, height: cell * 3 }, '팀 줄');
    painter.text(`${game.referee.stats.lines}`, right + cell * 0.6, statsY + cell * 2.5, { size: 1.1, display: true, color: THEME.text });
  }

  // 다리 판자 자리 (화면 좌표): 걷는 친구 기준 (drawStrip 과 같은 계산)
  plankSpot({ strip, cell }, index) {
    const walked = this.game.me.walkedNow();
    const plankWidth = cell * 0.8;
    const walkerX = strip.x + strip.width * 0.3;
    const x = walkerX + (index - walked) * plankWidth;
    return { x: Math.min(x, strip.x + strip.width - plankWidth), y: strip.y + strip.height * 0.66, width: plankWidth, height: cell * 0.28 };
  }

  // 지운 줄이 판자가 되어 다리로 날아간다
  drawFlights(painter, layout) {
    const { board, cell } = layout;
    const context = painter.context;
    for (const effect of this.effects) {
      if (effect.kind !== 'plankFlight') continue;
      const t = this.time - effect.start;
      if (t < 0) continue;
      const rowY = board.y + effect.row * cell;
      const centerX = board.x + board.width / 2;
      const spot = this.plankSpot(layout, effect.target);
      const plankWidth = spot.width * Math.max(1, effect.span);
      if (t < SQUEEZE) {
        // 줄이 가운데로 오므라들며 나무색이 된다 (칸은 놓은 사람 색)
        const p = easeOut(t / SQUEEZE);
        const scale = 1 - p * (1 - (plankWidth * 1.4) / board.width);
        const height = cell * (1 - 0.55 * p);
        const top = rowY + (cell - height) / 2;
        effect.cells.forEach((owner, x) => {
          if (!owner) return;
          const left = centerX + (board.x + x * cell - centerX) * scale;
          context.fillStyle = this.colorOf(owner);
          context.fillRect(left, top, cell * scale + 0.5, height);
        });
        context.fillStyle = withAlpha(WOOD, p);
        context.fillRect(centerX - (board.width * scale) / 2, top, board.width * scale, height);
        context.fillStyle = withAlpha('#ffffff', 0.5 * (1 - p));
        context.fillRect(centerX - (board.width * scale) / 2, top, board.width * scale, height);
        continue;
      }
      // 판자가 곡선을 그리며 다리 끝으로
      const p = clamp((t - SQUEEZE) / FLY, 0, 1);
      const e = p * p * (3 - 2 * p);
      const fromX = centerX;
      const fromY = rowY + cell / 2;
      const toX = spot.x + plankWidth / 2;
      const toY = spot.y + spot.height / 2;
      const x = fromX + (toX - fromX) * e;
      const y = fromY + (toY - fromY) * e - Math.sin(Math.PI * p) * cell * 3;
      const width = plankWidth * (1.4 - 0.4 * e);
      const height = cell * 0.45 + (spot.height - cell * 0.45) * e;
      // 꼬리: 놓은 사람들의 색 불티
      const owners = [...new Set(effect.cells.filter(Boolean))];
      for (let i = 1; i <= 4; i++) {
        const back = clamp(p - i * 0.05, 0, 1);
        const be = back * back * (3 - 2 * back);
        const bx = fromX + (toX - fromX) * be;
        const by = fromY + (toY - fromY) * be - Math.sin(Math.PI * back) * cell * 3;
        context.fillStyle = withAlpha(owners.length ? this.colorOf(owners[i % owners.length]) : WOOD, 0.5 * (1 - i / 5));
        context.fillRect(bx - cell * 0.12, by - cell * 0.12, cell * 0.24, cell * 0.24);
      }
      context.fillStyle = WOOD;
      context.fillRect(x - width / 2, y - height / 2, width, height);
      context.fillStyle = WOOD_DARK;
      context.fillRect(x - width / 2, y + height * 0.2, width, height * 0.3);
      context.strokeStyle = withAlpha('#ffe3a0', 0.8);
      context.lineWidth = 1.5;
      context.strokeRect(x - width / 2, y - height / 2, width, height);
    }
  }

  drawCallouts(painter, { board, cell }) {
    for (const effect of this.effects) {
      if (effect.kind !== 'callout') continue;
      const p = (this.time - effect.start) / (effect.until - effect.start);
      const alpha = p < 0.8 ? 1 : 1 - (p - 0.8) / 0.2;
      const scale = 1 + (1 - easeOut(p * 4)) * 0.4;
      const y = board.y + board.height * 0.35 - p * cell;
      painter.context.globalAlpha = alpha;
      painter.text(effect.text, board.x + board.width / 2, y, { size: 1.3 * scale, display: true, align: 'center', color: effect.color, glow: effect.color });
      painter.text(effect.sub, board.x + board.width / 2, y + cell * 0.9, { size: 0.6, hud: true, weight: 700, align: 'center', color: WOOD });
      painter.context.globalAlpha = 1;
    }
  }

  drawOverlay(painter, { board, cell }, overlay) {
    const context = painter.context;
    context.fillStyle = withAlpha(THEME.scrim, 0.78);
    context.fillRect(board.x, board.y, board.width, board.height);
    const centerX = board.x + board.width / 2;
    let y = board.y + board.height * 0.32;
    if (overlay.big) {
      painter.text(overlay.big, centerX, y + cell * 1.4, { size: 3.4, display: true, align: 'center', color: THEME.text, glow: THEME.accent });
      y += cell * 3;
    }
    if (overlay.title) {
      painter.text(overlay.title, centerX, y, { size: 0.8, display: true, align: 'center', color: THEME.accent });
      y += cell * 1.1;
    }
    for (const line of overlay.lines || []) {
      painter.text(line, centerX, y, { size: 0.5, weight: 500, align: 'center', color: THEME.quiet });
      y += cell * 0.8;
    }
  }

  // 끝 장면: 친구가 떨어지고, 걸은 거리
  drawFinish(painter, screen, t) {
    this.draw(painter, screen, null, 0, Math.min(t, 1.2));
    const layout = this.layout(screen);
    const savedUnit = painter.unit;
    painter.unit = layout.cell;
    const context = painter.context;
    const fade = clamp((t - 0.8) / 0.6, 0, 1);
    context.fillStyle = withAlpha(THEME.scrim, 0.75 * fade);
    context.fillRect(0, 0, screen.width, screen.height);
    context.globalAlpha = fade;
    painter.text(`${this.game.meters()} m`, screen.width / 2, screen.height * 0.48, { size: 3, display: true, align: 'center', color: THEME.text, glow: THEME.accent });
    painter.text(`${this.game.players.length}명이 함께 · 팀 줄 ${this.game.referee.stats.lines}`, screen.width / 2, screen.height * 0.48 + layout.cell * 1.6,
      { size: 0.7, align: 'center', color: THEME.quiet });
    context.globalAlpha = 1;
    painter.unit = savedUnit;
  }
}

