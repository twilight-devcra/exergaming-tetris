// 레이드 (협동, 우주): 여러 명이 각자 자전거로 V3c 블록 공급 규칙을 하면서 한 모선을 같이 쓰러뜨린다.
// 보스 판정은 방장 태블릿이 한다 (js/raid/boss.js). 이 태블릿은 자기 판을 하면서
// - 페달과 줄 지우기를 피해로 보내고 (내 화면에는 바로 보인다),
// - 보스 소식을 받아 방해 줄(공격), 도움(방해 줄 치우기), 단계, 충전 공격, 보호막, 끝을 그림으로 보여 준다.
// 꼭대기까지 쌓으면 끝나지 않고 쓰러짐: 아래 줄을 덜어내고 잠깐 쉰다. 팀이 페달을 밟을수록 빨리 일어난다.
// 화면: 설명 글·알림 피드 없이 그림과 짧은 외침만 (js/raid/hud/space.js). 날아가는 것들은 js/raid/raid-scene.js.
// 연결: main 이 settings.raid 에 RaidSession(js/raid/session.js)을 넣어 준다.
import { encodeBoard } from '../raid/bot-player.js';
import { clamp } from './base.js';
import { ConveyorSupply } from './v3c-conveyor.js';
import { BOARD_WIDTH, BOARD_HEIGHT } from '../engine.js';
import { RAID, ROW_ATTACKS, clearDamage } from '../raid/boss.js';
import { Hazards, HAZARD_COLORS } from '../raid/hazards.js';
import { RaidScene } from '../raid/raid-scene.js';
import { SpaceHud } from '../raid/hud/space.js';

export class RaidVariant extends ConveyorSupply {
  constructor(game) {
    super(game);
    this.session = game.settings.raid;
    // 끝은 보스가 정한다. 소식이 끝내 안 오면(연결 끊김) 레이드 시각이 끝을 한참 지났을 때 이 태블릿이 끝낸다 (checkEnded)
    game.settings.maxSeconds = Infinity;
    this.junkTimer = Infinity;  // 방해 줄은 보스 공격으로만 온다
    this.damage = 0;            // 내가 넣은 피해 (내 화면용 추정. 기록은 보스 쪽 값을 쓴다)
    this.down = 0;              // 쓰러져 쉬는 남은 시간
    this.downs = 0;
    this.heals = 0;             // 내가 치워 준 방해 줄
    this.helped = 0;            // 팀원이 치워 준 내 방해 줄
    this.result = null;         // 'won' | 'lost'
    this.endInfo = null;
    this.round = this.view?.round;
    this.hazards = new Hazards();     // 고장·폭탄 칸·운석 (js/raid/hazards.js)
    this.defused = 0;
    this.scene = new RaidScene(this); // 날아가는 것들 (js/raid/raid-scene.js)
    this.hud = new SpaceHud(this);     // 화면 (js/raid/hud/space.js)
  }

  // 끝 소식을 놓쳤어도 (연결이 끊겼다 돌아옴) 보스 상태가 끝났으면 끝낸다
  checkEnded() {
    const view = this.view;
    if (!this.result && view && this.raidTime > RAID.SECONDS + RaidVariant.END_GRACE_SECONDS) {
      this.result = 'unknown';
      this.game.engine.end('time');
      return;
    }
    if (this.result || !view || view.round !== this.round || !['won', 'lost'].includes(view.status)) return;
    this.onRaid({ type: 'end', result: view.status, seconds: Math.round(view.t), hpLeft: view.hpLeft });
  }

  get view() { return this.session.view; }
  get me() { return this.session.me; }
  get raidTime() { return this.session.raidTime(); }
  level() { return 1; }
  usesLevel() { return false; }

  multiplier() {
    const view = this.view;
    if (!view) return 1;
    if (this.raidTime < view.stunUntil) return RAID.STUN_MULTIPLIER;
    if (view.shield) return RAID.SHIELD_LEAK;
    return 1;
  }

  stackHeight() {
    const top = this.game.engine.grid.findIndex((row) => row.some(Boolean));
    return top < 0 ? 0 : BOARD_HEIGHT - top;
  }

  junkRows() { return this.game.engine.grid.filter((row) => row.includes('G')).length; }

  teammates() { return this.session.memberList().filter((member) => member.id !== this.me); }

  update(deltaSeconds) {
    // 고장: 밟은 바퀴는 먼저 고치는 데 쓴다 (그동안 블록이 안 만들어지고 컨베이어도 선다)
    const game = this.game;
    const revolutions = game.revolutionsDelta;
    game.revolutionsDelta = this.hazards.pedal(revolutions);
    super.update(deltaSeconds);
    game.revolutionsDelta = revolutions;
    if (!game.engine.over && this.down <= 0 && this.view?.status === 'running') this.hazards.tick(game.engine, deltaSeconds, RAID.BOMB_ROWS);
    this.takeHazardEvents();
    if (game.engine.over) return;
    // 쓰러짐: 팀원이 페달을 밟을수록 빨리 일어난다
    if (this.down > 0) {
      const assist = this.teammates().length ? RaidVariant.REVIVE_ASSIST * Math.min(1, this.view?.teamRatio || 0) : 0;
      this.down -= deltaSeconds * (1 + assist);
    }
    for (const entry of this.session.takeLog()) this.onRaid(entry);
    this.checkEnded();
    this.session.report({ ratio: game.rpm / game.targetRpm, stack: this.stackHeight(), junk: this.junkRows(), downed: this.down > 0, board: encodeBoard(game.engine.grid) });
    this.scene.update(deltaSeconds);
  }

  takeHazardEvents() {
    for (const event of this.hazards.events) {
      this.scene.hazardEvent(event);
      this.hud.reactHazard(event);
    }
    this.hazards.events = [];
  }

  // 고장이면 블록이 들어오지 않는다
  takePiece() { return this.hazards.jammed ? false : super.takePiece(); }

  // 일시정지 중 (main 이 부른다): 보스 소식만 받는다. 공격은 맞지 않고, 레이드가 끝났으면 판을 끝낸다
  idle() {
    for (const entry of this.session.takeLog()) if (entry.type === 'end') this.onRaid(entry);
    this.checkEnded();
    this.session.report({ ratio: 0, stack: this.stackHeight(), junk: this.junkRows(), downed: this.down > 0, board: encodeBoard(this.game.engine.grid) });
  }

  // 보스 소식: 규칙에 닿는 것(공격, 도움, 끝)을 처리하고, 화면은 외침(hud.react)으로
  onRaid(entry) {
    const engine = this.game.engine;
    const mine = entry.target === this.me;
    switch (entry.type) {
      case 'attack':
        // 일시정지했다 돌아온 경우처럼 오래된 공격은 맞지 않는다
        if (this.raidTime - entry.t > RaidVariant.STALE_ATTACK_SECONDS) break;
        // 주포가 쏘면 방해 블록이 날아오고, 내 보드에 닿을 때 방해 줄이 생긴다
        this.scene.throwFist();
        if (!ROW_ATTACKS.includes(entry.kind)) {
          // 고장·폭탄·운석: 모두에게 (쓰러져 있으면 맞지 않는다)
          if (this.down <= 0) this.hitHazard(entry);
          for (const member of this.teammates()) this.scene.launch({ kind: 'spark', from: 'fist', to: `member:${member.id}`, duration: RaidVariant.JUNK_FLIGHT_SECONDS, arc: 0.2, color: HAZARD_COLORS[entry.kind] });
          break;
        }
        if ((entry.kind === 'all' || mine) && this.down <= 0) {
          this.scene.launch({ kind: 'junk', from: 'fist', to: 'board-bottom', count: entry.rows * 3, duration: RaidVariant.JUNK_FLIGHT_SECONDS, arc: 0.35,
            onArrive: () => { if (!engine.over && this.down <= 0) engine.addGarbage(entry.rows); } });
        }
        for (const member of this.teammates()) {
          if (entry.kind === 'all' || entry.target === member.id) {
            this.scene.launch({ kind: 'junk', from: 'fist', to: `member:${member.id}`, count: entry.rows, size: 0.6, duration: RaidVariant.JUNK_FLIGHT_SECONDS, arc: 0.2 });
          }
        }
        break;
      case 'cleanse':
        // 초록 + 가 돕는 사람에게서 도움 받는 사람에게 날아간다
        if (entry.to === this.me) {
          this.scene.launch({ kind: 'heal', from: `member:${entry.from}`, to: 'board-bottom', duration: 0.6, arc: 0.3, onArrive: () => {
            if (!engine.grid[BOARD_HEIGHT - 1].includes('G')) return;
            engine.removeBottomRow();
            this.helped++;
            this.scene.helpFlash = 1;
          } });
        } else if (entry.from === this.me) {
          this.heals++;
          this.scene.launch({ kind: 'heal', from: 'board-top', to: `member:${entry.to}`, duration: 0.6, arc: 0.3 });
        } else {
          this.scene.launch({ kind: 'heal', from: `member:${entry.from}`, to: `member:${entry.to}`, duration: 0.6, arc: 0.6 });
        }
        break;
      case 'charge-result':
        this.scene.orbResult(entry.ok);
        break;
      case 'end':
        if (this.result) break;
        this.result = entry.result;
        this.endInfo = entry;
        engine.end(entry.result === 'won' ? 'raid-won' : 'raid-lost');
        break;
      default:
        break;
    }
    this.hud.react(entry);
  }

  // 고장·폭탄·운석 공격을 맞는다: 주포에서 날아와 닿을 때
  hitHazard(entry) {
    const engine = this.game.engine;
    if (entry.kind === 'meteor') {
      this.hazards.addMeteors(engine, RAID.METEOR_COUNT, RAID.METEOR_FALL_SECONDS); // 운석은 하늘에서 바로 떨어지기 시작한다
      return;
    }
    const to = entry.kind === 'jam' ? 'portal' : 'board-top';
    this.scene.launch({ kind: 'spark', from: 'fist', to, duration: RaidVariant.JUNK_FLIGHT_SECONDS, arc: 0.3, size: 1.6, color: HAZARD_COLORS[entry.kind],
      onArrive: () => {
        if (engine.over || this.down > 0) return;
        if (entry.kind === 'jam') this.hazards.jamFor(RAID.JAM_REVOLUTIONS, RAID.JAM_MAX_SECONDS);
        else if (entry.kind === 'bomb') this.hazards.addBombs(engine, RAID.BOMB_COUNT, RAID.BOMB_SECONDS);
        this.takeHazardEvents();
      } });
  }

  onEvent(event) {
    super.onEvent(event);
    const engine = this.game.engine;
    if (event.type === 'clear' || event.type === 'tspin') {
      const lines = event.type === 'clear' ? event.count : 0;
      const t = Math.round(this.raidTime * 100) / 100;
      this.session.push({ type: 'clear', lines, points: event.points, t });
      // 줄을 지우면 떨어지는 운석을 쏘고, 폭탄 줄이면 해체 (보너스 피해)
      const defused = lines ? this.hazards.afterClear(engine, lines) : 0;
      if (defused) {
        this.session.push({ type: 'defuse', count: defused, t });
        this.defused += defused;
      }
      this.takeHazardEvents();
      const amount = (clearDamage(event.points) + RAID.BOMB_BONUS * defused) * this.multiplier();
      const running = this.view?.status === 'running' && this.raidTime >= 0;
      if (running) this.damage += amount; // 방장도 레이드 중에만 센다
      // 지운 줄이 모선을 때리는 공격이 된다 (모이기 → 발사 → 착탄, js/raid/raid-scene.js)
      if (running) this.scene.fireClear(defused ? { ...event, bombs: defused } : event, amount);
      if (event.type === 'clear') this.hud.reactClear(event);
    } else if (event.type === 'over' && ['blocked', 'lockout', 'garbage'].includes(event.reason)) {
      // 쓰러짐: 끝내지 않고 아래 줄을 덜어낸 뒤 잠깐 쉰다
      engine.over = false;
      engine.overReason = null;
      engine.piece = null;
      engine.holdUsed = false;
      const empty = () => Array.from({ length: BOARD_WIDTH }, () => null);
      engine.grid = [...Array.from({ length: RAID.DOWN_ROWS }, empty), ...engine.grid.slice(0, BOARD_HEIGHT - RAID.DOWN_ROWS)];
      engine.combo = -1;
      engine.backToBack = false;
      this.hazards.reset(engine);
      this.down = RAID.DOWN_SECONDS;
      this.downs++;
    }
  }

  boardFrozen() { return this.down > 0; }

  // 나에게 오는 공격까지 남은 시간 (없으면 null)
  incomingIn() {
    const attack = this.view?.attack;
    if (!attack || (attack.kind === 'target' && attack.target !== this.me)) return null;
    if (!ROW_ATTACKS.includes(attack.kind) && this.down > 0) return null;
    return Math.max(0, attack.at - this.raidTime);
  }

  frameWarmth() {
    if (this.down > 0) return 1;
    const incoming = this.incomingIn();
    return incoming === null ? 0 : clamp(1 - incoming / RAID.WARN_SECONDS, 0, 1) * 0.8;
  }

  statusText() { return ''; } // 글 안내는 없다
  rankValue() { return Math.floor(this.damage); }

  summaryExtras() {
    const view = this.view;
    const me = view?.members?.[this.me];
    return {
      score: Math.floor(me && !this.session.offline ? me.damage : this.damage),
      puzzleScore: this.game.engine.score,
      raidResult: this.result || 'quit',
      teamSize: view ? view.order.length : 1,
      bossHpLeft: view ? Math.round((Math.max(0, view.hp) / view.maxHp) * 100) : null,
      heals: this.heals,
      helped: this.helped,
      pips: me?.pips ?? 0,
      downs: this.downs,
      defused: this.defused,
      difficulty: view?.difficulty ?? null,
      raidRoom: this.session.room || 'offline',
    };
  }

  // ---------- 화면 (js/raid/hud/space.js) ----------
  get quietCountdown() { return true; } // 카운트다운은 숫자만
  topStripCells() { return this.hud.topStripCells(); }
  drawTopStrip(painter, strip, board) { this.hud.drawTopStrip(painter, strip, board); }
  drawBoardOverlay(painter, board) { this.scene.drawBoard(painter, board); }
  drawHud(painter, layout) {
    if (this.view) this.hud.drawHud(painter, layout);
    return true; // 양옆 패널과 알림 피드는 그리지 않는다
  }
  drawBackdrop(painter, scene) { return this.hud.drawBackdrop(painter, scene); }
  drawBoardFrame(painter, board, frame) { return this.view ? this.hud.drawBoardFrame(painter, board, frame) : false; }

  // 끝 장면 (main 이 결과 화면 전에 보여 준다)
  finishSeconds() { return RaidVariant.FINISH_SECONDS; }
  drawFinish(painter, screen, t) { this.hud.drawFinish(painter, screen, t); }
}

RaidVariant.id = 'v6e';                   // 예전 기록과 맞추려고 V6e 번호를 그대로 쓴다
RaidVariant.raid = true;                  // 레이드 대기실을 거친다 (main)
RaidVariant.darkScene = true;             // 우주 장면이 어두워서 화면 테마의 어두운 바탕을 쓴다 (js/draw.js setCanvasTheme)
RaidVariant.title = '레이드 (협동)';
RaidVariant.howTo = ['여럿이 함께 모선을 쓰러뜨려요. 페달로 블록을 만들고, 줄을 지워 모선을 쏴요.', '모선은 방해 줄로 공격해요. 두 줄 이상 지우면 팀원의 방해 줄을 치워 줘요.'];
RaidVariant.JUNK_FLIGHT_SECONDS = 0.45;   // 방해 블록이 주포에서 보드까지 날아가는 시간
RaidVariant.REVIVE_ASSIST = 0.6;          // 팀 평균 페달이 목표면 이만큼 빨리 일어난다
RaidVariant.STALE_ATTACK_SECONDS = 3;     // 이보다 오래된 공격 소식은 무시
RaidVariant.END_GRACE_SECONDS = 15;
RaidVariant.FINISH_SECONDS = 5;
