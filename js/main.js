// 화면 흐름: 대기 → 누가 탈까요 → (레이스: 출발 그리드) → 카운트다운 → 게임 (↔ 일시정지) → (레이스: 최종 순위) → 결과 → 다시 하기 / 다음 사람
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { Controls } from './controls.js';
import { PedalInput } from './pedal/pedal-input.js';
import { VARIANTS, variantById } from './variants/index.js';
import {
  GRADE_BANDS, bandOf, gradeLabel, loadSettings, saveSettings, saveGame, updateGame, loadGames, clearGames,
  personalBest, classStandings, gamesCsv,
} from './storage.js';

const $ = (selector) => document.querySelector(selector);
const COUNTDOWN_SECONDS = 3;
const AUTO_PRESETS = [0, 0.7, 1, 1.3];

const App = {
  settings: loadSettings(),
  renderer: new Renderer($('#game')),
  controls: new Controls(),
  pedalInput: new PedalInput(),
  state: 'title',        // title | login | intro | countdown | playing | paused | finish | result | settings
  game: null,
  player: null,          // { grade, classNo, studentNo }
  draft: { grade: null, classNo: null, studentNo: null },
  countdown: 0,
  sceneTime: 0,          // intro / finish 장면이 시작된 뒤 초
  tapped: false,         // 화면을 눌렀는가 (장면 건너뛰기)
  idleSeconds: 0,
  pauseReason: '',
  lastRevolutions: 0,
  lastRecordId: null,
  lastTime: performance.now(),

  init() {
    this.bindTitle();
    this.bindLogin();
    this.bindPause();
    this.bindResult();
    this.bindSettings();
    this.bindSimulator();
    this.controls.onRawKey = (event) => this.onRawKey(event);
    $('#game').addEventListener('pointerdown', () => { this.tapped = true; });
    this.pedalInput.onStatus = (state, detail) => this.showPedalStatus(state, detail);
    if (!this.pedalInput.supported) {
      $('#btn-pedal').disabled = true;
      this.showPedalStatus('idle', '이 브라우저는 블루투스 페달을 쓸 수 없어요 (Chrome 필요)');
    } else {
      this.pedalInput.tryReconnect();
    }
    window.App = this; // 콘솔 디버그용
    this.show('title');
    requestAnimationFrame((time) => this.frame(time));
  },

  // ---------- 화면 전환 ----------
  show(state) {
    this.state = state;
    const screens = { title: '#screen-title', login: '#screen-login', paused: '#screen-pause', result: '#screen-result', settings: '#screen-settings' };
    for (const [name, selector] of Object.entries(screens)) $(selector).classList.toggle('hidden', name !== state);
    if (state === 'title') $('#title-variant').textContent = variantById(this.settings.variantId).title;
    $('#simulator').classList.toggle('hidden', !this.settings.showSimulator);
  },

  bindTitle() {
    $('#btn-start').onclick = () => this.openLogin();
    $('#btn-pedal').onclick = () => this.pedalInput.toggleConnection();
    $('#btn-settings').onclick = () => this.openSettings();
  },

  showPedalStatus(state, detail) {
    const label = $('#pedal-status');
    label.dataset.state = state;
    label.textContent = state === 'idle' && !detail ? '키보드로 입력 중' : detail;
    $('#btn-pedal').textContent = this.pedalInput.link.wantLink ? '연결 해제' : '페달 연결';
  },

  // ---------- 누가 탈까요 ----------
  bindLogin() {
    const gradeRow = $('#grade-buttons');
    for (let grade = 1; grade <= 9; grade++) {
      const button = document.createElement('button');
      button.textContent = gradeLabel(grade);
      button.dataset.value = grade;
      button.onclick = () => this.pick('grade', grade);
      gradeRow.append(button);
    }
    const classRow = $('#class-buttons');
    for (let classNo = 1; classNo <= 12; classNo++) {
      const button = document.createElement('button');
      button.textContent = `${classNo}반`;
      button.dataset.value = classNo;
      button.onclick = () => this.pick('classNo', classNo);
      classRow.append(button);
    }
    const numberGrid = $('#number-buttons');
    for (let studentNo = 1; studentNo <= 40; studentNo++) {
      const button = document.createElement('button');
      button.textContent = studentNo;
      button.dataset.value = studentNo;
      button.onclick = () => this.pick('studentNo', studentNo);
      numberGrid.append(button);
    }
    $('#btn-login-back').onclick = () => this.show('title');
    $('#btn-login-go').onclick = () => this.confirmLogin();
  },

  openLogin() {
    this.draft = { grade: null, classNo: null, studentNo: null };
    this.renderLogin();
    this.show('login');
  },

  pick(field, value) {
    this.draft[field] = value;
    this.renderLogin();
  },

  renderLogin() {
    const rows = { grade: '#grade-buttons', classNo: '#class-buttons', studentNo: '#number-buttons' };
    for (const [field, selector] of Object.entries(rows)) {
      document.querySelectorAll(`${selector} button`).forEach((button) =>
        button.classList.toggle('selected', Number(button.dataset.value) === this.draft[field]));
    }
    const { grade, classNo, studentNo } = this.draft;
    const complete = grade && classNo && studentNo;
    $('#btn-login-go').disabled = !complete;
    $('#login-summary').textContent = complete ? `${gradeLabel(grade)} ${classNo}반 ${studentNo}번` : '학년, 반, 번호를 골라 주세요';
  },

  confirmLogin() {
    const { grade, classNo, studentNo } = this.draft;
    if (!(grade && classNo && studentNo)) return;
    this.player = { grade, classNo, studentNo };
    this.startCountdown();
  },

  // ---------- 게임 ----------
  gameSettings() {
    const band = this.settings.bands[bandOf(this.player.grade).id];
    return {
      targetRpm: band.targetRpm,
      startLevel: band.startLevel,
      levelSeconds: this.settings.levelSeconds,
      maxSeconds: this.settings.maxSeconds,
      revolutionsPerPiece: this.settings.revolutionsPerPiece,
      revolutionsPerRidePiece: this.settings.revolutionsPerRidePiece,
    };
  },

  startCountdown() {
    const VariantClass = variantById(this.settings.variantId);
    this.game = new Game(VariantClass, this.gameSettings(), VariantClass.courseSeed ? VariantClass.courseSeed() : Date.now());
    if (this.game.variant.loadField) this.game.variant.loadField(this.player, loadGames());
    this.renderer.playerLabel = `${gradeLabel(this.player.grade)} ${this.player.classNo}반 ${this.player.studentNo}번`;
    this.renderer.resetRound();
    this.renderer.personalBest = personalBest(VariantClass.id, this.player);
    this.countdown = COUNTDOWN_SECONDS;
    this.idleSeconds = 0;
    this.lastRevolutions = this.pedalInput.pedal.revolutions;
    this.sceneTime = 0;
    this.show(this.game.variant.drawIntro ? 'intro' : 'countdown');
  },

  setPaused(paused, reason = 'manual') {
    if (paused && this.state === 'playing') {
      this.pauseReason = reason;
      $('#pause-title').textContent = reason === 'idle' ? '페달이 멈췄어요' : reason === 'link' ? '페달 연결이 끊겼어요' : '잠깐 멈춤';
      $('#pause-message').textContent = reason === 'idle' ? '페달을 밟으면 다시 시작해요.' : reason === 'link' ? '다시 연결되면 이어서 할 수 있어요.' : '';
      this.show('paused');
    } else if (!paused && this.state === 'paused') {
      this.idleSeconds = 0;
      this.show('playing');
    }
  },

  bindPause() {
    $('#btn-resume').onclick = () => this.setPaused(false);
    $('#btn-quit').onclick = () => {
      this.game.engine.end('quit');
      this.finishGame();
    };
  },

  finishGame() {
    const summary = this.game.summary();
    const variantId = this.settings.variantId;
    const previousBest = personalBest(variantId, this.player);
    const record = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      startedAt: Date.now() - Math.round(summary.durationSec * 1000),
      variantId,
      ...this.player,
      ...summary,
      pedalSource: this.pedalInput.pedal.source,
      rating: null,
    };
    saveGame(record);
    this.lastRecordId = record.id;
    this.renderResult(record, previousBest);
    // 레이스를 끝까지 달렸으면 결과 화면 전에 최종 순위 장면
    this.sceneTime = 0;
    this.show(this.game.variant.drawFinish && record.endReason !== 'quit' ? 'finish' : 'result');
  },

  // ---------- 결과 ----------
  bindResult() {
    document.querySelectorAll('.rating .face').forEach((button) => {
      button.onclick = () => {
        document.querySelectorAll('.rating .face').forEach((face) => face.classList.toggle('selected', face === button));
        if (this.lastRecordId) updateGame(this.lastRecordId, { rating: Number(button.dataset.rating) });
      };
    });
    $('#btn-again').onclick = () => this.startCountdown();
    $('#btn-next').onclick = () => this.openLogin();
  },

  renderResult(record, previousBest) {
    const reasons = { time: '시간이 다 됐어요!', quit: '그만했어요', blocked: '블록이 꼭대기까지 쌓였어요', lockout: '블록이 꼭대기까지 쌓였어요', garbage: '방해 줄에 밀려났어요' };
    $('#result-player').textContent = `${gradeLabel(record.grade)} ${record.classNo}반 ${record.studentNo}번 · ${variantById(record.variantId).title}`;
    $('#result-reason').textContent = reasons[record.endReason] || '';
    const isRace = Array.isArray(record.distanceTrace);
    $('#result-score').textContent = record.score.toLocaleString('ko-KR') + (isRace ? ' m' : '');
    if (isRace) $('#result-reason').textContent = `${record.place}위 / ${record.fieldSize}명 · 크래시 ${record.crashes}번 · 블록 점수 ${record.puzzleScore.toLocaleString('ko-KR')}`;
    $('#result-best').classList.toggle('new-best', record.score > previousBest);
    $('#result-best').textContent = record.score > previousBest && previousBest > 0 ? '새 최고 기록!'
      : previousBest > 0 ? `내 최고 기록 ${previousBest.toLocaleString('ko-KR')}` : '첫 기록!';
    const minutes = Math.floor(record.durationSec / 60);
    const seconds = Math.round(record.durationSec % 60);
    $('#result-detail').innerHTML = [
      ['줄', record.lines], ['시간', `${minutes}:${String(seconds).padStart(2, '0')}`],
      ['평균 페달 속도', record.averageRpm], ['목표 속도 유지', `${Math.round(record.shareAtTarget * 100)}%`],
    ].map(([label, value]) => `<div>${label}<b>${value}</b></div>`).join('');
    const standings = classStandings(record.variantId, record.grade);
    $('#standings-title').textContent = `이번 주 ${gradeLabel(record.grade)} 반 순위`;
    const rows = standings.slice(0, 6);
    const myIndex = standings.findIndex((entry) => entry.classNo === record.classNo);
    if (myIndex >= 6) rows.push(standings[myIndex]);
    $('#result-standings').innerHTML = '<tr><th>순위</th><th>반</th><th>반 점수</th><th>참여</th></tr>' + rows.map((entry) => {
      const rank = standings.indexOf(entry) + 1;
      return `<tr class="${entry.classNo === record.classNo ? 'mine' : ''}"><td><span class="rank rank-${rank}">${rank}</span></td><td>${entry.classNo}반</td>`
        + `<td>${entry.average.toLocaleString('ko-KR')}</td><td>${entry.students}명</td></tr>`;
    }).join('');
    document.querySelectorAll('.rating .face').forEach((face) => face.classList.remove('selected'));
  },

  // ---------- 설정 ----------
  bindSettings() {
    const options = $('#variant-options');
    for (const VariantClass of VARIANTS) {
      const button = document.createElement('button');
      button.className = 'variant-option';
      button.dataset.id = VariantClass.id;
      button.innerHTML = `${VariantClass.title}<span>${VariantClass.howTo.join(' ')}</span>`;
      button.onclick = () => {
        this.settings.variantId = VariantClass.id;
        this.saveAndRenderSettings();
      };
      options.append(button);
    }
    const bandRows = $('#band-rows');
    for (const band of GRADE_BANDS) {
      const row = document.createElement('tr');
      row.innerHTML = `<td>${band.label}</td>`
        + `<td><input type="number" min="20" max="120" step="1" data-band="${band.id}" data-field="targetRpm"></td>`
        + `<td><input type="number" min="1" max="10" step="1" data-band="${band.id}" data-field="startLevel"></td>`;
      bandRows.append(row);
    }
    bandRows.addEventListener('change', (event) => {
      const input = event.target;
      const value = Number(input.value);
      if (!Number.isFinite(value)) return;
      this.settings.bands[input.dataset.band][input.dataset.field] = value;
      this.saveAndRenderSettings();
    });
    for (const field of ['levelSeconds', 'maxSeconds', 'revolutionsPerPiece', 'revolutionsPerRidePiece', 'autoPauseSeconds']) {
      $(`#set-${field}`).onchange = (event) => {
        const value = Number(event.target.value);
        if (Number.isFinite(value) && value >= 0) this.settings[field] = value;
        this.saveAndRenderSettings();
      };
    }
    $('#set-showSimulator').onchange = (event) => {
      this.settings.showSimulator = event.target.checked;
      this.saveAndRenderSettings();
    };
    $('#btn-export').onclick = () => {
      const blob = new Blob(['﻿' + gamesCsv()], { type: 'text/csv' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `pedal-blocks-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
    };
    $('#btn-clear').onclick = () => {
      if (!confirm('이 태블릿의 판 기록을 모두 지울까요? 되돌릴 수 없어요.')) return;
      clearGames();
      this.renderSettings();
    };
    $('#btn-settings-close').onclick = () => this.show('title');
  },

  openSettings() {
    this.renderSettings();
    this.show('settings');
  },

  saveAndRenderSettings() {
    saveSettings(this.settings);
    this.renderSettings();
    $('#simulator').classList.toggle('hidden', !this.settings.showSimulator);
  },

  renderSettings() {
    document.querySelectorAll('.variant-option').forEach((button) =>
      button.classList.toggle('selected', button.dataset.id === this.settings.variantId));
    document.querySelectorAll('#band-rows input').forEach((input) => (input.value = this.settings.bands[input.dataset.band][input.dataset.field]));
    for (const field of ['levelSeconds', 'maxSeconds', 'revolutionsPerPiece', 'revolutionsPerRidePiece', 'autoPauseSeconds']) {
      $(`#set-${field}`).value = this.settings[field];
    }
    $('#set-showSimulator').checked = this.settings.showSimulator;
    $('#record-count').textContent = `저장된 판 ${loadGames().length}개`;
  },

  // ---------- 페달 시뮬레이터 ----------
  bindSimulator() {
    document.querySelectorAll('[data-auto]').forEach((button) => {
      button.onclick = () => this.setAutoRatio(Number(button.dataset.auto));
    });
    $('#sim-slider').oninput = (event) => this.setAutoRpm(Number(event.target.value));
  },

  simulatorTarget() {
    return this.game ? this.game.targetRpm : this.settings.bands.g56.targetRpm;
  },

  setAutoRatio(ratio) {
    this.setAutoRpm(Math.round(ratio * this.simulatorTarget()));
  },

  setAutoRpm(rpm) {
    this.pedalInput.pedal.autoRpm = Math.max(0, Math.min(120, rpm));
    $('#sim-slider').value = this.pedalInput.pedal.autoRpm;
  },

  onRawKey(event) {
    if (event.target instanceof HTMLInputElement) return;
    const pedal = this.pedalInput.pedal;
    if (event.code === 'KeyA' || event.code === 'KeyD') {
      if (pedal.autoRpm > 0) this.setAutoRpm(0); // 손으로 밟기 시작하면 자동 페달은 끈다
      pedal.press(event.code);
    } else if (event.code === 'KeyP') {
      const target = this.simulatorTarget();
      const current = AUTO_PRESETS.findIndex((ratio) => Math.round(ratio * target) === pedal.autoRpm);
      this.setAutoRatio(AUTO_PRESETS[(current + 1) % AUTO_PRESETS.length]);
    } else if (event.code === 'BracketLeft') {
      this.setAutoRpm(pedal.autoRpm - 5);
    } else if (event.code === 'BracketRight') {
      this.setAutoRpm(pedal.autoRpm + 5);
    }
  },

  updateSimulatorPanel(rpm) {
    if (!this.settings.showSimulator) return;
    const sourceNames = { 'sensor-wave': '센서 (파형)', sensor: '센서', auto: '자동', keyboard: 'A/D 키' };
    $('#sim-source').textContent = sourceNames[this.pedalInput.pedal.source];
    $('#sim-rpm').textContent = Math.round(rpm);
    const target = this.simulatorTarget();
    document.querySelectorAll('[data-auto]').forEach((button) =>
      button.classList.toggle('selected', Math.round(Number(button.dataset.auto) * target) === this.pedalInput.pedal.autoRpm));
  },

  // ---------- 매 프레임 ----------
  frame(time) {
    const deltaSeconds = Math.min(0.05, (time - this.lastTime) / 1000);
    this.lastTime = time;
    const rpm = this.pedalInput.update(deltaSeconds);
    const revolutions = this.pedalInput.pedal.revolutions;
    const revolutionsDelta = revolutions - this.lastRevolutions;
    this.lastRevolutions = revolutions;
    const actions = this.controls.poll(deltaSeconds);
    const skip = actions.confirm || this.tapped;
    this.tapped = false;
    this.updateSimulatorPanel(rpm);

    if (this.state === 'intro') {
      this.sceneTime += deltaSeconds;
      if (this.sceneTime >= this.game.variant.introSeconds() || (skip && this.sceneTime > 0.3)) this.show('countdown');
    } else if (this.state === 'finish') {
      this.sceneTime += deltaSeconds;
      if (this.sceneTime >= this.game.variant.finishSeconds() || (skip && this.sceneTime > 1)) this.show('result');
    } else if (this.state === 'countdown') {
      this.countdown -= deltaSeconds;
      if (this.countdown <= 0) this.show('playing');
    } else if (this.state === 'playing') {
      if (actions.pause) {
        this.setPaused(true);
      } else {
        this.game.update(deltaSeconds, actions, rpm, revolutionsDelta);
        this.renderer.addEvents(this.game.frameEvents, this.game);
        this.checkAutoPause(deltaSeconds, rpm);
        if (this.game.over) this.finishGame();
      }
    } else if (this.state === 'paused') {
      if (actions.pause && this.pauseReason === 'manual') this.setPaused(false);
      // 페달이 멈춰서 쉰 경우: 다시 밟으면 이어서
      if (this.pauseReason === 'idle' && rpm > this.game.targetRpm * 0.4) this.setPaused(false);
      if (this.pauseReason === 'link' && this.pedalInput.connected) this.setPaused(false);
    } else if (this.state === 'title' && actions.confirm) {
      this.openLogin();
    } else if (this.state === 'result' && actions.confirm) {
      this.startCountdown();
    }

    this.renderer.advance(deltaSeconds, rpm);
    const inGame = ['intro', 'countdown', 'playing', 'paused', 'finish'].includes(this.state);
    let overlay = null;
    if (this.state === 'intro') {
      overlay = { scene: (painter, screen) => this.game.variant.drawIntro(painter, screen, this.sceneTime) };
    } else if (this.state === 'finish') {
      overlay = { scene: (painter, screen) => this.game.variant.drawFinish(painter, screen, this.sceneTime) };
    } else if (this.state === 'countdown') {
      overlay = { big: String(Math.ceil(this.countdown)), title: this.game.variant.constructor.title,
        lines: [...this.game.variant.constructor.howTo, '페달을 밟으며 준비하세요!'] };
    }
    this.renderer.draw(inGame ? this.game : null, overlay, deltaSeconds);
    requestAnimationFrame((nextTime) => this.frame(nextTime));
  },

  // 센서로 하는 중에만: 오래 안 밟으면 멈춘다. 연결이 끊기면 바로 멈춘다
  checkAutoPause(deltaSeconds, rpm) {
    if (!this.pedalInput.pedal.sensorOn) {
      if (this.pedalInput.link.wantLink && this.pedalInput.link.state !== 'ready') this.setPaused(true, 'link');
      return;
    }
    this.idleSeconds = rpm < 3 ? this.idleSeconds + deltaSeconds : 0;
    if (this.settings.autoPauseSeconds > 0 && this.idleSeconds >= this.settings.autoPauseSeconds) this.setPaused(true, 'idle');
  },
};

App.init();
