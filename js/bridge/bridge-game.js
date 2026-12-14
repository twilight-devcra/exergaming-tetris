// 다리 모드 한 판 (js/main.js 가 Game 대신 쓴다): 심판 + 연결 흉내 + 나 + 봇 팀원.
// 지금은 연결 없이 이 태블릿 안에서 다 돈다. 연결 흉내(FakeLink)가 메시지를 설정한 만큼 늦게 전해서,
// 실제 중계를 거칠 때처럼 다른 사람 블록이 늦게 보이고, 가끔 내 블록이 팀원 블록과 겹쳐 그 칸만 사라진다.
// main 이 쓰는 Game 모양: update, over, frameEvents, engine.end, summary, variant(= 자기 자신), targetRpm, settings
import { BRIDGE, boardWidth } from './rules.js';
import { levelById, starsFor } from './levels.js';
import { BridgeReferee } from './referee.js';
import { BridgeClient } from './client.js';
import { BridgeBot } from './bot.js';
import { FakeLink } from './link.js';
import { BridgeView } from './bridge-draw.js';

export const PLAYER_COLORS = ['#22e5ff', '#ff5cd6', '#ffb020', '#b8ff3d', '#a66bff', '#ff8a3d'];

export class BridgeGame {
  // settings: { targetRpm, bridgeTeam (나 포함 인원), bridgeLatencyMs }
  constructor(settings, seed = Date.now(), { headless = false } = {}) {
    this.settings = { maxSeconds: Infinity, raid: null, ...settings };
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
      hazards: this.settings.bridgeHazards ?? true, random, level: this.level });
    this.link.attach('ref', (from, message) => this.referee.onMessage(from, message), false);
    this.clients = this.players.map((player) => {
      const client = new BridgeClient({ id: player.id, index: player.index, players: team, width: this.width, seed: seed + player.index * 7919, startPlanks: this.level?.start ?? BRIDGE.START_PLANKS,
        send: (to, message) => this.link.post(player.id, to, message, to === 'ref' ? 1 : 2) });
      this.link.attach(player.id, (from, message) => client.receive(from, message));
      return client;
    });
    this.me = this.clients[0];
    this.bots = this.clients.slice(1).map((client, index) => new BridgeBot(client, { skill: 0.85 + ((index * 0.37) % 0.3), random }));
    this.engine = { end: (reason) => this.end(reason), score: 0, lines: 0 };
    this.view = headless ? null : new BridgeView(this);
  }

  get targetRpm() { return this.settings.targetRpm; }
  get bridge() { return this.me.bridge; }

  // actions: { moveSteps, softDrop, rotateCW, rotateCCW, hardDrop, hold } — 아래 키와 세게 떨어뜨리기는 이 모드에서 쓰지 않는다 (페달로만 빨리)
  update(deltaSeconds, actions, rpm) {
    if (this.over) return;
    this.rpm = rpm;
    this.elapsed += deltaSeconds;
    this.recordStats(deltaSeconds);
    this.link.advance(deltaSeconds);
    this.referee.tick(deltaSeconds);
    this.me.update(deltaSeconds, actions, rpm / this.targetRpm);
    for (const bot of this.bots) bot.client.update(deltaSeconds, bot.actions(deltaSeconds), bot.ratio());
    this.frameEvents = [];
    this.view?.take(this.me.events);
    this.me.events = [];
    for (const bot of this.bots) bot.client.events = [];
    if (this.me.ended) this.end(this.me.ended.result === 'arrived' ? 'arrived' : 'fell');
  }

  end(reason) {
    if (this.over) return;
    this.over = true;
    this.overReason = reason;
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
      myLines: refStats.lineClears.me || 0,
      merged: this.me.stats.merged,
      wipes: this.me.stats.wipes,
      latencyMs: this.settings.bridgeLatencyMs ?? 150,
      level: this.level?.id || 0,
      arrived: this.overReason === 'arrived',
      stars: this.overReason === 'arrived' ? starsFor(this.level, this.elapsed) : 0,
    };
  }

  // ---------- 화면 (js/bridge/bridge-draw.js) ----------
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
