// 다리 모드 한 판 (js/main.js 가 Game 대신 쓴다): 심판 + 연결 흉내 + 나 + 봇 팀원.
// 지금은 연결 없이 이 태블릿 안에서 다 돈다. 연결 흉내(FakeLink)가 메시지를 설정한 만큼 늦게 전해서,
// 실제 중계를 거칠 때처럼 다른 사람 블록이 늦게 보이고, 가끔 내 블록이 팀원 블록과 겹쳐 그 칸만 사라진다.
// main 이 쓰는 Game 모양: update, over, frameEvents, engine.end, summary, variant(= 자기 자신), targetRpm, settings
import { BRIDGE, boardWidth, applyTowerTuning } from './rules.js';
import { serverTuning } from '../tuning.js';
import { levelById, starsFor } from './levels.js';
import { BridgeReferee } from './referee.js';
import { BridgeClient } from './client.js';
import { BridgeBot } from './bot.js';
import { FakeLink } from './link.js';
import { NetLink } from './net.js';
import { zoneOf } from './rules.js';
import { BridgeView } from './bridge-draw.js';
import { boardShape } from './balance.js';

export const PLAYER_COLORS = ['#22e5ff', '#ff5cd6', '#ffb020', '#b8ff3d', '#a66bff', '#ff8a3d'];

export class BridgeGame {
  // settings: { targetRpm, bridgeTeam (나 포함 인원), bridgeLatencyMs }
  // settings.net = { session, start }: 중계로 여러 태블릿이 함께 (js/bridge/net.js). start = 방장이 정한 자리, 탑, 씨앗
  constructor(settings, seed = Date.now(), { headless = false, clock = () => performance.now() } = {}) {
    if (settings.net) return this.setupNet(settings, { headless, clock });
    this.settings = { maxSeconds: Infinity, raid: null, ...settings };
    // 서버 난이도 값 (이 기기에 받아 둔 것). 시험 도구는 settings.towerTuning 으로 정한다
    this.tuning = applyTowerTuning(this.settings.towerTuning ?? serverTuning().tower);
    this.seed = seed;
    this.elapsed = 0;
    this.rpm = 0;
    this.level = 1;
    this.frameEvents = [];
    this.over = false;
    this.overReason = '';
    this.stats = { rpmTimeSum: 0, secondsAtTarget: 0, pedalSeconds: 0, rpmTrace: [], traceTimer: 0 };
    this.variant = this;
    let rng = (seed % 2147483646) + 1;
    const random = () => (rng = (rng * 48271) % 2147483647) / 2147483647;
    const team = Math.max(1, Math.min(6, Math.round(this.settings.bridgeTeam || 6)));
    this.level = levelById(this.settings.bridgeLevel); // 노선 (없으면 끝없이)
    this.width = boardWidth(team);
    this.players = Array.from({ length: team }, (_, index) => ({
      id: index === 0 ? 'me' : `bot${index}`, index, label: index === 0 ? '나' : `${index + 1}`, color: PLAYER_COLORS[index], bot: index > 0,
    }));
    this.link = new FakeLink({ latencyMs: this.settings.bridgeLatencyMs ?? 150, random });
    this.referee = new BridgeReferee({ width: this.width, players: this.players, send: (to, message) => this.link.post('ref', to, message, 1),
      hazards: this.settings.bridgeHazards ?? true, random, level: this.level, water: !this.settings.balance, schedule: this.settings.balance?.schedule });
    this.link.attach('ref', (from, message) => this.referee.onMessage(from, message), false);
    this.clients = this.players.map((player) => {
      const client = new BridgeClient({ id: player.id, index: player.index, players: team, width: this.width, seed: seed + player.index * 7919, startPlanks: BRIDGE.START_PLANKS,
        send: (to, message) => this.link.post(player.id, to, message, to === 'ref' ? 1 : 2) });
      this.link.attach(player.id, (from, message) => client.receive(from, message));
      return client;
    });
    this.meIndex = 0;
    this.me = this.clients[0];
    this.bots = this.clients.slice(1).map((client, index) => new BridgeBot(client, { skill: 0.85 + ((index * 0.37) % 0.3), random }));
    this.engine = { end: (reason) => this.end(reason), score: 0, lines: 0 };
    // 밸런스 측정 (js/bridge/balance.js): 내 줄 지우기 시각, 0.5초마다 보드 (계단, 지울 수 있는 칸, 구멍), 위험 알림 시각, 구역 비움 시각
    this.balanceTrace = this.settings.balance ? { clears: [], snaps: [], hazards: [], wipes: [], snapAt: 0 } : null;
    this.view = headless ? null : new BridgeView(this);
  }

  // ---------- 여러 태블릿 ----------
  // 자리 순서 = 구역 순서 = 색. 방장 태블릿: 심판 + 내 자리 + 봇 자리. 다른 태블릿: 내 자리만 (다른 자리는 구역만 안다)
  setupNet(settings, { headless, clock }) {
    const { session, start } = settings.net;
    this.settings = { maxSeconds: Infinity, raid: null, ...settings, bridgeLevel: start.level, bridgeHazards: start.hazards };
    this.tuning = applyTowerTuning(start.tuning); // 방장이 출발 때 정한 서버 난이도 값: 모든 태블릿이 같은 값으로
    this.seed = start.seed;
    this.networked = true;
    this.session = session;
    this.hostId = start.host;
    this.isHost = start.host === session.me;
    this.clock = clock;
    this.elapsed = 0;
    this.rpm = 0;
    this.frameEvents = [];
    this.over = false;
    this.overReason = '';
    this.stats = { rpmTimeSum: 0, secondsAtTarget: 0, pedalSeconds: 0, rpmTrace: [], traceTimer: 0 };
    this.variant = this;
    let rng = (start.seed % 2147483646) + 1;
    const random = () => (rng = (rng * 48271) % 2147483647) / 2147483647;
    const team = start.seats.length;
    this.level = levelById(start.level);
    this.width = boardWidth(team);
    this.meIndex = start.seats.findIndex((seat) => seat.id === session.me);
    this.players = start.seats.map((seat, index) => ({
      id: seat.id, index, name: seat.name, label: index === this.meIndex ? '나' : `${index + 1}`, color: PLAYER_COLORS[index], bot: !!seat.bot,
    }));
    this.link = new NetLink(session, start.round, start.host);
    if (this.isHost) {
      this.referee = new BridgeReferee({ width: this.width, players: this.players, send: (to, message) => this.link.post('ref', to, message),
        hazards: start.hazards, random, level: this.level });
      this.link.attach('ref', (from, message) => this.referee.onMessage(from, message), false);
    } else {
      // 팀 줄 수는 심판 대신 지운 줄 소식으로 센다
      this.referee = { stats: { lines: 0, lineClears: {} } };
    }
    this.clients = this.players.map((player) => {
      const local = player.index === this.meIndex || (this.isHost && player.bot);
      if (!local) return { id: player.id, zone: zoneOf(player.index, team, this.width), shadow: true };
      const client = new BridgeClient({ id: player.id, index: player.index, players: team, width: this.width, seed: start.seed + player.index * 7919,
        startPlanks: BRIDGE.START_PLANKS, send: (to, message) => this.link.post(player.id, to, message) });
      this.link.attach(player.id, (from, message) => client.receive(from, message));
      return client;
    });
    this.me = this.clients[this.meIndex];
    this.bots = this.isHost ? this.clients.filter((client, index) => !client.shadow && index !== this.meIndex)
      .map((client, index) => new BridgeBot(client, { skill: 0.85 + ((index * 0.37) % 0.3), random })) : [];
    this.engine = { end: (reason) => this.end(reason), score: 0, lines: 0 };
    this.view = headless ? null : new BridgeView(this);
    this.pumpAt = null;
    this.syncAt = -Infinity;
    this.reconnects = session.reconnects;
    this.hostLostFor = 0;
    return this;
  }

  // 심판·봇·연결은 그림과 상관없이 벽시계로 돈다: 매 프레임, 쉬는 중(idle), 화면이 가려졌을 때(main 의 타이머) 모두 부른다
  pump() {
    const time = this.clock();
    const deltaSeconds = this.pumpAt === null ? 0 : Math.min(1.5, (time - this.pumpAt) / 1000);
    this.pumpAt = time;
    if (this.over || deltaSeconds <= 0) return deltaSeconds;
    this.link.advance();
    if (this.isHost) {
      this.referee.tick(deltaSeconds);
      for (const bot of this.bots) bot.client.update(deltaSeconds, bot.actions(deltaSeconds), bot.ratio());
      for (const bot of this.bots) bot.client.events = [];
    } else {
      this.watchHost(deltaSeconds);
      // 연결이 끊겼다 이어졌거나 소식이 빠졌다: 지금 보드를 다시 받는다 (2초에 한 번까지)
      const reconnected = this.session.reconnects !== this.reconnects;
      if ((reconnected || this.me.needsSync()) && this.me.clock - this.syncAt > 2) {
        this.reconnects = this.session.reconnects;
        this.syncAt = this.me.clock;
        this.link.post(this.me.id, 'ref', { t: 'sync' });
      }
    }
    return deltaSeconds;
  }

  // 방장이 4초 넘게 끊기면 중계가 다른 사람을 방장으로 정한다: 심판이 없어졌으니 판을 끝낸다
  watchHost(deltaSeconds) {
    const host = this.session.relayMembers.find((member) => member.id === this.hostId);
    const gone = this.session.hostId !== this.hostId || !host?.connected;
    this.hostLostFor = gone ? this.hostLostFor + deltaSeconds : 0;
    if (this.hostLostFor > 6 || (this.session.hostId && this.session.hostId !== this.hostId)) this.end('host-lost');
  }

  idle() { if (this.networked) this.pump(); }

  get targetRpm() { return this.settings.targetRpm; }
  get bridge() { return this.me.bridge; }

  // actions: { moveSteps, softDrop, rotateCW, rotateCCW, hardDrop, hold } — 아래 키, 세게 떨어뜨리기, 보관은 이 모드에서 쓰지 않는다 (페달로만 빨리)
  update(deltaSeconds, actions, rpm) {
    if (this.over) return;
    this.rpm = rpm;
    this.elapsed += deltaSeconds;
    this.recordStats(deltaSeconds);
    if (this.networked) {
      this.pump();
      this.me.update(deltaSeconds, actions, rpm / this.targetRpm);
      if (!this.isHost) this.countLines(this.me.events);
    } else {
      this.link.advance(deltaSeconds);
      this.referee.tick(deltaSeconds);
      this.me.update(deltaSeconds, actions, rpm / this.targetRpm);
      for (const bot of this.bots) bot.client.update(deltaSeconds, bot.actions(deltaSeconds), bot.ratio());
    }
    this.frameEvents = [];
    for (const event of this.me.events) if (event.type === 'hazard' && event.phase === 'warn' && event.mine) this.hazardsOnMe = (this.hazardsOnMe || 0) + 1;
    if (this.balanceTrace) this.traceBalance();
    this.view?.take(this.me.events);
    this.me.events = [];
    for (const bot of this.bots) bot.client.events = [];
    if (this.me.ended) this.end(this.me.ended.result === 'arrived' ? 'arrived' : 'fell');
    if (this.balanceTrace && this.elapsed >= this.settings.balance.seconds) this.end('time');
  }

  traceBalance() {
    const trace = this.balanceTrace;
    for (const event of this.me.events) {
      if (event.type === 'clear') trace.clears.push({ t: this.elapsed, rows: event.rows.length, planks: event.planks });
      if (event.type === 'hazard' && event.phase === 'warn') trace.hazards.push({ t: this.elapsed, kind: event.hazard.kind });
      if (event.type === 'wipe' && event.mine) trace.wipes.push(this.elapsed);
    }
    if (this.elapsed >= trace.snapAt) {
      trace.snapAt += 0.5;
      const { holes, cells } = boardShape(this.referee.grid, this.width);
      trace.snaps.push({ t: this.elapsed, lines: this.referee.stats.lines, cells, holes });
    }
  }

  // 밸런스 측정에서 남은 초 (아니면 null)
  balanceLeft() { return this.balanceTrace ? Math.max(0, this.settings.balance.seconds - this.elapsed) : null; }

  end(reason) {
    if (this.over) return;
    this.over = true;
    this.overReason = reason;
    this.link.close?.();
  }

  // 방장이 아닌 태블릿: 팀 줄 수를 지운 줄 소식으로 센다 (끝 소식이 오면 심판의 기록으로 바꾼다)
  countLines(events) {
    const stats = this.referee.stats;
    for (const event of events) {
      if (event.type !== 'clear') continue;
      stats.lines += event.rows.length;
      if (event.by) stats.lineClears[event.by] = (stats.lineClears[event.by] || 0) + event.rows.length;
    }
    if (this.me.ended?.stats) this.referee.stats = this.me.ended.stats;
  }

  recordStats(deltaSeconds) {
    const stats = this.stats;
    stats.rpmTimeSum += this.rpm * deltaSeconds;
    if (this.rpm >= this.targetRpm * 0.9) stats.secondsAtTarget += deltaSeconds;
    if (this.rpm > 5) stats.pedalSeconds += deltaSeconds;
    stats.traceTimer += deltaSeconds;
    if (stats.traceTimer >= 1) {
      stats.traceTimer -= 1;
      stats.rpmTrace.push(Math.round(this.rpm));
    }
  }

  meters() { return this.me.bridge.planks; } // 오른 높이 = 쌓은 계단
  rankValue() { return this.meters(); }

  summary() {
    const duration = Math.max(this.elapsed, 0.001);
    const refStats = this.referee.stats;
    return {
      score: this.meters(),
      lines: refStats.lines,
      level: 1,
      durationSec: Math.round(this.elapsed * 10) / 10,
      endReason: this.overReason || 'quit',
      averageRpm: Math.round(this.stats.rpmTimeSum / duration),
      shareAtTarget: Math.round((this.stats.secondsAtTarget / duration) * 100) / 100,
      targetRpm: this.targetRpm,
      rpmTrace: this.stats.rpmTrace,
      seed: this.seed,
      teamSize: this.players.length,
      boardWidth: this.width,
      bridgeMeters: this.meters(),
      myPieces: this.me.stats.pieces,
      myLines: refStats.lineClears[this.me.id] || 0,
      merged: this.me.stats.merged,
      wipes: this.me.stats.wipes,
      latencyMs: this.networked ? (this.session.rtt ?? 0) : this.settings.bridgeLatencyMs ?? 150,
      networked: !!this.networked,
      level: this.level?.id || 0,
      arrived: this.overReason === 'arrived',
      stars: this.overReason === 'arrived' ? starsFor(this.level, this.elapsed) : 0,
      // 밸런스 조정용 (js/session-log.js 가 중계에 올린다)
      bots: this.players.filter((player) => player.bot).length,
      hazardsOn: this.settings.bridgeHazards ?? true,
      hazardsOnMe: this.hazardsOnMe || 0,
      tuning: this.tuning,
      meIndex: this.meIndex,
      ranReferee: !this.networked || this.isHost,
      // 심판을 돌린 기기 (혼자, 방장): 사람마다·시간 흐름·위험 요소 (js/bridge/referee.js telemetry)
      detail: !this.networked || this.isHost
        ? { ...this.referee.telemetry(), bots: this.players.map((player) => !!player.bot) } : null,
    };
  }

  // ---------- 화면 (js/bridge/bridge-draw.js) ----------
  // 시작 소개 화면 (탑, 팀, 규칙, 방해). 그 뒤 카운트다운은 숫자만
  introSeconds() { return this.view.introSeconds(); }
  drawIntro(painter, screen, t) { this.view.drawIntro(painter, screen, t); }
  get quietCountdown() { return true; }
  drawScene(painter, screen, overlay, deltaSeconds) { this.view.draw(painter, screen, overlay, deltaSeconds); }
  finishSeconds() { return this.overReason === 'arrived' ? 7.5 : 4; }
  drawFinish(painter, screen, t) { this.view.drawFinish(painter, screen, t); }
}

BridgeGame.id = 'cb';
BridgeGame.bridge = true;
BridgeGame.title = '마법사의 탑 (협동, 한 보드)';
BridgeGame.howTo = ['넓은 보드 하나에서 모두 함께 줄을 지워 마법사의 성으로 오르는 계단을 쌓아요. 물이 차오르기 전에! 마법사의 방해를 이겨 내요.', '블록은 페달을 밟는 만큼만 빨리 떨어져요. 내 구역이 꼭대기까지 차면 통째로 비워져요.'];
BridgeGame.createGame = (settings, seed) => new BridgeGame(settings, seed);
BridgeGame.RULES = BRIDGE;
