// 마법사의 탑 화면: 오른쪽 = 탑 (계단, 오르는 팀원, 따라오는 물, 꼭대기의 성과 마법사), 가운데 = 넓은 보드 하나, 양옆 = 내 홀드·페달 | 다음 블록, 위 = 오른 높이·남은 계단.
// 보드: 구역 경계는 점선, 내 구역은 살짝 밝게. 팀원의 떨어지는 블록은 반투명 + 그 사람 색 테두리 + 번호표.
import { THEME, withAlpha } from '../draw.js';
import { BRIDGE, BOARD_ROWS, fogTop, fogArea, cellsOf, ROCK, rockLandingY, shiftAfterClear } from './rules.js';
import { drawWizard, drawBubble, drawCloud, drawHat, drawStar, drawClimber, drawCastle, drawSplash, ART_COLORS } from './tower-art.js';
import { starsFor, starTimes } from './levels.js';

// 위험 요소 글 (알림 / 시작). mine = 내가 걸렸을 때, others = 팀원이 걸렸을 때
const HAZARD_WORDS = {
  fog: { title: '안개', mine: '내 구역 아래가 안 보여요 · 친구가 알려 줘요', others: '그 친구는 아래가 안 보여요 · 알려 주세요!' },
  rock: { title: '바위', all: '보드 곳곳에 바위가 떨어져요 · 떨어질 자리를 미리 다듬어요' },
  weird: { title: '괴상한 조각', mine: '다음 블록이 이상한 모양! · 놓을 자리를 찾아요', others: '큰 조각이 와요 · 자리를 같이 찾아 주세요' },
};
// 안개 구름 색 (테마와 상관없이 같은 구름)
const FOG_COLOR = '#d5dde6';
const FOG_SHADE = '#aab6c4';
const FOG_LABEL = '#6f7d8c';
// 마법사 주문 빛 색과 외침 (위험 요소마다)
const PLAYER_CONFETTI = ['#22e5ff', '#ff5cd6', '#b8ff3d'];
const SPELL_COLORS = { fog: '#cfe3ff', weird: '#ff6bd6', rock: '#ffb347' };
const SPELL_WORDS = { fog: '뿌옇게 되어라!', weird: '이상해져라!', rock: '바위야, 떨어져라!' };
// 바위 색 (테마와 상관없이 같은 돌)
const ROCK_COLOR = '#8b8f96';
const ROCK_LIGHT = '#c4c8ce';
const ROCK_DARK = '#4b4f56';

const HUD_ROWS = 1.8;      // 보드 위 글 줄
const TOWER_CELLS = 6;     // 탑 폭 (칸)
const CASTLE_CELLS = 5;    // 탑 꼭대기 성 자리 (칸)
const STEP_RISE = 0.38;    // 계단 한 칸 높이 (칸)
const RUN_STEPS = 5;       // 꺾기 전까지 계단 수
const BELOW_STEPS = 6;     // 팀원 아래로 보이는 계단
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
    this.climb = 0;       // 그림 속 팀의 높이: 새 계단이 놓이면 (날아와 내려앉은 뒤) 걸어 올라간다
  }

  // 내 태블릿의 사건 (js/bridge/client.js) → 효과
  take(events) {
    for (const event of events) {
      if (event.type === 'clear') {
        // 떨어지는 중인 덩어리도 보드처럼: 지운 줄의 칸은 빼고, 위 칸은 내린다
        for (const effect of this.effects) {
          if (effect.kind !== 'settle') continue;
          for (const group of effect.groups) {
            group.cells = group.cells.filter(([, y]) => !event.rows.includes(y)).map(([x, y, type]) => [x, y + shiftAfterClear(y, event.rows), type]);
          }
        }
        const count = Math.min(4, event.rows.length);
        const who = this.game.players.find((player) => player.id === event.by);
        this.effects.push({ kind: 'callout', text: CLEAR_WORDS[count], sub: `계단 +${event.planks}`, color: who?.color || THEME.accent,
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
      } else if (event.type === 'fall') {
        // 뜬 덩어리가 떨어진다: 구역이 비워지는 그림이 조금 보인 뒤 (0.15초) 빨라지며 내려앉는다
        const start = this.time + 0.15;
        this.effects.push({ kind: 'settle', groups: event.groups, start, until: start + 0.35 });
      } else if (event.type === 'merged') {
        // 겹쳐서 버려진 내 칸: 그 자리에서 흐려지며 사라진다
        this.effects.push({ kind: 'merged', cells: event.cells, pieceType: event.pieceType, start: this.time, until: this.time + 0.5 });
      } else if (event.type === 'landed') {
        const who = this.game.players.find((player) => player.id === event.player);
        this.effects.push({ kind: 'landed', cells: event.cells, color: who?.color || THEME.text, start: this.time, until: this.time + 0.35 });
      } else if (event.type === 'rock') {
        // 바위가 박혔다: 쿵 + 먼지
        this.shake = Math.max(this.shake, 0.3);
        this.effects.push({ kind: 'rockDust', cells: event.cells, start: this.time, until: this.time + 0.6 });
      } else if (event.type === 'place') {
        this.shake = Math.max(this.shake, 0.05);
      } else if (event.type === 'hazard') {
        // 알림: 누구에게 무엇이 오는지. 시작: 내가 걸렸으면 한 번 더 크게
        const who = this.game.players.find((player) => player.id === event.hazard.target);
        const words = HAZARD_WORDS[event.hazard.kind];
        if (event.hazard.kind === 'rock') {
          // 바위는 보드 전체: 모두에게 같은 알림
          if (event.phase === 'warn') {
            const count = event.hazard.rocks?.length || 0;
            this.effects.push({ kind: 'callout', text: `바위 ${count}개!`, sub: words.all, color: SPELL_COLORS.rock, start: this.time, until: this.time + 2.4 });
          }
          continue;
        }
        if (!who || !words) continue;
        if (event.phase === 'warn') {
          // 같은 번(wave)에 여러 명이 걸리면 알림 하나: 내가 걸렸으면 내 알림, 아니면 'N·M번에게'
          const same = this.effects.find((effect) => effect.kind === 'callout' && effect.wave !== undefined && effect.wave === event.hazard.wave);
          if (same?.mine) continue;
          const labels = [...(same?.labels || []), who.label];
          const callout = { kind: 'callout', wave: event.hazard.wave, mine: event.mine, labels,
            text: event.mine ? `곧 ${words.title}!` : `${labels.join('·')}번에게 ${words.title}`,
            sub: event.mine ? words.mine : words.others, color: event.mine || !same ? who.color : same.color, start: this.time, until: this.time + 2.4 };
          if (same) Object.assign(same, callout, { start: same.start });
          else this.effects.push(callout);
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
  // 그리는 차례 → 자리 번호: 나를 맨 앞(0)에, 나머지는 자리 차례대로
  seatAt(slot) {
    const me = this.game.meIndex;
    return slot === 0 ? me : slot <= me ? slot - 1 : slot;
  }

  colorOf(owner) { return owner === ROCK ? ROCK_COLOR : this.game.players[Number(owner)]?.color || THEME.quiet; }

  // 화면: 위 = 얇은 글 줄 (간 거리, 남은 계단), 가운데 = 보드와 양옆 칸, 오른쪽 끝 = 탑 (화면 높이 전체)
  layout(screen) {
    const columns = this.game.width;
    const rows = BOARD_ROWS; // 숨은 2줄(블록이 나오는 자리)까지 그린다: 새 블록이 처음부터 다 보인다
    const across = columns + 2 * (SIDE_CELLS + GAP_CELLS) + GAP_CELLS + TOWER_CELLS;
    const cell = Math.floor(Math.min((screen.height * 0.95) / (rows + HUD_ROWS), (screen.width * 0.98) / across));
    const top = Math.round((screen.height - (rows + HUD_ROWS) * cell) / 2);
    const startX = Math.round((screen.width - across * cell) / 2);
    const board = { x: startX + (SIDE_CELLS + GAP_CELLS) * cell, y: top + HUD_ROWS * cell, width: columns * cell, height: rows * cell };
    const sideWidth = SIDE_CELLS * cell;
    const left = board.x - GAP_CELLS * cell - sideWidth;
    const right = board.x + board.width + GAP_CELLS * cell;
    const hud = { x: board.x, y: top, width: board.width, height: HUD_ROWS * cell };
    const tower = { x: right + sideWidth + GAP_CELLS * cell, y: Math.round(screen.height * 0.025), width: TOWER_CELLS * cell, height: Math.round(screen.height * 0.95) };
    return { cell, board, hud, tower, left, right, sideWidth };
  }

  draw(painter, screen, overlay = null, deltaSeconds = 0, fallT = null) {
    this.time += deltaSeconds;
    this.frameDelta = deltaSeconds;
    this.shake = Math.max(0, this.shake - deltaSeconds);
    // 팀은 놓인 계단 중 맨 위로 걸어 올라간다 (한참 뒤처지면 빨리)
    let top = this.game.me.bridge.planks;
    while (top > 0 && this.plankBorn[top - 1] !== undefined && this.plankBorn[top - 1] > this.time) top--;
    if (top < this.climb) this.climb = top;
    else this.climb = Math.min(top, this.climb + deltaSeconds * Math.max(2.5, (top - this.climb) * 2));
    const savedUnit = painter.unit;
    const layout = this.layout(screen);
    painter.unit = layout.cell;
    this.drawSky(painter, screen);
    this.drawTower(painter, layout, fallT);
    this.drawHud(painter, layout);
    const context = painter.context;
    context.save();
    if (this.shake > 0) context.translate(Math.sin(this.shake * 90) * layout.cell * 0.1, Math.cos(this.shake * 70) * layout.cell * 0.05);
    this.drawBoard(painter, layout);
    context.restore();
    this.drawSpells(painter, layout);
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

  // ---------- 탑 ----------
  // 지운 줄 = 계단 한 칸. 팀원이 계단을 쉬지 않고 오르고, 몇 칸 아래에서 물이 따라 차오른다.
  // 계단 끝에 닿아 EDGE_GRACE 초 안에 새 계단이 없으면 물이 팀원까지 차올라 판이 끝난다.
  // 꼭대기는 마법사의 성 (노선의 거리). 남은 길이 탑 칸에 다 들어가면 탑 전체가 이어져 보이고,
  // 너무 길면 (끝없이는 늘) 가운데가 구름에 가려진다: 아래 = 팀원 둘레 (같은 크기), 위 = 성. 카메라가 같아서 넘어갈 때 튀지 않는다
  towerGeometry(layout) {
    const { tower, cell } = layout;
    const level = this.game.level;
    const distance = level ? level.distance : Infinity;
    const height = this.climb; // 팀이 선 높이 (새 계단이 생기면 걸어 올라간다)
    const rise = cell * STEP_RISE;
    const castleHeight = cell * CASTLE_CELLS;
    const room = tower.height - castleHeight; // 성 아래 계단 자리
    const below = BELOW_STEPS;                // 팀원 아래로 보이는 계단 (물 포함)
    const camMax = distance - room / rise + below; // 이만큼 오르면 성까지 한 화면에 들어간다
    const cam = Math.min(height, camMax);
    const bottom = tower.y + tower.height;
    const screenY = (height) => bottom - below * rise - (height - cam) * rise;
    const runWidth = tower.width - cell * 1.4;
    const stepWidth = runWidth / RUN_STEPS;
    const runLeft = tower.x + cell * 0.7;
    // 계단 i (0부터): 다섯 칸씩 오른쪽, 왼쪽으로 꺾어 오른다. 윗면 높이 = i + 1
    const stepX = (i) => {
      const run = Math.floor(i / RUN_STEPS);
      const k = i % RUN_STEPS;
      return run % 2 ? runLeft + (RUN_STEPS - 1 - k) * stepWidth : runLeft + k * stepWidth;
    };
    const direction = (i) => (Math.floor(i / RUN_STEPS) % 2 ? -1 : 1);
    // 높이 h 에 선 사람의 발 위치 (계단을 따라 매끄럽게)
    const footAt = (height) => {
      const i = Math.max(0, Math.floor(height - 0.001));
      const frac = Math.min(1, Math.max(0, height - i));
      const x = stepX(i) + stepWidth * (direction(i) > 0 ? frac : 1 - frac);
      return [height <= 0 ? runLeft - cell * 0.1 : x, screenY(height)];
    };
    const clouds = level ? clamp((camMax - height) / 2, 0, 1) : 1;
    const castleBase = tower.y + castleHeight;
    return { distance, height, rise, cam, camMax, screenY, stepX, direction, stepWidth, runLeft, runWidth, footAt, clouds, castleBase, bottom };
  }

  wizardPose() {
    const client = this.game.me;
    const status = client.bridge.status;
    if (status === 'lost') return { pose: 'laugh', say: '하하하!' };
    if (status === 'won') return { pose: 'panic', say: '안 돼!' };
    const casting = client.hazards.filter((hazard) => hazard.warn > 0);
    if (casting.length) {
      const hazard = casting[casting.length - 1];
      return { pose: 'cast', glow: SPELL_COLORS[hazard.kind], say: hazard.warn > (hazard.kind === 'rock' ? BRIDGE.ROCK_HANG : BRIDGE.HAZARD_WARN) - 1.6 ? SPELL_WORDS[hazard.kind] : null };
    }
    return { pose: 'idle' };
  }

  drawTower(painter, layout, fallT) {
    const { tower, cell } = layout;
    const context = painter.context;
    const client = this.game.me;
    const bridge = client.bridge;
    const planks = bridge.planks;
    const g = this.towerGeometry(layout);
    const { height, rise, screenY, stepX, stepWidth, footAt, castleBase, bottom } = g;
    const water = client.waterNow();
    const atEdge = water >= planks - 0.001 && bridge.status === 'running';
    const edgeTime = atEdge ? bridge.edge + bridge.since : 0;
    const fall = fallT === null ? 0 : fallT;
    context.save();
    context.beginPath();
    context.roundRect(tower.x, tower.y, tower.width, tower.height, cell * 0.2);
    context.clip();
    const sky = context.createLinearGradient(0, tower.y, 0, bottom);
    sky.addColorStop(0, THEME.skyTop);
    sky.addColorStop(1, THEME.skyBottom);
    context.fillStyle = sky;
    context.fillRect(tower.x, tower.y, tower.width, tower.height);
    // 탑 줄기 (벽돌 줄이 카메라를 따라 흐른다)
    const trunkLeft = g.runLeft + stepWidth * 0.6;
    const trunkWidth = g.runWidth - stepWidth * 1.2;
    context.fillStyle = ART_COLORS.stone;
    context.fillRect(trunkLeft, castleBase, trunkWidth, bottom - castleBase);
    context.strokeStyle = ART_COLORS.stoneDark;
    context.lineWidth = 1;
    const brick = rise * 2;
    const offset = ((g.cam * rise) % brick + brick) % brick;
    for (let y = bottom + offset; y > castleBase; y -= brick) {
      context.beginPath();
      context.moveTo(trunkLeft, y);
      context.lineTo(trunkLeft + trunkWidth, y);
      context.stroke();
    }
    // 계단: 보이는 것만. 새로 생기면 위에서 내려앉는다
    context.save();
    context.beginPath();
    context.rect(tower.x, castleBase - cell * 0.1, tower.width, bottom - castleBase + cell * 0.1);
    context.clip();
    // 출발 바닥 (높이 0)
    const groundY = screenY(0);
    if (groundY < bottom + cell) {
      context.fillStyle = ART_COLORS.stoneLight;
      context.fillRect(tower.x, groundY, tower.width, bottom - groundY + cell);
    }
    const first = Math.max(0, Math.floor(g.cam - BELOW_STEPS - 1));
    const last = Math.min(planks, Math.ceil(g.cam + (bottom - castleBase) / rise) + 1);
    for (let index = first; index < last; index++) {
      const born = this.plankBorn[index];
      const age = born === undefined ? 1 : (this.time - born) / 0.35;
      if (age < 0) continue;
      const drop = (1 - easeOut(age)) * (this.plankFlown[index] ? cell * 0.4 : cell * 3);
      const x = stepX(index);
      const top = screenY(index + 1) - drop;
      context.fillStyle = WOOD_DARK;
      context.fillRect(x, top, stepWidth, rise);
      context.fillStyle = WOOD;
      context.fillRect(x, top, stepWidth, Math.max(2, rise * 0.4));
      if (age < 1) {
        context.fillStyle = withAlpha('#ffe3a0', 1 - age);
        context.fillRect(x, top, stepWidth, rise);
      }
      // 10m 마다 표지
      if ((index + 1) % 10 === 0 && index + 1 < g.distance) {
        painter.text(`${index + 1}`, x + stepWidth / 2, top - cell * 0.12, { size: 0.3, hud: true, weight: 700, align: 'center', color: THEME.good });
      }
    }
    // 앞으로 쌓을 계단 자리: 흐린 윤곽 (꼭대기나 구름까지 길이 보인다), 바로 다음 세 칸은 빨간 점선
    context.strokeStyle = withAlpha(THEME.text, 0.13);
    context.lineWidth = 1;
    for (let index = planks + 3; index < Math.min(g.distance, last + 3 + (bottom - castleBase) / rise); index++) {
      const y = screenY(index + 1);
      if (y < castleBase) break;
      context.strokeRect(stepX(index) + 0.5, y + 0.5, stepWidth - 1, rise - 1);
    }
    context.setLineDash([3, 3]);
    context.strokeStyle = withAlpha(THEME.danger, 0.6);
    context.lineWidth = 1.5;
    for (let index = planks; index < Math.min(planks + 3, g.distance); index++) {
      context.strokeRect(stepX(index) + 1, screenY(index + 1) + 1, stepWidth - 2, rise - 2);
    }
    context.setLineDash([]);
    // 팀원: 모두 맨 위 계단에 모여 선다 (나는 맨 앞). 새 계단이 생기면 걸어 올라가고, 물이 가까우면 팔을 흔들고, 잠기면 허우적
    const climbing = height < planks - 0.05;
    const mood = fall > 0 ? 'swim' : bridge.status === 'won' ? 'cheer' : climbing ? 'walk' : planks - water < 2 ? 'wait' : 'stand';
    const players = this.game.players;
    const [footX, footY] = footAt(height);
    const facing = g.direction(Math.max(0, Math.ceil(height) - 1));
    for (let slot = players.length - 1; slot >= 0; slot--) {
      const index = this.seatAt(slot);
      const spread = (slot - (players.length - 1) / 2) * stepWidth * 0.12;
      const x = footX - facing * slot * stepWidth * 0.1 + spread * 0.3;
      const sink = fall > 0 ? Math.min(1, fall) * cell * 0.5 : 0;
      drawClimber(context, { x, y: footY + sink - (slot % 2) * cell * 0.04, u: cell * 0.8, color: players[index].color, time: this.time, mood, me: slot === 0, phase: slot * 1.7 });
    }
    // 물: 쉬지 않고 차오른다. 팀의 계단에 닿으면 버티는 동안 발목까지 오르고, 끝나면 팀원까지 잠근다
    const floodHeight = water + 0.7 * clamp(edgeTime / BRIDGE.EDGE_GRACE, 0, 1) + 1.2 * Math.min(1, fall);
    const waterY = screenY(floodHeight);
    if (waterY < bottom) {
      context.fillStyle = withAlpha(ART_COLORS.water, 0.6);
      context.fillRect(tower.x, waterY, tower.width, bottom - waterY);
      context.strokeStyle = withAlpha(ART_COLORS.waterLight, 0.8);
      context.lineWidth = 2;
      context.beginPath();
      for (let x = tower.x; x <= tower.x + tower.width; x += 4) {
        const y = waterY + Math.sin(x * 0.12 + this.time * 3) * cell * 0.06;
        if (x === tower.x) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.stroke();
    }
    context.restore();
    // 구름 띠: 남은 길이 길면 탑 가운데를 가린다 (남은 m)
    if (g.clouds > 0) {
      const bandTop = castleBase - cell * 0.4;
      const bandHeight = cell * 3.4;
      context.save();
      context.globalAlpha = g.clouds;
      const fade = context.createLinearGradient(0, bandTop, 0, bandTop + bandHeight);
      fade.addColorStop(0, withAlpha('#c9d3e3', 0.98));
      fade.addColorStop(0.75, withAlpha('#c9d3e3', 0.9));
      fade.addColorStop(1, withAlpha('#c9d3e3', 0));
      context.fillStyle = fade;
      context.fillRect(tower.x, bandTop, tower.width, bandHeight);
      for (let i = 0; i < 7; i++) {
        const drift = ((this.time * cell * 0.25 * (1 + (i % 3) * 0.3) + i * tower.width * 0.37) % (tower.width + cell * 2)) - cell;
        context.fillStyle = i % 2 ? '#e6ecf5' : '#b9c4d6';
        context.beginPath();
        context.arc(tower.x + drift, bandTop + cell * (0.4 + (i % 3) * 0.55), cell * (0.55 + (i % 2) * 0.2), 0, Math.PI * 2);
        context.fill();
      }
      const left = g.distance - planks;
      painter.text(Number.isFinite(left) ? `↑ ${Math.ceil(left)} m` : '↑ 끝없이', tower.x + tower.width / 2, bandTop + cell * 2.2,
        { size: 0.45, hud: true, weight: 700, align: 'center', color: ART_COLORS.castle });
      context.restore();
    }
    // 성과 마법사 (늘 탑 꼭대기에 보인다)
    drawCastle(context, { x: tower.x + tower.width * 0.55, baseY: castleBase, u: cell * 0.9, width: tower.width * 0.92 });
    const wizard = this.wizardPose();
    const wizardX = tower.x + tower.width * 0.3;
    const wizardY = castleBase - cell * 0.25;
    this.wizardTip = drawWizard(context, { x: wizardX, y: wizardY, u: cell * 0.85, time: this.time, pose: wizard.pose, glow: wizard.glow, cloud: false });
    context.restore();
    if (wizard.say) drawBubble(painter, wizardX + cell * 0.2, wizardY - cell * 2.05, wizard.say, cell * 0.85);
    // 끝에서 버티는 중: 느낌표와 남은 시간 고리 (팀원 위)
    if (atEdge && fall === 0) {
      const [fx, fy] = footAt(height);
      const share = clamp(1 - edgeTime / BRIDGE.EDGE_GRACE, 0, 1);
      const cx = fx;
      const cy = fy - cell * 1.6;
      context.fillStyle = withAlpha(THEME.danger, 0.25);
      context.beginPath();
      context.arc(cx, cy, cell * 0.42, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = THEME.danger;
      context.lineWidth = 3;
      context.beginPath();
      context.arc(cx, cy, cell * 0.42, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
      context.stroke();
      painter.text('!', cx, cy + cell * 0.2, { size: 0.6, display: true, align: 'center', color: THEME.danger });
    }
  }

  // 보드 위 글 줄: 오른 높이 (노선이면 / 꼭대기), 남은 계단
  drawHud(painter, { hud, cell }) {
    const client = this.game.me;
    const bridge = client.bridge;
    const level = this.game.level;
    const left = bridge.planks - client.waterNow(); // 물까지 남은 계단
    const meters = `${bridge.planks}`;
    const baseline = hud.y + hud.height * 0.78;
    painter.text(meters, hud.x, baseline, { size: 1.2, display: true, color: THEME.text });
    const balanceLeft = this.game.balanceLeft?.() ?? null;
    const title = balanceLeft !== null ? 'm · 밸런스 측정' : level ? `/ ${level.distance} m · ${level.name}` : 'm · 끝없는 탑';
    painter.label(title, hud.x + cell * 0.1 + meters.length * cell * 0.72, baseline, { size: 0.5 });
    if (balanceLeft !== null) {
      // 밸런스 측정: 물 대신 남은 시간
      painter.label('남은 시간', hud.x + hud.width - cell * 2.9, baseline, { align: 'right', color: THEME.accent });
      const whole = Math.ceil(balanceLeft);
      painter.text(`${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`, hud.x + hud.width, baseline,
        { size: 1.2, display: true, align: 'right', color: THEME.text });
      return;
    }
    const leftColor = left > 6 ? THEME.good : left > 2.5 ? THEME.warn : THEME.danger;
    painter.label('물까지', hud.x + hud.width - cell * 1.6, baseline, { align: 'right', color: leftColor });
    painter.text(`${Math.max(0, Math.ceil(left))}`, hud.x + hud.width, baseline, { size: 1.2, display: true, align: 'right', color: leftColor,
      glow: left <= 2.5 ? THEME.danger : null });
  }

  // 마법 줄: 주문을 외우는 동안 마법사 지팡이에서 걸린 사람 구역(바위면 매달린 바위)까지 흔들리는 빛줄기
  drawSpells(painter, { board, cell }) {
    if (!this.wizardTip) return;
    const context = painter.context;
    const game = this.game;
    const [fromX, fromY] = this.wizardTip;
    const beams = [];
    for (const hazard of game.me.hazards) {
      if (hazard.warn <= 0) continue;
      const color = SPELL_COLORS[hazard.kind] || '#b99cff';
      if (hazard.kind === 'rock') {
        // 바위: 매달린 바위마다 한 줄기
        for (const rock of hazard.rocks || []) {
          const width = Math.max(...rock.cells.map(([x]) => x)) + 1;
          beams.push([board.x + (rock.x + width / 2) * cell, board.y + cell * 0.5, color]);
        }
        continue;
      }
      const index = game.players.findIndex((player) => player.id === hazard.target);
      if (index < 0) continue;
      const zone = hazard.kind === 'fog' ? fogArea(hazard, game.clients[index].zone) : game.clients[index].zone;
      beams.push([board.x + zone.center * cell, board.y + cell * 0.3, color]);
    }
    for (const [toX, toY, color] of beams) {
      context.save();
      context.strokeStyle = color;
      context.shadowColor = color;
      context.shadowBlur = cell * 0.5;
      context.lineWidth = Math.max(2, cell * 0.1);
      context.globalAlpha = 0.55 + 0.35 * Math.sin(this.time * 14);
      context.beginPath();
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const p = i / steps;
        const wave = Math.sin(p * 9 - this.time * 18) * cell * 0.25 * Math.sin(p * Math.PI);
        const x = fromX + (toX - fromX) * p;
        const y = fromY + (toY - fromY) * p - Math.sin(p * Math.PI) * cell * 1.2;
        if (i === 0) context.moveTo(x + wave, y);
        else context.lineTo(x + wave, y);
      }
      context.stroke();
      context.restore();
    }
  }

  drawBoard(painter, { board, cell }) {
    const context = painter.context;
    const game = this.game;
    const client = game.me;
    const mine = game.players[game.meIndex].color;
    const hidden = BRIDGE.HIDDEN_ROWS;
    const cellX = (x) => board.x + x * cell;
    const cellY = (y) => board.y + y * cell;
    const left = client.bridge.planks - client.waterNow();
    const danger = clamp(1 - left / 3, 0, 1);
    const pulse = 0.6 + 0.4 * Math.sin(this.time * 10);
    painter.chamfer(board.x - cell * 0.25, board.y - cell * 0.25, board.width + cell * 0.5, board.height + cell * 0.5, cell * 0.6, THEME.boardFrame,
      danger > 0 ? withAlpha(THEME.danger, 0.4 + 0.6 * danger * pulse) : THEME.panelEdge, danger > 0 ? 2 : 1);
    context.fillStyle = THEME.boardBackground;
    context.fillRect(board.x, board.y, board.width, board.height);
    // 내 구역
    const zone = client.zone;
    context.fillStyle = withAlpha(game.players[game.meIndex].color, 0.05);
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
      context.fillStyle = withAlpha(color, index === game.meIndex ? 0.9 : 0.45);
      context.fillRect(cellX(other.zone.start) + 2, board.y + board.height + cell * 0.12, (other.zone.end - other.zone.start) * cell - 4, cell * 0.12);
    }
    // 확정 칸 + 내 예상 칸. 떨어지는 중인 덩어리(settle)는 도착 칸 대신 떨어지는 자리에 그린다
    const moving = new Set();
    for (const effect of this.effects) {
      if (effect.kind !== 'settle') continue;
      for (const group of effect.groups) for (const [x, y] of group.cells) moving.add(`${x},${y}`);
    }
    for (let y = 0; y < BOARD_ROWS; y++) {
      for (let x = 0; x < game.width; x++) {
        const type = client.grid[y][x];
        if (type && type !== ROCK && !moving.has(`${x},${y}`)) painter.block(cellX(x), cellY(y), cell, this.colorOf(type));
      }
    }
    // 박힌 바위: 블록이 아니라 한 덩어리 돌로
    const rockCells = [];
    client.grid.forEach((row, y) => row.forEach((type, x) => { if (type === ROCK && !moving.has(`${x},${y}`)) rockCells.push([x, y]); }));
    if (rockCells.length) this.drawRock(context, rockCells, cellX, cellY, cell);
    for (const effect of this.effects) {
      if (effect.kind !== 'settle') continue;
      const p = clamp((this.time - effect.start) / (effect.until - effect.start), 0, 1);
      for (const group of effect.groups) {
        const lift = (1 - p * p) * group.dy * cell; // 떨어질수록 빨라진다
        context.save();
        context.translate(0, -lift);
        for (const [x, y, type] of group.cells) if (type !== ROCK) painter.block(cellX(x), cellY(y), cell, this.colorOf(type));
        const rocks = group.cells.filter(([, , type]) => type === ROCK);
        if (rocks.length) this.drawRock(context, rocks, cellX, cellY, cell);
        context.restore();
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
      } else if (effect.kind === 'rockDust') {
        // 바위 아래쪽에서 먼지가 옆으로 퍼진다
        const bottoms = effect.cells.filter(([x, y]) => !effect.cells.some(([ox, oy]) => ox === x && oy === y + 1));
        context.fillStyle = withAlpha(ROCK_LIGHT, 0.55 * (1 - p));
        for (const [x, y] of bottoms) {
          for (const side of [-1, 1]) {
            context.beginPath();
            context.arc(cellX(x) + cell / 2 + side * p * cell * 1.2, cellY(y) + cell * 0.95, cell * (0.2 + 0.35 * p), 0, Math.PI * 2);
            context.fill();
          }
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
      if (index === game.meIndex) continue;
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
      this.drawTag(painter, cells, cellX, cellY, cell, '나', game.players[game.meIndex].color);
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
      if (hazard.kind === 'rock') {
        this.drawHangingRocks(painter, hazard, SPELL_COLORS.rock, cell, cellX, cellY);
        continue;
      }
      const index = game.players.findIndex((player) => player.id === hazard.target);
      const words = HAZARD_WORDS[hazard.kind];
      if (index < 0 || !words) continue;
      // 안개는 덮을 곳만 (혼자면 반쪽): 알림 테두리도 그 자리
      const zone = hazard.kind === 'fog' ? fogArea(hazard, game.clients[index].zone) : game.clients[index].zone;
      const x = cellX(zone.start);
      const width = (zone.end - zone.start) * cell;
      const color = game.players[index].color;
      const mine = index === game.meIndex;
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
        const top = cellY(fogTop(hazard.rows));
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

  // 바위 (위험 요소, 보드 전체): 기다리는 동안은 보드 꼭대기에서 흔들리고, 떨어질 자리를 점선으로 보여 준다.
  // 떨어질 자리는 떨어지는 차례대로 어림한다 (먼저 떨어진 바위 위에 다음 바위가 얹힌다). 떨어지는 차례 = 숫자.
  // 매달린 바위는 아무것과도 부딪히지 않는다. 떨어지는 중이면 같은 빠르기로 떨어지는 그림 (심판이 박으면 보드 칸이 된다)
  drawHangingRocks(painter, hazard, color, cell, cellX, cellY) {
    const context = painter.context;
    const grid = this.game.me.collisionGrid().map((row) => [...row]);
    const rocks = (hazard.rocks || []).map((rock, i) => ({ ...rock, i })).sort((a, b) => a.delay - b.delay);
    rocks.forEach((rock, order) => {
      if (rock.landed) return;
      const land = rockLandingY(grid, rock.cells, rock.x);
      const at = (dy) => rock.cells.map(([x, y]) => [rock.x + x, y + dy]);
      for (const [x, y] of at(land)) if (grid[y]) grid[y][x] = ROCK; // 다음 바위의 어림에 쓴다
      const falling = hazard.warn > 0 ? -1 : hazard.falling - rock.delay;
      if (falling < 0) {
        // 떨어질 자리
        context.setLineDash([5, 4]);
        context.strokeStyle = withAlpha(color, 0.85);
        context.lineWidth = 2;
        this.outline(context, at(land), cellX, cellY, cell);
        context.setLineDash([]);
        // 꼭대기에서 흔들린다 (떨어지기 2초 전부터 더 세게). 반투명: 밑으로 나오는 블록이 보이게
        const until = hazard.warn + rock.delay;
        const shake = until < 2 ? Math.sin(this.time * 40 + order) * cell * 0.08 : Math.sin(this.time * 2.2 + order) * cell * 0.04;
        const cells = at(0);
        context.save();
        context.translate(shake, 0);
        this.drawRock(context, cells, cellX, cellY, cell, 0.75);
        context.restore();
        const bottom = Math.max(...cells.map(([, y]) => y)) + 1;
        const center = rock.x + (Math.max(...rock.cells.map(([x]) => x)) + 1) / 2;
        painter.text(hazard.warn > 0 ? `${Math.ceil(hazard.warn)}` : '!', cellX(center), cellY(bottom) + cell * 0.7,
          { size: 0.55, display: true, align: 'center', color });
        return;
      }
      // 떨어지는 중: 빠르게 내려오며 위로 줄무늬
      const y = Math.min(land, falling * BRIDGE.ROCK_FALL_ROWS);
      const cells = at(0);
      context.strokeStyle = withAlpha(ROCK_LIGHT, 0.5);
      context.lineWidth = 2;
      for (const [x] of cells) {
        context.beginPath();
        context.moveTo(cellX(x) + cell / 2, cellY(Math.max(0, y - 2)));
        context.lineTo(cellX(x) + cell / 2, cellY(y));
        context.stroke();
      }
      context.save();
      context.translate(0, y * cell);
      this.drawRock(context, cells, cellX, cellY, cell);
      context.restore();
    });
  }

  // 칸 묶음의 바깥 테두리만 긋는다
  outline(context, cells, cellX, cellY, cell) {
    const has = (x, y) => cells.some(([cx, cy]) => cx === x && cy === y);
    context.beginPath();
    for (const [x, y] of cells) {
      const left = cellX(x);
      const top = cellY(y);
      if (!has(x, y - 1)) { context.moveTo(left, top); context.lineTo(left + cell, top); }
      if (!has(x, y + 1)) { context.moveTo(left, top + cell); context.lineTo(left + cell, top + cell); }
      if (!has(x - 1, y)) { context.moveTo(left, top); context.lineTo(left, top + cell); }
      if (!has(x + 1, y)) { context.moveTo(left + cell, top); context.lineTo(left + cell, top + cell); }
    }
    context.stroke();
  }

  // 돌 덩어리: 칸 사이 줄 없이 한 면, 바깥 위·왼쪽은 밝게 아래·오른쪽은 어둡게, 군데군데 얼룩과 금
  drawRock(context, cells, cellX, cellY, cell, alpha = 1) {
    const has = (x, y) => cells.some(([cx, cy]) => cx === x && cy === y);
    const hash = (x, y) => ((x * 73856093) ^ (y * 19349663)) >>> 0;
    context.save();
    context.globalAlpha = alpha;
    context.fillStyle = ROCK_COLOR;
    for (const [x, y] of cells) context.fillRect(cellX(x) - 0.5, cellY(y) - 0.5, cell + 1, cell + 1);
    for (const [x, y] of cells) {
      const h = hash(x, y);
      context.fillStyle = withAlpha(h % 2 ? ROCK_LIGHT : ROCK_DARK, 0.18);
      context.beginPath();
      context.arc(cellX(x) + cell * (0.3 + (h % 5) * 0.1), cellY(y) + cell * (0.3 + ((h >> 3) % 5) * 0.1), cell * (0.15 + (h % 3) * 0.06), 0, Math.PI * 2);
      context.fill();
      if (h % 4 === 0) {
        context.strokeStyle = withAlpha(ROCK_DARK, 0.7);
        context.lineWidth = 1.2;
        context.beginPath();
        context.moveTo(cellX(x) + cell * 0.2, cellY(y) + cell * 0.25);
        context.lineTo(cellX(x) + cell * 0.5, cellY(y) + cell * 0.55);
        context.lineTo(cellX(x) + cell * 0.45, cellY(y) + cell * 0.85);
        context.stroke();
      }
    }
    const edge = Math.max(2, cell * 0.12);
    for (const [x, y] of cells) {
      const left = cellX(x);
      const top = cellY(y);
      context.fillStyle = ROCK_LIGHT;
      if (!has(x, y - 1)) context.fillRect(left, top, cell, edge);
      if (!has(x - 1, y)) context.fillRect(left, top, edge, cell);
      context.fillStyle = ROCK_DARK;
      if (!has(x, y + 1)) context.fillRect(left, top + cell - edge, cell, edge);
      if (!has(x + 1, y)) context.fillRect(left + cell - edge, top, edge, cell);
    }
    context.strokeStyle = ROCK_DARK;
    context.lineWidth = 1.5;
    this.outline(context, cells, cellX, cellY, cell);
    context.restore();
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
    // 왼쪽: 페달 (보관은 이 모드에 없다)
    const gear = game.me.gear;
    const gaugeTop = board.y;
    const gaugeHeight = board.height;
    let y = painter.panel({ x: left, y: gaugeTop, width: sideWidth, height: gaugeHeight }, '페달');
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
    pilot.queue.slice(0, 3).forEach((type, index) => painter.piece(type, right + sideWidth / 2, y + cell * (1.1 + index * 2.3), cell * (index ? 0.55 : 0.75), index ? 0.7 : 1, game.players[game.meIndex].color));
    // 오른쪽 아래: 팀 줄
    const statsY = board.y + cell * 9;
    painter.panel({ x: right, y: statsY, width: sideWidth, height: cell * 3 }, '팀 줄');
    painter.text(`${game.referee.stats.lines}`, right + cell * 0.6, statsY + cell * 2.5, { size: 1.1, display: true, color: THEME.text });
  }

  // 다리 판자 자리 (화면 좌표): 걷는 친구 기준 (drawStrip 과 같은 계산)
  // 지운 줄이 날아가 닿는 계단 자리 (구름 아래로)
  plankSpot(layout, index) {
    const g = this.towerGeometry(layout);
    const { cell } = layout;
    return { x: g.stepX(index), y: Math.max(g.castleBase + cell * 2.4, g.screenY(index + 1)), width: g.stepWidth, height: g.rise };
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
  // ---------- 시작 소개 (main 이 카운트다운 전에 보여 준다. t = 시작부터 초, 누르면 건너뛴다) ----------
  // 할 일 한 줄 + 움직이는 그림: 여러 사람의 블록이 모여 한 줄을 채우고, 그 줄이 지워져 계단이 되고, 팀이 한 칸 오른다
  drawIntro(painter, screen, t) {
    const game = this.game;
    const context = painter.context;
    this.draw(painter, screen, null, 0);
    context.fillStyle = withAlpha(THEME.scrim, 0.85 * easeOut(t / 0.3));
    context.fillRect(screen.x, screen.y, screen.width, screen.height);
    const u = Math.max(12, Math.min(screen.width / 26, screen.height / 13, 32));
    const savedUnit = painter.unit;
    painter.unit = u;
    const cx = screen.x + screen.width / 2;
    let y = screen.y + Math.max(u * 0.5, (screen.height - u * 11.6) / 2);
    context.globalAlpha = easeOut(t / 0.4);
    painter.label(game.level ? `${game.level.name} · ${game.level.distance} m` : '끝없는 탑', cx, y + u * 0.6, { align: 'center', size: 0.55, color: THEME.accent });
    painter.text('다 같이 줄을 채워 탑을 올라요!', cx, y + u * 1.9, { size: 1.05, display: true, align: 'center' });
    context.globalAlpha = 1;
    y += u * 2.7;
    this.drawIntroScene(context, cx, y, u, t);
    y += u * 7.6;
    const barWidth = Math.min(screen.width - u * 2, u * 16);
    painter.bar({ x: cx - barWidth / 2, y, width: barWidth, height: 3 }, t / this.introSeconds(), THEME.accent);
    painter.label(matchMedia('(pointer: coarse)').matches ? '누르면 건너뛰기' : 'Enter · 건너뛰기', cx + barWidth / 2, y + u * 0.7, { align: 'right', size: 0.38 });
    painter.unit = savedUnit;
  }

  introSeconds() { return 7; }

  // 움직이는 그림 (한 번에 4.4초, 되풀이): 왼쪽은 작은 보드, 가운데 화살표, 오른쪽은 계단과 팀
  // 0~1.5 세 사람의 블록이 차례로 떨어져 맨 아랫줄을 채운다 → 1.6 줄이 번쩍 → 2.0 줄의 칸들이 색 그대로 계단 자리로 날아가
  // → 2.6 새 계단이 된다 → 2.9 팀이 한 칸 폴짝 오른다
  drawIntroScene(context, cx, top, u, time) {
    const t = time % 4.4;
    const c = u * 0.8;                       // 보드 한 칸
    const cols = 8;
    const rows = 5;
    const steps = { w: u * 1.6, h: u * 0.75 }; // 계단 한 칸
    const gap = u * 2.4;
    const total = cols * c + gap + steps.w * 4;
    const boardX = cx - total / 2;
    const boardY = top + u * 1.2;
    const bottom = boardY + rows * c;
    steps.x = boardX + cols * c + gap;
    steps.base = bottom;
    // 사람마다 색 하나 (혼자라도 친구 색을 보여 준다: 같이 하는 놀이)
    const colors = [0, 1, 2].map((i) => this.game.players[i]?.color || ['#22e5ff', '#ff5cd6', '#ffb020'][i]);
    // 보드 틀
    context.fillStyle = withAlpha(THEME.boardBackground, 0.9);
    context.fillRect(boardX, boardY, cols * c, rows * c);
    context.strokeStyle = THEME.panelEdge;
    context.lineWidth = 2;
    context.strokeRect(boardX - 1, boardY - 1, cols * c + 2, rows * c + 2);
    // 블록 셋. 칸 = [x, 아래에서 몇째 줄] (0 = 맨 아랫줄)
    const pieces = [
      { color: colors[0], at: 0.0, cells: [[0, 0], [1, 0], [2, 0], [0, 1]] },
      { color: colors[1], at: 0.5, cells: [[3, 0], [4, 0], [3, 1], [4, 1]] },
      { color: colors[2], at: 1.0, cells: [[5, 0], [6, 0], [7, 0], [6, 1]] },
    ];
    const cleared = t >= 2.0;
    const settle = easeOut((t - 2.0) / 0.3); // 지운 뒤 위 칸이 한 줄 내려온다
    for (const piece of pieces) {
      if (t < piece.at) continue;
      const drop = (1 - easeOut((t - piece.at) / 0.45)) * (rows - 1) * c;
      for (const [x, row] of piece.cells) {
        if (row === 0 && cleared) continue;
        this.introCell(context, boardX + x * c, bottom - (row + 1) * c - drop + (row > 0 && cleared ? settle * c : 0), c, piece.color);
      }
    }
    if (t >= 1.6 && t < 2.0) {
      context.fillStyle = withAlpha('#ffffff', 0.3 + 0.45 * (0.5 + 0.5 * Math.sin((t - 1.6) * 40)));
      context.fillRect(boardX, bottom - c, cols * c, c);
    }
    // 화살표: 줄 → 계단
    const arrowX = boardX + cols * c + gap / 2;
    const arrowY = bottom - c * 1.5;
    const pulse = t >= 1.6 && t < 2.8 ? 1 : 0.35;
    context.save();
    context.globalAlpha *= pulse;
    context.strokeStyle = THEME.accent;
    context.lineWidth = Math.max(2, u * 0.12);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(arrowX - u * 0.6, arrowY);
    context.lineTo(arrowX + u * 0.5, arrowY);
    context.moveTo(arrowX + u * 0.15, arrowY - u * 0.35);
    context.lineTo(arrowX + u * 0.5, arrowY);
    context.lineTo(arrowX + u * 0.15, arrowY + u * 0.35);
    context.stroke();
    context.restore();
    // 계단: 처음 셋 + 줄이 바뀐 새 계단 (넷째)
    const stepTop = (index) => steps.base - (index + 1) * steps.h;
    const drawStep = (index, alpha = 1) => {
      const x = steps.x + index * steps.w;
      const y = stepTop(index);
      context.fillStyle = withAlpha(ART_COLORS.stoneLight, alpha);
      context.fillRect(x, y, steps.w, steps.base - y);
      context.strokeStyle = withAlpha('#000000', 0.25 * alpha);
      context.lineWidth = 1.5;
      context.strokeRect(x + 0.75, y + 0.75, steps.w - 1.5, steps.h - 1.5);
    };
    for (let i = 0; i < 3; i++) drawStep(i);
    if (t >= 2.5) drawStep(3, easeOut((t - 2.5) / 0.2));
    // 날아가는 줄: 칸마다 색 그대로, 새 계단 자리에 나란히 모인다
    if (t >= 2.0 && t < 2.75) {
      const p = easeOut((t - 2.0) / 0.55);
      const rowColor = (x) => pieces.find((piece) => piece.cells.some(([px, row]) => px === x && row === 0)).color;
      context.save();
      context.globalAlpha *= t > 2.55 ? 1 - (t - 2.55) / 0.2 : 1;
      for (let x = 0; x < cols; x++) {
        const fromX = boardX + x * c;
        const toX = steps.x + 3 * steps.w + (x / cols) * steps.w;
        const width = c + (steps.w / cols - c) * p;
        const height = c + (steps.h - c) * p;
        const fromY = bottom - c;
        const toY = stepTop(3);
        const arc = Math.sin(p * Math.PI) * u * 0.8;
        context.fillStyle = rowColor(x);
        context.fillRect(fromX + (toX - fromX) * p, fromY + (toY - fromY) * p - arc, Math.max(2, width - 1), height);
      }
      context.restore();
    }
    // 물: 계단 아래에서 찰랑
    context.fillStyle = withAlpha(ART_COLORS.water, 0.85);
    const waterY = steps.base - steps.h * 0.4 + Math.sin(time * 3) * u * 0.06;
    context.fillRect(steps.x - u * 0.2, waterY, steps.w * 4 + u * 0.4, steps.base + u * 0.3 - waterY);
    // 팀: 셋째 계단에 서 있다가, 새 계단이 생기면 한 칸 오른다
    this.game.players.slice(0, 4).forEach((player, index) => {
      const delay = index * 0.08;
      const p = t < 2.9 + delay ? 0 : easeOut((t - 2.9 - delay) / 0.45);
      const stepIndex = p >= 0.5 ? 3 : 2;
      const footX = steps.x + (2 + p) * steps.w + steps.w * (0.2 + index * 0.18);
      const footY = stepTop(stepIndex) - Math.sin(p * Math.PI) * u * 0.45;
      const mood = p > 0 && p < 1 ? 'walk' : t > 3.4 ? 'cheer' : 'stand';
      drawClimber(context, { x: footX, y: footY, u: u * 0.95, color: player.color, time, mood, me: index === this.game.meIndex, phase: index * 1.7 });
    });
  }

  introCell(context, x, y, size, color) {
    context.fillStyle = color;
    context.fillRect(x + 1, y + 1, size - 2, size - 2);
    context.fillStyle = withAlpha('#ffffff', 0.25);
    context.fillRect(x + 1, y + 1, size - 2, size * 0.18);
  }

  drawFinish(painter, screen, t) {
    if (this.game.overReason === 'arrived') {
      this.drawVictory(painter, screen, t);
      return;
    }
    // 계단이 모자랐다: 물이 팀원까지 차올라 둥둥, 오른 높이
    this.draw(painter, screen, null, 0, Math.min(t, 1.2));
    const layout = this.layout(screen);
    const savedUnit = painter.unit;
    painter.unit = layout.cell;
    const context = painter.context;
    const fade = clamp((t - 0.8) / 0.6, 0, 1);
    context.fillStyle = withAlpha(THEME.scrim, 0.75 * fade);
    context.fillRect(0, 0, screen.width, screen.height);
    context.globalAlpha = fade;
    const level = this.game.level;
    painter.text(level ? `${this.game.meters()} / ${level.distance} m` : `${this.game.meters()} m`, screen.width / 2, screen.height * 0.48,
      { size: 3, display: true, align: 'center', color: THEME.text, glow: THEME.accent });
    painter.text(`${level ? `${level.name} 꼭대기까지 못 갔어요 · ` : ''}${this.game.players.length}명이 함께 · 팀 줄 ${this.game.referee.stats.lines}`,
      screen.width / 2, screen.height * 0.48 + layout.cell * 1.6, { size: 0.7, align: 'center', color: THEME.quiet });
    context.globalAlpha = 1;
    painter.unit = savedUnit;
  }

  // 꼭대기 도착: 팀이 마지막 계단을 올라 성 발코니에 서고, 마법사가 "물러가라!" 하는 순간 다 같이 "영차!" 뛰어 쿵 내려앉는다.
  // 발코니가 들썩여 마법사가 튕겨 날아가 저 아래 물에 풍덩. 모자는 팔랑팔랑 내려와 내 머리에. 그다음 꼭대기! + 걸린 시간 + 별.
  // (0~0.6초 동안 게임 화면에서 바뀐다)
  drawVictory(painter, screen, t) {
    const context = painter.context;
    const game = this.game;
    const level = game.level;
    if (t < 0.6) this.draw(painter, screen, null, 0);
    const u = Math.min(screen.height / 11, screen.width / 16);
    const savedUnit = painter.unit;
    painter.unit = u;
    context.save();
    context.globalAlpha = clamp(t / 0.6, 0, 1);
    const W = screen.width;
    const H = screen.height;
    const sky = context.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, THEME.skyTop);
    sky.addColorStop(1, THEME.skyBottom);
    context.fillStyle = sky;
    context.fillRect(0, 0, W, H);
    // 먼 구름
    for (let i = 0; i < 8; i++) drawCloud(context, ((i * 0.37) % 1) * W, H * (0.25 + ((i * 0.53) % 1) * 0.45), u * (0.8 + (i % 3) * 0.3), 0.35);
    // 저 아래 물
    const waterY = H * 0.9;
    context.fillStyle = withAlpha(ART_COLORS.water, 0.75);
    context.fillRect(0, waterY, W, H - waterY);
    context.fillStyle = withAlpha(ART_COLORS.waterLight, 0.7);
    context.fillRect(0, waterY - 2, W, 4);
    // 탑 줄기와 계단 (왼쪽 아래에서 발코니로)
    const balconyY = H * 0.6;
    const balconyLeft = W * 0.42;
    context.fillStyle = ART_COLORS.stone;
    context.fillRect(W * 0.46, balconyY, W * 0.3, waterY - balconyY);
    const steps = 9;
    const stepW = (balconyLeft - W * 0.1) / steps;
    const stepRise = (waterY - balconyY) / steps * 0.75;
    const stepTop = (i) => balconyY + (steps - i) * stepRise;
    for (let i = 0; i < steps; i++) {
      const x = W * 0.1 + i * stepW;
      context.fillStyle = WOOD_DARK;
      context.fillRect(x, stepTop(i), stepW + 1, stepRise);
      context.fillStyle = WOOD;
      context.fillRect(x, stepTop(i), stepW + 1, stepRise * 0.4);
    }
    // 성 (발코니가 바닥). 쿵 하면 발코니가 들썩인다
    const thump = t > 2.6 && t < 3.0 ? Math.sin((t - 2.6) * 40) * u * 0.08 * (1 - (t - 2.6) / 0.4) : 0;
    context.save();
    context.translate(0, thump);
    drawCastle(context, { x: W * 0.66, baseY: balconyY, u: u * 1.4, width: W * 0.5 });
    context.restore();
    // 팀: 0~1.8초에 마지막 계단을 올라 발코니에 선다. 2.2~2.6 영차! 뛰기
    const climb = clamp(t / 1.8, 0, 1);
    const players = game.players;
    const hatLanded = t > 4.1;
    const meSpot = [balconyLeft + u * 0.6, balconyY];
    players.forEach((_, slot) => {
      const player = players[this.seatAt(slot)];
      const index = slot; // 자리 차례 (0 = 나, 맨 앞)
      const goal = [balconyLeft + u * (0.6 + index * 0.58), balconyY];
      const startStep = Math.max(0, 2 - index * 0.4);
      const along = clamp(climb * (1 + index * 0.25) - index * 0.25, 0, 1);
      const stairX = W * 0.1 + (startStep + along * (steps - startStep)) * stepW;
      const onStairs = stairX < balconyLeft;
      const x = onStairs ? stairX : balconyLeft + (goal[0] - balconyLeft) * clamp((t - 1.0 - index * 0.12) / 0.6, 0, 1);
      const y = onStairs ? stepTop(Math.min(steps - 1, (stairX - W * 0.1) / stepW)) : balconyY;
      const jump = t > 2.2 && t < 2.6 ? Math.sin(((t - 2.2) / 0.4) * Math.PI) * u * 0.9 : 0;
      const mood = t > 3.7 ? 'cheer' : t < 1.8 ? 'walk' : 'wait';
      drawClimber(context, { x, y: y + thump - jump, u: u * 1.2, color: player.color, time: this.time + t, mood, me: index === 0, phase: index * 1.7, hat: index === 0 && hatLanded });
      if (index === 0) meSpot[0] = x;
    });
    if (t > 2.15 && t < 2.7) painter.text('영차!', balconyLeft + u * 1.8, balconyY - u * 2.6, { size: 0.9, display: true, align: 'center', color: '#ffffff', glow: THEME.accent });
    if (t > 2.6 && t < 3.2) painter.text('쿵!', W * 0.6, balconyY + u * 0.9, { size: 1.1, display: true, align: 'center', color: ART_COLORS.glow });
    // 마법사: 발코니 오른쪽. 1.2~2.6 주문, 2.6 튕겨 날아가 3.7 물에 풍덩, 4.2 머리만 내밀고 푸하!
    const home = [W * 0.72, balconyY];
    const splashX = W * 0.3;
    const fly = clamp((t - 2.6) / 1.1, 0, 1);
    if (t < 2.6) {
      const pose = t < 1.2 ? 'idle' : 'cast';
      drawWizard(context, { x: home[0], y: home[1] + thump, u: u * 1.3, time: this.time + t, pose, glow: pose === 'cast' ? '#b99cff' : null, cloud: false });
      if (t > 1.2) drawBubble(painter, home[0] + u * 0.3, home[1] - u * 3.1, t < 2.2 ? '물러가라!' : '어어?!', u * 1.2);
    } else if (fly < 1) {
      const x = home[0] + (splashX - home[0]) * fly;
      const y = home[1] + (waterY + u - home[1]) * fly * fly - Math.sin(fly * Math.PI) * H * 0.45;
      drawWizard(context, { x, y, u: u * 1.3, time: this.time + t, pose: 'panic', hat: false, cloud: false, spin: fly * Math.PI * 6 });
    } else if (t > 4.0) {
      // 머리만 물 위로
      const bob = Math.sin((t - 4) * 4) * u * 0.05;
      context.save();
      context.beginPath();
      context.rect(0, 0, W, waterY + 1);
      context.clip();
      drawWizard(context, { x: splashX, y: waterY + u * 1.25 + bob, u: u * 1.3, time: this.time + t, pose: 'panic', hat: false, cloud: false });
      context.restore();
      if (t < 5.4) drawBubble(painter, splashX + u * 0.3, waterY - u * 1.3, '푸하!', u * 1.1);
    }
    if (t > 3.7 && t < 4.5) drawSplash(context, splashX, waterY, u * 1.4, (t - 3.7) / 0.8);
    // 모자: 튕길 때 벗겨져 팔랑팔랑 내 머리로 (2.6~4.1초)
    if (t >= 2.6 && !hatLanded) {
      const p = (t - 2.6) / 1.5;
      const top = [home[0], home[1] - u * 4.5];
      const head = [meSpot[0], balconyY - u * 1.2 * 0.98];
      const x = top[0] + (head[0] - top[0]) * p + Math.sin(p * Math.PI * 4) * u * 0.8 * (1 - p);
      const y = top[1] + (head[1] - top[1]) * p - Math.sin(p * Math.PI) * u * 1.5;
      drawHat(context, x, y, u * 0.66, Math.sin(p * Math.PI * 4) * 0.5);
    }
    // 꽃가루
    const cheer = clamp((t - 3.7) / 0.3, 0, 1);
    if (cheer > 0) {
      for (let i = 0; i < 40; i++) {
        const age = ((t - 3.7) * 0.5 + i * 0.137) % 1;
        const x = (i * 0.618 % 1) * W + Math.sin(t * 2 + i) * u * 0.4;
        context.fillStyle = [ART_COLORS.glow, PLAYER_CONFETTI[i % 3], '#ffffff', ART_COLORS.roof, ART_COLORS.waterLight][i % 5];
        context.globalAlpha = cheer * 0.85;
        context.fillRect(x, age * H, u * 0.14, u * 0.22);
      }
      context.globalAlpha = 1;
    }
    // 꼭대기! + 시간 + 별
    const banner = clamp((t - 4.4) / 0.4, 0, 1);
    if (banner > 0) {
      const seconds = game.elapsed;
      const stars = starsFor(level, seconds);
      const centerX = W / 2;
      const top = H * 0.06;
      context.globalAlpha = banner;
      painter.roundRect(centerX - u * 4.6, top, u * 9.2, u * 4.0, u * 0.4, withAlpha(THEME.scrim, 0.82));
      painter.text('꼭대기!', centerX, top + u * 1.3, { size: 1.5 * (1 + (1 - banner) * 0.3), display: true, align: 'center', color: THEME.text, glow: THEME.accent });
      const time = `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
      const [two, three] = starTimes(level).map((sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
      painter.text(`${level.name} · ${time}`, centerX, top + u * 2.0, { size: 0.5, weight: 700, hud: true, align: 'center', color: THEME.quiet });
      for (let i = 0; i < 3; i++) {
        const pop = clamp((t - 4.8 - i * 0.3) / 0.25, 0, 1);
        const x = centerX + (i - 1) * u * 1.1;
        const y = top + u * 2.75;
        drawStar(context, x, y, u * 0.42, null, withAlpha(THEME.quiet, 0.6));
        if (i < stars && pop > 0) drawStar(context, x, y, u * 0.42 * (pop < 1 ? 1 + Math.sin(pop * Math.PI) * 0.4 : 1), ART_COLORS.star);
      }
      painter.text(`★★ ${two} 안에 · ★★★ ${three} 안에`, centerX, top + u * 3.6, { size: 0.32, hud: true, align: 'center', color: THEME.quiet });
    }
    context.restore();
    painter.unit = savedUnit;
  }
}

