// 한 판의 진행: 엔진 + 변형 규칙 + 페달 + 시간/레벨. 화면과 무관하다.
import { Engine, gravityRowsPerSecond } from './engine.js';

export class Game {
  // settings: { targetRpm, startLevel, levelSeconds, maxSeconds }
  constructor(VariantClass, settings, seed = Date.now()) {
    this.settings = settings;
    this.seed = seed;
    this.engine = new Engine(seed);
    this.elapsed = 0;
    this.rpm = 0;
    this.revolutionsDelta = 0;
    this.level = settings.startLevel;
    this.frameEvents = [];
    this.stats = { rpmTimeSum: 0, secondsAtTarget: 0, pedalSeconds: 0, rpmTrace: [], traceTimer: 0 };
    this.variant = new VariantClass(this);
  }

  get over() { return this.engine.over; }
  get targetRpm() { return this.settings.targetRpm; }
  get timeLevel() {
    return Math.min(15, this.settings.startLevel + Math.floor(this.elapsed / this.settings.levelSeconds));
  }

  // actions: { moveSteps, softDrop, rotateCW, rotateCCW, hardDrop, hold, helpers: [bool, bool, bool] }
  update(deltaSeconds, actions, rpm, revolutionsDelta) {
    if (this.over) return;
    this.rpm = rpm;
    this.revolutionsDelta = revolutionsDelta;
    this.elapsed += deltaSeconds;
    this.recordStats(deltaSeconds);

    const engine = this.engine;
    const variant = this.variant;
    variant.update(deltaSeconds);
    this.level = variant.level();
    engine.level = this.level;
    engine.pointsMultiplier = variant.pointsMultiplier();

    if (!variant.boardFrozen()) {
      this.trySpawn();
      actions.helpers.forEach((pressed, index) => pressed && variant.helper(index));
      if (actions.hold) this.hold();
      if (actions.rotateCW) engine.rotate(1);
      if (actions.rotateCCW) engine.rotate(-1);
      if (actions.moveSteps) {
        const direction = Math.sign(actions.moveSteps);
        for (let i = 0; i < Math.abs(actions.moveSteps); i++) if (!engine.move(direction)) break;
      }
      if (actions.hardDrop) engine.hardDrop();
      const rowsPerSecond = gravityRowsPerSecond(this.level) * variant.gravityMultiplier();
      engine.tick(deltaSeconds, rowsPerSecond, actions.softDrop);
      this.trySpawn();
    }

    if (this.elapsed >= this.settings.maxSeconds) engine.end('time');
    this.frameEvents = engine.events;
    engine.events = [];
    for (const event of this.frameEvents) variant.onEvent(event);
  }

  trySpawn() {
    if (!this.engine.piece && !this.over && this.variant.takePiece()) this.engine.spawn();
  }

  // 처음 홀드할 때는 큐에서 새 블록이 나오므로, 블록 공급이 정해진 변형에서는 한 개를 쓴다
  hold() {
    const engine = this.engine;
    if (!engine.piece || engine.holdUsed) return;
    if (!engine.holdType && !this.variant.takePiece()) return;
    engine.hold();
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

  summary() {
    const duration = Math.max(this.elapsed, 0.001);
    return {
      score: this.engine.score,
      lines: this.engine.lines,
      level: this.level,
      durationSec: Math.round(this.elapsed * 10) / 10,
      endReason: this.engine.overReason || 'quit',
      averageRpm: Math.round(this.stats.rpmTimeSum / duration),
      shareAtTarget: Math.round((this.stats.secondsAtTarget / duration) * 100) / 100,
      targetRpm: this.targetRpm,
      rpmTrace: this.stats.rpmTrace,
      seed: this.seed,
      ...this.variant.summaryExtras(),
    };
  }
}
