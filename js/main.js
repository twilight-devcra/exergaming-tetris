// 화면 흐름: 대기 → 누가 탈까요 → (레이드: 대기실) → (레이스: 출발 그리드) → 카운트다운 → 게임 (↔ 일시정지) → (레이스: 최종 순위) → 결과 → 다시 하기 / 다음 사람
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { Controls } from './controls.js';
import { PedalInput } from './pedal/pedal-input.js';
import { PhonePedalHost, PHONE_PROTOCOL } from './pedal/phone-link.js';
import { qrSvg } from './qr.js';
import { VARIANTS, variantById } from './variants/index.js';
import { LEVELS, levelById } from './bridge/levels.js';
import { TOWER_TUNING, BRIDGE_DEFAULTS, cleanTowerTuning } from './bridge/rules.js';
import {
  BALANCE_MIN_SECONDS, SKILL_STOPS, SKILL_DEFAULT, TIGHT_STOPS, TIGHT_DEFAULT, HAZARD_NAMES, HAZARD_TEST,
  balanceSettings, measureBalance, recommendTower, hazardSummary, hazardSignature,
} from './bridge/balance.js';
import { serverTuning, fieldDefault } from './tuning.js'; // tuningId 는 위 boss.js 의 것 (같은 함수)
import { THEMES, applyTheme } from './theme.js';
import { RaidSession, relayUrlFor } from './raid/session.js';
import { TowerSession } from './bridge/net.js';
import { RoomList } from './room-list.js';
import { queueGame, queueRating, queueBalance, flushSessions } from './session-log.js';
import { RAID, RAID_TUNING, cleanManual, levelValue, tuningId, difficultyName, DIFFICULTY_MIN, DIFFICULTY_MAX } from './raid/boss.js';
import {
  GRADE_BANDS, bandOf, gradeLabel, loadSettings, saveSettings, saveGame, updateGame, loadGames, clearGames,
  personalBest, classStandings, gamesCsv,
} from './storage.js';

const $ = (selector) => document.querySelector(selector);
const COUNTDOWN_SECONDS = 3;
// 학년·반·번호 고르기 화면을 건너뛴다 (지금은 시험용). 다시 쓰려면 false.
// 건너뛰면 모두 아래 학생으로 기록되고 (목표 RPM 은 이 학년 기준), 방 목록에는 이 기기의 이름(플레이어 NN)이 보인다
const SKIP_LOGIN = true;
const DEFAULT_PLAYER = { grade: 5, classNo: 1, studentNo: 1 };

// 이 창의 이름 (새로 고쳐도 그대로): 방에서 누가 누구인지 알아보게. 창마다 따로 (한 PC 의 여러 창으로 시험할 때도 다르게)
// 직접 바꾼 이름은 이 기기에도 남겨서 (localStorage) 다음에 새 창을 열어도 그 이름으로 시작한다
const NAME_KEY = 'pedal-block.deviceName';
const NAME_MAX = 12;
function deviceName() {
  let name = sessionStorage.getItem(NAME_KEY) || localStorage.getItem(NAME_KEY);
  if (!name) name = `플레이어 ${10 + Math.floor(Math.random() * 90)}`;
  sessionStorage.setItem(NAME_KEY, name);
  return name;
}
function saveDeviceName(name) {
  sessionStorage.setItem(NAME_KEY, name);
  localStorage.setItem(NAME_KEY, name);
}
// 이름은 다른 태블릿의 화면에도 HTML 로 들어간다
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const AUTO_PRESETS = [0, 0.7, 1, 1.3];
const BALANCE_KNOBS_KEY = 'pedalblocks.balanceKnobs';
const HAZARD_EVENTS_KEY = 'pedalblocks.hazardEvents'; // 위험 요소 측정의 위험 하나하나 (모든 판, 이 기기)
const HAZARD_EVENTS_MAX = 600;
// 방 모드 (중계의 kind) ↔ 게임 방식
const ROOM_MODES = { raid: { variant: 'v6e', name: '보스 레이드' }, tower: { variant: 'cb', name: '마법사의 탑' } };
const RAID_ERRORS = {
  'no-relay': '중계 서버 주소가 없어요. 설정에서 레이드 중계 주소를 넣거나, 혼자 연습을 해 보세요.',
  'no-room': '그런 방이 없어요. 방 번호를 확인해 주세요.',
  'room-full': '방이 가득 찼어요.',
  connect: '중계 서버에 연결하지 못했어요. 주소와 인터넷 연결을 확인해 주세요.',
};

// 숫자 칸 앞에 같은 범위의 슬라이더를 붙인다. 끄는 동안 숫자가 따라가고, 놓으면 숫자 칸의 change 로 저장된다
function attachSlider(input) {
  const range = document.createElement('input');
  range.type = 'range';
  for (const name of ['min', 'max', 'step']) range[name] = input[name];
  input.before(range);
  range.addEventListener('input', () => { input.value = range.value; });
  range.addEventListener('change', (event) => {
    event.stopPropagation(); // 묶음 리스너는 숫자 칸의 change 만 받는다
    input.value = range.value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  input.syncSlider = () => { range.value = input.value; };
  input.addEventListener('input', () => input.syncSlider());
}

const App = {
  settings: loadSettings(),
  renderer: new Renderer($('#game')),
  controls: new Controls(),
  pedalInput: new PedalInput(),
  state: 'title',        // title | login | lobby | intro | countdown | playing | paused | finish | result | settings | balance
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
  raid: null,            // 레이드 연결 (RaidSession)
  raidRound: null,       // 이 태블릿이 시작한 레이드 판 번호
  raidCode: '',          // 대기실에서 누르는 방 번호
  codeEntry: false,      // 방 번호 패드를 폈다 (아니면 열린 방 목록)
  raidTickAt: performance.now(),
  lobbyTimer: 0,
  balanceRun: false,     // 지금 판이 밸런스 측정이다 (관리 화면에서 ?balance 로 왔다)
  balanceKind: 'pace',   // 'pace' 기본 측정 | 'hazards' 위험 요소 측정
  balanceMeasure: null,  // 마지막 밸런스 측정 (js/bridge/balance.js measureBalance)

  init() {
    this.readInvite();
    this.settings.theme = applyTheme(this.settings.theme);
    this.bindTitle();
    this.bindLogin();
    this.bindLobby();
    this.bindLevels();
    this.bindPause();
    this.bindResult();
    this.bindSettings();
    this.bindSimulator();
    this.bindTouch();
    this.bindBalance();
    flushSessions(this.settings.raidRelay); // 지난번에 못 보낸 판 기록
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
    // 화면이 가려진 탭에서는 그림이 멈추므로, 레이드 연결(방장이면 보스)은 타이머로도 돌린다
    setInterval(() => {
      if (performance.now() - this.raidTickAt > 300) this.tickRaid();
    }, 250);
    this.show('title');
    if (new URLSearchParams(location.search).has('balance')) this.openBalance();
    requestAnimationFrame((time) => this.frame(time));
  },

  // ---------- 화면 전환 ----------
  show(state) {
    this.state = state;
    const screens = { title: '#screen-title', login: '#screen-login', lobby: '#screen-lobby', levels: '#screen-levels', paused: '#screen-pause', result: '#screen-result', settings: '#screen-settings', balance: '#screen-balance' };
    for (const [name, selector] of Object.entries(screens)) $(selector).classList.toggle('hidden', name !== state);
    if (state !== 'lobby') this.stopRoomList();
    this.updateTouch();
  },

  // ---------- 화면 터치 버튼 (휴대폰·태블릿) ----------
  touchWanted() {
    const mode = this.settings.touchControls || 'auto';
    if (mode !== 'auto') return mode === 'on';
    return matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch');
  },

  bindTouch() {
    for (const button of document.querySelectorAll('#touch-pad [data-act]')) {
      const action = button.dataset.act;
      const up = (event) => {
        if (!button.classList.contains('down')) return;
        button.classList.remove('down');
        this.controls.touchUp(action);
        event.preventDefault();
      };
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture?.(event.pointerId);
        button.classList.add('down');
        this.controls.touchDown(action);
      });
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(name, up);
    }
    // 밟기: 누를 때마다 반 바퀴 (A / D 를 번갈아 누른 것과 같다). 누르면 자동 페달은 끈다
    const pedalButton = $('#tp-pedal');
    let foot = 'KeyA';
    pedalButton.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      pedalButton.classList.add('down');
      if (this.pedalInput.pedal.autoRpm > 0) this.setAutoRpm(0);
      foot = foot === 'KeyA' ? 'KeyD' : 'KeyA';
      this.pedalInput.pedal.press(foot);
    });
    for (const name of ['pointerup', 'pointercancel', 'pointerleave']) pedalButton.addEventListener(name, () => pedalButton.classList.remove('down'));
    // 자동: 끔 → 목표의 70% → 100% → 130%
    $('#tp-auto').addEventListener('pointerdown', (event) => {
      event.preventDefault();
      const target = this.simulatorTarget();
      const current = AUTO_PRESETS.findIndex((ratio) => Math.round(ratio * target) === this.pedalInput.pedal.autoRpm);
      this.setAutoRatio(AUTO_PRESETS[(current + 1) % AUTO_PRESETS.length]);
    });
    for (const button of document.querySelectorAll('[data-touch]')) {
      button.onclick = () => {
        this.settings.touchControls = button.dataset.touch;
        this.saveAndRenderSettings();
        this.updateTouch();
      };
    }
    window.addEventListener('resize', () => this.updateTouch());
    // 휴대폰·태블릿: 누를 때마다 (전체 화면이 아니면) 전체 화면으로. 브라우저는 누른 순간에만 허락한다.
    // 빠져나가도 다음에 누르면 다시. 안드로이드는 가로로도 고정한다 (아이폰은 웹 페이지가 전체 화면을 못 쓴다: 홈 화면에 추가)
    document.addEventListener('pointerup', () => this.goFullscreen(), true);
  },

  goFullscreen() {
    if (!this.touchWanted() || document.fullscreenElement || document.webkitFullscreenElement) return;
    const root = document.documentElement;
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!request) return;
    try {
      const result = request.call(root, { navigationUI: 'hide' });
      Promise.resolve(result).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
    } catch {
      // 허락되지 않았다 (다음에 누를 때 다시)
    }
  },

  // 판 중(카운트다운, 하는 중)에만 게임 위에 겹쳐 보인다. 휴대폰을 세워 들면 가로로 돌려 달라고 한다
  updateTouch() {
    const touch = this.touchWanted();
    const inGame = ['intro', 'countdown', 'playing'].includes(this.state);
    const rotate = touch && inGame && this.needsLandscape();
    const show = touch && ['countdown', 'playing'].includes(this.state) && !rotate;
    const pad = $('#touch-pad');
    pad.classList.toggle('tower-pad', this.isTrainMode()); // 마법사의 탑에는 내리기가 없다 (페달로만 빨리)
    $('#rotate-hint').classList.toggle('hidden', !rotate);
    // PC 페달 시뮬레이터 창은 터치 버튼을 쓰는 기기에서는 감춘다 (자동 버튼이 대신한다)
    $('#simulator').classList.toggle('hidden', !this.settings.showSimulator || touch);
    if (pad.classList.contains('hidden') === !show) return;
    pad.classList.toggle('hidden', !show);
    if (!show) {
      for (const button of pad.querySelectorAll('.down')) button.classList.remove('down');
      this.controls.touchHeld.clear();
    }
  },

  // 휴대폰(짧은 쪽 600px 미만)을 세로로 들었다
  needsLandscape() {
    return window.innerHeight > window.innerWidth && Math.min(window.innerWidth, window.innerHeight) < 600;
  },

  updateTouchPanel() {
    if ($('#touch-pad').classList.contains('hidden')) return;
    const target = this.simulatorTarget();
    const auto = this.pedalInput.pedal.autoRpm;
    const preset = AUTO_PRESETS.find((ratio) => ratio > 0 && Math.round(ratio * target) === auto);
    const label = auto <= 0 ? '페달 자동 끔' : preset ? `페달 자동 ${Math.round(preset * 100)}%` : `페달 자동 ${auto}`;
    const button = $('#tp-auto');
    if (button.textContent !== label) button.textContent = label;
    button.classList.toggle('on', auto > 0);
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
    if (SKIP_LOGIN) {
      this.draft = { ...DEFAULT_PLAYER };
      this.confirmLogin();
      return;
    }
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
    this.player = { grade, classNo, studentNo, name: SKIP_LOGIN ? deviceName() : null };
    // 늘 대기실로: 방을 만들 때 모드를 고르고, 들어가면 그 방의 모드, 혼자 하기는 거기서 고른다
    this.leaveRaid(); // 다른 학생이 타면 새로 방을 고른다
    this.openLobby();
  },

  // ---------- 마법사의 탑: 탑 고르기 ----------
  isTrainMode() { return !!variantById(this.settings.variantId).bridge; },

  bindLevels() {
    $('#btn-levels-back').onclick = () => this.openLobby();
  },

  // 노선마다 이 학생의 기록: 별 (가장 많이), 가장 빠른 도착. 끝없이는 가장 먼 거리
  trainRecords(levelId) {
    const mine = loadGames().filter((game) => game.variantId === variantById(this.settings.variantId).id && game.grade === this.player.grade
      && game.classNo === this.player.classNo && game.studentNo === this.player.studentNo && (game.level || 0) === levelId);
    const arrived = mine.filter((game) => game.arrived);
    return {
      stars: arrived.reduce((best, game) => Math.max(best, game.stars || 1), 0),
      fastest: arrived.reduce((best, game) => Math.min(best, game.durationSec), Infinity),
      farthest: mine.reduce((best, game) => Math.max(best, game.score), 0),
    };
  },

  openLevels() {
    $('#levels-player').textContent = this.playerText();
    const options = $('#level-options');
    options.innerHTML = '';
    const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
    for (const level of [...LEVELS, null]) {
      const record = this.trainRecords(level ? level.id : 0);
      const button = document.createElement('button');
      button.className = 'level-option';
      button.innerHTML = level
        ? `<span class="level-no">탑 ${level.id} · ${level.distance} m</span><span class="level-name">${level.name}</span>`
          + `<span class="level-note">${level.note}</span>`
          + `<span class="level-stars">${[0, 1, 2].map((i) => (i < record.stars ? '★' : '<span class="off">★</span>')).join('')}</span>`
          + `<span class="level-best">${record.fastest < Infinity ? `가장 빨리 오름 ${clock(record.fastest)}` : '아직 못 올랐어요'}</span>`
        : '<span class="level-no">끝없이</span><span class="level-name">끝없는 탑</span>'
          + '<span class="level-note">꼭대기가 없어요. 마법사가 점점 세져요. 얼마나 높이 오를까요?</span>'
          + `<span class="level-best" style="margin-top:auto">${record.farthest ? `가장 높이 ${record.farthest} m` : '첫 도전!'}</span>`;
      button.onclick = () => {
        this.trainLevel = level ? level.id : 0;
        this.towerStart = null; // 혼자 연습 (이 태블릿에서 봇과)
        this.startCountdown();
      };
      options.append(button);
    }
    this.show('levels');
  },

  // ---------- 레이드 대기실 ----------
  isRaidMode() { return !!variantById(this.settings.variantId).raid; },
  playerText() { return this.player.name || `${gradeLabel(this.player.grade)} ${this.player.classNo}반 ${this.player.studentNo}번`; },

  bindLobby() {
    const pad = $('#code-pad');
    for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) {
      const button = document.createElement('button');
      button.textContent = key;
      button.onclick = () => {
        if (this.raidCode.length < 4) this.raidCode += key;
        this.lobbyError = null;
        this.renderLobby();
      };
      pad.append(button);
    }
    const erase = document.createElement('button');
    erase.textContent = '←';
    erase.onclick = () => {
      this.raidCode = this.raidCode.slice(0, -1);
      this.renderLobby();
    };
    pad.append(erase);
    $('#btn-raid-create').onclick = () => {
      this.creating = !this.creating;
      this.renderLobby();
    };
    document.querySelectorAll('[data-create]').forEach((button) => {
      button.onclick = () => {
        this.setMode(button.dataset.create);
        this.creating = false;
        this.newRaid().createRoom();
        this.renderLobby();
      };
    });
    document.querySelectorAll('[data-solo]').forEach((button) => {
      button.onclick = () => {
        this.setMode(button.dataset.solo);
        this.leaveRaid();
        if (this.isTrainMode()) this.openLevels(); // 탑 연습: 탑을 고르고 봇 팀원과
        else if (this.isRaidMode()) {
          this.newRaid().startOffline(); // 레이드 연습: 대기실에서 봇을 넣고 출발
          this.renderLobby();
        } else this.startCountdown(); // 레이스
      };
    });
    $('#btn-raid-join').onclick = () => this.joinByCode(this.raidCode);
    $('#btn-code-toggle').onclick = () => {
      this.codeEntry = !this.codeEntry;
      this.renderLobby();
    };
    $('#open-room-list').onclick = (event) => {
      const code = event.target.closest('[data-room]')?.dataset.room;
      if (!code) return;
      this.joinRoom(code, event.target.closest('[data-room]').dataset.kind);
    };
    $('#btn-bot-add').onclick = () => { this.raid?.addBot(); this.renderLobby(); };
    $('#btn-bot-remove').onclick = () => { this.raid?.removeBot(); this.renderLobby(); };
    $('#btn-raid-start').onclick = () => this.raid?.start();
    // 이름 바꾸기 (방 안에서도: 방장에게 새 이름표가 간다)
    const nameInput = $('#name-input');
    nameInput.maxLength = NAME_MAX;
    $('#btn-name-edit').onclick = () => {
      this.editingName = true;
      nameInput.value = this.player.name;
      this.renderLobby();
      nameInput.focus();
      nameInput.select();
    };
    $('#name-form').onsubmit = (event) => {
      event.preventDefault();
      const name = nameInput.value.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
      if (name) {
        this.player.name = name;
        saveDeviceName(name);
        this.raid?.setLabel(name);
      }
      this.editingName = false;
      this.renderLobby();
    };
    $('#btn-name-cancel').onclick = () => { this.editingName = false; this.renderLobby(); };
    $('#btn-lobby-back').onclick = () => {
      if (this.raid?.status === 'in-room' || this.raid?.status === 'connecting') {
        this.leaveRaid(); // 방에서 나와 방 고르기로
        this.renderLobby();
      } else {
        this.leaveRaid();
        this.show('title');
      }
    };
  },

  // 게임 방식 (레이스 v3r / 레이드 v6e / 마법사의 탑 cb). 대기실에서 방을 만들거나 들어가거나 혼자 하기를 고를 때 정한다
  setMode(variantId) {
    if (this.settings.variantId === variantId) return;
    this.settings.variantId = variantId;
    saveSettings(this.settings);
  },

  // 방에 들어간다: 그 방의 모드로
  joinRoom(code, kind) {
    const mode = ROOM_MODES[kind];
    if (mode) this.setMode(mode.variant);
    this.lobbyError = null;
    this.newRaid().joinRoom(code);
    this.renderLobby();
  },

  // 방 번호로: 먼저 중계에 그 방의 모드를 묻는다 (방 목록에 없는 판 중인 방도)
  async joinByCode(code) {
    if (!this.roomList) return this.joinRoom(code, null); // 중계가 없다: 들어가기가 그 까닭을 알린다
    this.lobbyError = 'looking';
    this.renderLobby();
    const kind = await this.roomList.lookup(code);
    if (this.lobbyError !== 'looking') return; // 그사이 다른 것을 눌렀다
    if (!ROOM_MODES[kind]) {
      this.lobbyError = 'no-room';
      this.raidCode = '';
      this.renderLobby();
      return;
    }
    this.joinRoom(code, kind);
  },

  newRaid() {
    this.leaveRaid();
    if (this.isTrainMode()) {
      this.raid = new TowerSession({ url: relayUrlFor(this.settings.raidRelay), member: { label: this.playerText() }, level: this.trainLevel ?? 1, hazards: this.settings.bridgeHazards ?? true });
      return this.raid;
    }
    this.raid = new RaidSession({ url: relayUrlFor(this.settings.raidRelay), member: { label: this.playerText(), grade: this.player.grade }, tuning: this.settings.raidTuning, difficulty: this.settings.raidDifficulty });
    this.raidRound = null;
    return this.raid;
  },

  leaveRaid() {
    this.raid?.leave();
    this.raid = null;
    this.raidRound = null;
    this.towerStart = null;
  },

  // 대기실로 (결과 뒤 '다시 하기'면 같은 방, 방장은 팀을 대기실로 돌린다)
  openLobby() {
    if (this.raid?.isHost) this.raid.toLobby();
    this.editingName = false;
    this.raidCode = '';
    this.codeEntry = false;
    this.creating = false;
    this.lobbyError = null;
    this.show('lobby');
    this.renderLobby();
  },

  renderLobby() {
    const raid = this.raid;
    const inRoom = raid?.status === 'in-room';
    const tower = this.isTrainMode();
    // 못 들어갔다: 방 번호를 비워서 바로 다시 넣게
    if (raid?.status === 'error' && !raid.codeCleared) {
      raid.codeCleared = true;
      this.raidCode = '';
    }
    $('#lobby-eyebrow').textContent = !inRoom ? '방 고르기' : raid.offline ? '레이드 연습 · 혼자' : tower ? '마법사의 탑 · 협동' : '보스 레이드 · 협동';
    $('#create-modes').classList.toggle('hidden', !this.creating);
    $('#btn-raid-create').textContent = this.creating ? '방 만들기 취소' : '방 만들기';
    $('#btn-raid-create').classList.toggle('primary', !this.creating);
    $('#btn-raid-create').classList.toggle('ghost', this.creating);
    $('#lobby-player').textContent = this.player ? this.playerText() : '';
    $('#btn-name-edit').classList.toggle('hidden', !this.player?.name || this.editingName);
    $('#name-form').classList.toggle('hidden', !this.editingName);
    $('#lobby-choose').classList.toggle('hidden', inRoom || raid?.status === 'connecting');
    $('#lobby-room').classList.toggle('hidden', !inRoom);
    $('#raid-code').textContent = this.raidCode.padEnd(4, '·');
    $('#btn-raid-join').disabled = this.raidCode.length !== 4;
    const error = $('#lobby-error');
    const waiting = raid?.status === 'connecting' || this.lobbyError === 'looking';
    error.textContent = raid?.status === 'connecting' ? '연결하는 중…' : raid?.status === 'error' ? RAID_ERRORS[raid.error] || '연결 오류'
      : this.lobbyError === 'looking' ? '방을 찾는 중…' : this.lobbyError ? RAID_ERRORS[this.lobbyError] : '';
    error.style.color = waiting ? 'var(--quiet)' : '';
    $('#btn-lobby-back').textContent = inRoom || raid?.status === 'connecting' ? '방 나가기' : '나가기';
    // 중계 주소가 없으면 목록을 못 받으니 번호 패드만 (들어가기를 누르면 중계가 없다고 알린다)
    const relayKnown = !!relayUrlFor(this.settings.raidRelay);
    const codeEntry = this.codeEntry || !relayKnown;
    $('#code-entry').classList.toggle('hidden', !codeEntry);
    $('#btn-code-toggle').classList.toggle('hidden', !relayKnown);
    $('#btn-code-toggle').textContent = codeEntry ? '열린 방 보기' : '방 번호로 들어가기';
    this.renderRoomList(!inRoom && raid?.status !== 'connecting', !codeEntry);
    if (!inRoom) return;
    $('#room-code').textContent = raid.offline ? '연습' : raid.room;
    $('#room-link').textContent = raid.offline ? '연결 없이 이 태블릿 혼자 (시뮬레이션 팀원을 넣을 수 있어요)'
      : !raid.connected ? '다시 연결하는 중…'
        : `${raid.isHost ? '내가 방장' : '방장이 출발을 눌러요'}${raid.rtt !== null ? `  ·  핑 ${raid.rtt}ms` : ''}`;
    const members = raid.memberList();
    const hostId = raid.offline ? raid.me : raid.hostId;
    $('#room-members').innerHTML = members.length ? members.map((member) => {
      const tags = [member.id === hostId ? '방장' : '', member.id === raid.me ? '나' : '', member.bot ? '시뮬레이션' : '',
        !member.bot && !member.connected ? '끊김' : ''].filter(Boolean).join(' · ');
      const classes = [member.id === raid.me ? 'me' : '', member.bot ? 'bot' : ''].join(' ');
      return `<li class="${classes}">${escapeHtml(member.label)}<span>${tags}</span></li>`;
    }).join('') : '<li class="bot">방장 태블릿의 소식을 기다리는 중…</li>';
    const running = raid.view?.status === 'running';
    $('#host-controls').classList.toggle('hidden', !raid.isHost);
    $('#room-wait').classList.toggle('hidden', raid.isHost);
    $('#btn-raid-start').disabled = running;
    $('#btn-diff-down').classList.toggle('hidden', !raid.isHost);
    $('#btn-diff-up').classList.toggle('hidden', !raid.isHost);
    $('#btn-bot-add').disabled = running;
    $('#btn-bot-remove').disabled = running || !members.some((member) => member.bot);
    if (tower) {
      // 마법사의 탑: 난이도 자리에 탑을 고른다. 시뮬레이션 팀원은 남은 자리 (모두 6명까지)
      $('#room-option-label').textContent = '탑';
      $('#room-difficulty').textContent = raid.levelName();
      $('#btn-diff-down').disabled = running;
      $('#btn-diff-up').disabled = running;
      $('#btn-bot-add').disabled = running || members.filter((member) => !member.label.endsWith('(자리 없음)')).length >= 6;
      const seated = raid.pendingStart();
      $('#room-wait').textContent = running ? (seated ? '곧 시작해요!' : '지금 오르는 중이에요. 다음 판에 같이 해요!') : '방장이 출발하면 다 같이 시작해요.';
      return;
    }
    $('#room-option-label').textContent = '난이도';
    const level = raid.view?.difficulty ?? 3;
    $('#room-difficulty').textContent = `${level} · ${difficultyName(level)}`;
    $('#btn-diff-down').disabled = running || level <= DIFFICULTY_MIN;
    $('#btn-diff-up').disabled = running || level >= DIFFICULTY_MAX;
    $('#room-wait').textContent = running ? '레이드가 진행 중이에요. 곧 합류해요!' : '방장이 출발하면 다 같이 시작해요.';
  },

  // 방 고르기 화면의 열린 방 목록 (판 중이 아닌 방). 보이는 동안만 중계에 묻는다
  // active: 방 고르기 화면이라 중계에 붙어 있는다 (방 번호를 물을 때도 쓴다). shown: 목록이 보인다
  renderRoomList(active, shown) {
    const url = relayUrlFor(this.settings.raidRelay);
    if (!active || !url) this.stopRoomList();
    else if (!this.roomList || this.roomList.url !== url) {
      this.stopRoomList();
      this.roomList = new RoomList(url).start();
    }
    $('#open-rooms').classList.toggle('hidden', !this.roomList || !shown);
    if (!this.roomList || !shown) return;
    const list = this.roomList;
    const html = !list.ready ? '<li class="quiet">방을 찾는 중…</li>'
      : !list.rooms.length ? '<li class="quiet">지금 열린 방이 없어요. 새 방을 만들어 보세요!</li>'
        : list.rooms.map((room) => `<li><button data-room="${escapeHtml(room.code)}" data-kind="${escapeHtml(room.kind)}"><strong>${escapeHtml(room.name || '방')}</strong>`
          + `<span>${escapeHtml(ROOM_MODES[room.kind]?.name || '')} · ${room.players}명 · ${escapeHtml(room.detail)} · ${escapeHtml(room.code)}</span></button></li>`).join('');
    if (this.roomListHtml !== html) $('#open-room-list').innerHTML = html; // 0.25초마다 다시 그려도 누르는 중인 버튼이 바뀌지 않게
    this.roomListHtml = html;
  },

  stopRoomList() {
    this.roomList?.stop();
    this.roomList = null;
  },

  // ---------- 예전 초대 주소 ----------
  // 주소창의 ?mode=cb: 예전 QR 코드나 저장해 둔 주소로 들어왔다. 모드를 맞춘다 (지금은 대기실에서 방을 고르면 그 방의 모드)
  readInvite() {
    const params = new URLSearchParams(location.search);
    const mode = params.get('mode');
    if (!mode) return;
    if (VARIANTS.some((variant) => variant.id === mode)) {
      this.settings.variantId = mode;
      saveSettings(this.settings);
    }
    // 나중에 설정에서 바꾼 모드를 다시 덮어쓰지 않게 주소에서 뺀다 (relay= 같은 다른 값은 둔다)
    params.delete('room'); // 예전 QR 코드
    params.delete('mode');
    history.replaceState(null, '', location.pathname + (params.size ? `?${params}` : '') + location.hash);
  },

  // 레이드 연결을 돌린다 (매 프레임, 화면이 가려지면 타이머로)
  tickRaid() {
    const time = performance.now();
    const deltaSeconds = Math.min(1.5, (time - this.raidTickAt) / 1000);
    this.raidTickAt = time;
    if (!this.raid) return;
    this.raid.update(deltaSeconds);
    if (this.raid.tower) {
      // 마법사의 탑: 방장이 출발하면 (대기실이나 결과 화면에 있던) 자리가 있는 사람 모두 시작
      const start = this.raid.pendingStart();
      if (['lobby', 'result'].includes(this.state) && start && start.round !== this.raidRound) {
        this.raidRound = start.round;
        this.towerStart = start;
        this.trainLevel = start.level;
        this.startCountdown();
      }
      // 판 중이면 심판·봇·연결을 돌린다 (화면이 가려져 그림이 멈춰도)
      if (this.game?.networked && ['playing', 'paused'].includes(this.state)) {
        this.game.pump();
        if (this.state === 'paused' && this.game.over) this.finishGame();
      }
      return;
    }
    // 방장이 출발하면 (대기실이나 결과 화면에 있던) 모두 시작. 진행 중인 방에 들어오면 바로 합류
    const view = this.raid.view;
    if (['lobby', 'result'].includes(this.state) && view?.status === 'running' && view.round !== this.raidRound
      && this.raid.raidTime() < RAID.SECONDS - 10) {
      this.raidRound = view.round;
      this.startCountdown();
    }
  },

  // ---------- 게임 ----------
  gameSettings() {
    const band = this.settings.bands[bandOf(this.player.grade).id];
    if (this.balanceRun) {
      // 밸런스 측정: 혼자, 지연·위험 없이, 물 없이 정한 시간 (서버 값은 이 기기에 받아 둔 것)
      // 위험 요소 측정은 정해 둔 차례로만 위험이 온다 (js/bridge/balance.js HAZARD_TEST)
      return { targetRpm: band.targetRpm, revolutionsPerPiece: this.settings.revolutionsPerPiece, raid: null, net: null,
        bridgeTeam: 1, bridgeLatencyMs: 0, bridgeHazards: this.balanceKind === 'hazards', bridgeLevel: 0, balance: balanceSettings(this.balanceKind) };
    }
    return {
      targetRpm: this.pedalTarget(),
      revolutionsPerPiece: this.settings.revolutionsPerPiece,
      raid: this.isRaidMode() ? this.raid : null,
      bridgeTeam: this.settings.bridgeTeam,
      bridgeLatencyMs: this.settings.bridgeLatencyMs,
      bridgeHazards: this.settings.bridgeHazards,
      bridgeLevel: this.trainLevel || 0,
      net: this.isTrainMode() && this.towerStart && this.raid?.tower ? { session: this.raid, start: this.towerStart } : null,
    };
  },

  startCountdown() {
    if (this.isRaidMode() && this.raid?.view?.status !== 'running') {
      this.openLobby(); // 레이드는 방장이 출발해야 시작한다
      return;
    }
    const VariantClass = variantById(this.settings.variantId);
    applyTheme(this.settings.theme, VariantClass.darkScene ? 'dark' : 'light');
    this.game = VariantClass.createGame ? VariantClass.createGame(this.gameSettings(), Date.now())
      : new Game(VariantClass, this.gameSettings(), VariantClass.courseSeed ? VariantClass.courseSeed() : Date.now());
    if (this.game.variant.loadField) this.game.variant.loadField(this.player, loadGames());
    this.renderer.playerLabel = this.playerText();
    this.renderer.resetRound();
    this.renderer.personalBest = personalBest(VariantClass.id, this.player);
    // 레이드: 방장의 카운트다운에 맞춘다 (늦게 들어오면 바로 시작)
    this.countdown = this.game.settings.raid ? Math.max(0, -this.raid.raidTime()) : COUNTDOWN_SECONDS;
    this.idleSeconds = 0;
    this.lastRevolutions = this.pedalInput.pedal.revolutions;
    this.sceneTime = 0;
    this.show(this.game.variant.drawIntro && !this.balanceRun ? 'intro' : 'countdown');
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
    if (this.balanceRun) {
      // 밸런스 측정은 기록에 남기지 않는다 (학생 기록·반 순위와 섞이지 않게)
      this.balanceRun = false;
      this.balanceMeasure = measureBalance(this.game);
      if (this.balanceMeasure.hazardReport) this.saveHazardEvents(this.balanceMeasure.hazardReport.events);
      this.logBalance(this.balanceMeasure);
      this.renderBalance();
      return;
    }
    const summary = this.game.summary();
    const variantId = this.settings.variantId;
    const previousBest = personalBest(variantId, this.player);
    this.trainBefore = this.isTrainMode() ? this.trainRecords(this.trainLevel || 0) : null; // 탑: 이 탑의 지난 기록
    const record = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      startedAt: Date.now() - Math.round(summary.durationSec * 1000),
      variantId,
      grade: this.player.grade, classNo: this.player.classNo, studentNo: this.player.studentNo, // 기기 이름은 기록하지 않는다
      ...summary,
      pedalSource: this.pedalInput.pedal.source,
      rating: null,
    };
    saveGame(record);
    queueGame(record); // 밸런스 조정용으로 중계에 (이름·반·번호 없이, js/session-log.js)
    flushSessions(this.settings.raidRelay);
    this.lastRecordId = record.id;
    this.renderResult(record, previousBest);
    // 레이스를 끝까지 달렸으면 결과 화면 전에 최종 순위 장면
    this.sceneTime = 0;
    this.show(this.game.variant.drawFinish && record.endReason !== 'quit' ? 'finish' : 'result');
  },

  // ---------- 밸런스 측정 (관리자용, js/bridge/balance.js) ----------
  // 관리 화면의 버튼이 index.html?balance 로 연다. 혼자 2분 하고, 실력·빠듯함 손잡이로 탑 값을 추천해 관리 화면에 넘긴다
  bindBalance() {
    let knobs = {};
    try { knobs = JSON.parse(localStorage.getItem(BALANCE_KNOBS_KEY) || '{}'); } catch { /* 처음 */ }
    this.balanceKnobs = { skill: knobs.skill ?? SKILL_DEFAULT, tight: knobs.tight ?? TIGHT_DEFAULT };
    $('#btn-balance-start').onclick = () => this.startBalance('pace');
    $('#btn-balance-hazards').onclick = () => this.startBalance('hazards');
    $('#btn-balance-again').onclick = () => this.startBalance(this.balanceKind);
    $('#btn-balance-other').onclick = () => this.openBalance();
    $('#btn-balance-hazard-clear').onclick = () => {
      localStorage.removeItem(HAZARD_EVENTS_KEY);
      this.renderBalance();
    };
    $('#btn-balance-exit').onclick = () => this.leaveBalance();
    $('#btn-balance-leave').onclick = () => this.leaveBalance();
    for (const name of ['skill', 'tight']) {
      $(`#balance-${name}`).oninput = (event) => {
        this.balanceKnobs[name] = Number(event.target.value);
        localStorage.setItem(BALANCE_KNOBS_KEY, JSON.stringify(this.balanceKnobs));
        this.renderBalance();
      };
    }
    $('#btn-balance-admin').onclick = () => {
      // 관리 화면은 추천 값을 저장하지 않은 변경으로 띄운다 (확인하고 저장)
      const params = new URLSearchParams(location.search);
      params.delete('balance');
      const suggest = encodeURIComponent(JSON.stringify(cleanTowerTuning(this.balanceAdvice().values)));
      location.href = `admin.html${params.size ? `?${params}` : ''}#suggest=${suggest}`;
    };
    $('#btn-balance-copy').onclick = async () => {
      const { values } = this.balanceAdvice();
      const text = TOWER_TUNING.filter((field) => field.key)
        .map((field) => `${field.label}: ${values[tuningId(field)]}${field.unit ? ` ${field.unit}` : ''}`).join('\n')
        + `\n\n${JSON.stringify({ tower: cleanTowerTuning(values) })}`;
      try {
        await navigator.clipboard.writeText(text);
        $('#balance-message').textContent = '복사했어요.';
      } catch {
        $('#balance-message').textContent = '복사하지 못했어요 (브라우저가 막았어요).';
      }
    };
  },

  openBalance() {
    this.player ||= { ...DEFAULT_PLAYER, name: SKIP_LOGIN ? deviceName() : null };
    this.balanceMeasure = null;
    $('#balance-intro').classList.remove('hidden');
    $('#balance-result').classList.add('hidden');
    this.show('balance');
  },

  startBalance(kind = 'pace') {
    this.player ||= { ...DEFAULT_PLAYER, name: SKIP_LOGIN ? deviceName() : null };
    this.leaveRaid();
    this.balanceKind = kind;
    this.balanceRun = true;
    this.settings.variantId = 'cb'; // 이번 판의 모드 (저장하지 않는다)
    this.towerStart = null;
    this.trainLevel = 0;
    this.startCountdown();
  },

  leaveBalance() {
    const params = new URLSearchParams(location.search);
    params.delete('balance');
    history.replaceState(null, '', location.pathname + (params.size ? `?${params}` : ''));
    this.show('title');
  },

  // 위험 요소 측정의 위험들 (이 기기, 모든 판). sig = 그때 서버의 위험 요소 값: 같은 값으로 잰 것끼리만 모은다
  loadHazardEvents() {
    try {
      const list = JSON.parse(localStorage.getItem(HAZARD_EVENTS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  },

  // 밸런스 측정도 중계에 남긴다: 여러 기기의 위험 요소 측정을 관리 화면에서 모아 본다
  logBalance(measure) {
    const { hazardReport, ...rest } = measure;
    queueBalance({
      ...rest,
      sig: hazardSignature(serverTuning().tower),
      tuning: serverTuning().tower || {},
      hazardEvents: hazardReport ? hazardReport.events.map((event) => ({ kind: event.kind, t: event.t, lostSeconds: event.lostSeconds, holes: event.holes, wipes: event.wipes })) : null,
      cleanPace: hazardReport?.cleanPace ?? null,
    });
    flushSessions(this.settings.raidRelay);
  },

  saveHazardEvents(events) {
    const run = Date.now();
    const sig = hazardSignature(serverTuning().tower);
    const list = this.loadHazardEvents().concat(events.map((event) => ({
      run, sig, kind: event.kind, lostSeconds: event.lostSeconds, holes: event.holes, wipes: event.wipes,
    })));
    try { localStorage.setItem(HAZARD_EVENTS_KEY, JSON.stringify(list.slice(-HAZARD_EVENTS_MAX))); } catch { /* 저장 못 해도 이번 판은 보인다 */ }
  },

  renderHazards(measure) {
    const report = measure.hazardReport;
    $('#balance-hazards').classList.toggle('hidden', !report);
    if (!report) return;
    const sig = hazardSignature(serverTuning().tower);
    const pooled = this.loadHazardEvents().filter((event) => event.sig === sig);
    const runs = new Set(pooled.map((event) => event.run)).size;
    const all = hazardSummary(pooled);
    const signed = (value, digits = 1) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}`;
    const verdict = (row) => {
      const holes = row.holes.mean > 2 * row.holes.error;
      if (row.sure && row.lost.mean > 0) return holes ? '효과 있음 (느려지고 구멍)' : '효과 있음 (느려짐)';
      if (row.sure) return '오히려 빨라짐';
      return holes ? '구멍을 남김 (느려짐은 아직 모름)' : '아직 구별 안 됨';
    };
    $('#balance-hazard-table').innerHTML = '<tr><th>위험</th><th>이번 판 손해</th><th>이번 판 구멍</th>'
      + `<th>모든 판 (${runs}판) 손해</th><th>구멍</th><th>비워짐</th><th>판정</th></tr>`
      + Object.entries(HAZARD_NAMES).map(([kind, name]) => {
        const now = report.kinds[kind];
        const row = all[kind];
        if (!row) return `<tr><td>${name}</td><td colspan="6" class="why">기록 없음</td></tr>`;
        const error = Number.isFinite(row.lost.error) ? ` ± ${row.lost.error.toFixed(1)}` : '';
        const holeError = Number.isFinite(row.holes.error) ? ` ± ${row.holes.error.toFixed(1)}` : '';
        return `<tr class="${row.sure ? 'changed' : ''}"><td>${name}</td>`
          + `<td class="num">${now ? `${signed(now.lostSeconds)}초` : '-'}</td><td class="num">${now ? `${signed(now.holes)}칸` : '-'}</td>`
          + `<td class="num">${signed(row.lost.mean)}초${error} <span class="why">(${row.count}번)</span></td>`
          + `<td class="num">${signed(row.holes.mean)}칸${holeError}</td><td class="num">${row.wipes.toFixed(2)}번</td><td class="why">${verdict(row)}</td></tr>`;
      }).join('');
    $('#balance-hazard-note').innerHTML = [
      `<b>손해</b>: 위험 하나로 잃은 시간. 위험 없을 때 빠르기(분당 ${(report.cleanPace * 60).toFixed(1)}줄)와 비교`,
      `<b>구멍·비워짐</b>: 알림부터 끝나고 ${HAZARD_TEST.recover}초까지 늘어난 구멍, 비워진 구역`,
      '<b>판정</b>: 평균이 ±의 두 배를 넘으면 내려요. 판을 더 하면 ±가 줄어요.',
      '지금 서버 위험 값으로 잰 판만 모아요.',
    ].map((text) => `<li>${text}</li>`).join('');
  },

  balanceAdvice() {
    return recommendTower(this.balanceMeasure, this.balanceKnobs.skill, this.balanceKnobs.tight, serverTuning().tower || {});
  },

  renderBalance() {
    const measure = this.balanceMeasure;
    $('#balance-intro').classList.add('hidden');
    $('#balance-result').classList.remove('hidden');
    $('#balance-message').textContent = '';
    if (this.state !== 'balance') this.show('balance');
    const { skill, tight } = this.balanceKnobs;
    $('#balance-skill').value = skill;
    $('#balance-tight').value = tight;
    $('#balance-skill-label').textContent = `${SKILL_STOPS[skill].label} (×${SKILL_STOPS[skill].factor})`;
    $('#balance-tight-label').textContent = TIGHT_STOPS[tight].label;

    this.renderHazards(measure);
    const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
    const minutes = measure.seconds / 60;
    const advice = this.balanceAdvice();
    const { numbers } = advice;
    $('#balance-stats').innerHTML = [
      ['시간', clock(measure.seconds)],
      ['블록', measure.pieces, `분당 ${(measure.pieces / minutes).toFixed(1)}`],
      ['지운 줄', measure.lines, `1·2·3·4줄 ${measure.clearSizes.join('·')}번`],
      ['계단', measure.planks, measure.firstPlankAt === null ? '첫 계단 없음' : `첫 계단 ${Math.round(measure.firstPlankAt)}초`],
      ['분당 계단', (numbers.mine * 60).toFixed(1), measure.hazardReport ? '위험 없던 동안' : '쌓아 둔 줄 포함'],
      ['페달', `${Math.round(measure.pedalRatio * 100)}%`, '목표 대비 평균'],
      ['구역 비워짐', `${measure.wipes}번`],
      ['끝날 때 높이', `${measure.stackHeight}줄`],
      ['구멍', `${measure.holes}칸`, '끝날 때 보드'],
      measure.hazardReport ? ['위험', `${measure.hazards}번`, '안개·괴상한 조각·바위'] : ['보드', `${measure.width}칸`, '혼자'],
    ].map(([label, value, note]) => `<div>${label}<b>${value}</b>${note ? `<small>${note}</small>` : ''}</div>`).join('');

    const warnings = [];
    if (measure.seconds < BALANCE_MIN_SECONDS) warnings.push(`${Math.round(measure.seconds)}초만 했어요: 추천이 거칠어요.`);
    if (measure.pedalRatio < 0.85 || measure.pedalRatio > 1.2) warnings.push(`페달이 목표의 ${Math.round(measure.pedalRatio * 100)}%였어요: 낙하가 달라져요.`);
    if (!measure.lines) warnings.push('지운 줄이 없어요: 쌓은 블록으로만 어림했어요.');
    $('#balance-warning').innerHTML = warnings.map((text) => `<li>${text}</li>`).join('');
    $('#balance-warning').classList.toggle('hidden', !warnings.length);

    const perMinute = (value) => (value * 60).toFixed(1);
    // 팀 빠르기 = 혼자 × TEAM_FROM_SOLO (봇으로 잰 비율, js/bridge/balance.js)
    $('#balance-summary').innerHTML = [
      ['보통 학생', `혼자 분당 <b>${perMinute(numbers.averageSolo)}</b>계단 · 팀 분당 <b>${perMinute(numbers.averageTeam)}</b>계단`],
      ['추천 물 속도', `팀 분당 <b>${perMinute(advice.values.WALK_SPEED)}</b>계단 · 혼자 분당 ${perMinute(numbers.soloWater)}계단 (보통 학생의 ${Math.round(numbers.pace * 100)}%)`],
      ['처음 물까지', `<b>${advice.values.START_PLANKS}</b>계단 (안 쌓으면 팀 ${Math.round(numbers.waterSeconds)}초)`],
    ].map(([term, value]) => `<dt>${term}</dt><dd>${value}</dd>`).join('');

    const current = serverTuning().tower || {};
    const why = { measured: '측정', knob: '빠듯함', kept: '그대로' };
    $('#balance-table').innerHTML = '<tr><th>항목</th><th>지금</th><th>추천</th><th>근거</th></tr>' + TOWER_TUNING.map((field) => {
      if (field.group) return `<tr><th colspan="4">${field.group}</th></tr>`;
      const id = tuningId(field);
      const now = current[id] ?? fieldDefault(BRIDGE_DEFAULTS, field);
      const next = advice.values[id];
      const unit = field.unit ? ` ${field.unit}` : '';
      return `<tr class="${next !== now ? 'changed' : ''}"><td>${field.label}</td><td class="num">${now}${unit}</td>`
        + `<td class="num">${next}${unit}</td><td class="why">${why[advice.why[id]]}</td></tr>`;
    }).join('');
  },

  // ---------- 결과 ----------
  bindResult() {
    document.querySelectorAll('.rating .face').forEach((button) => {
      button.onclick = () => {
        document.querySelectorAll('.rating .face').forEach((face) => face.classList.toggle('selected', face === button));
        if (!this.lastRecordId) return;
        updateGame(this.lastRecordId, { rating: Number(button.dataset.rating) });
        queueRating(this.lastRecordId, Number(button.dataset.rating));
        flushSessions(this.settings.raidRelay);
      };
    });
    $('#btn-again').onclick = () => (this.isRaidMode() || this.towerStart ? this.openLobby() : this.startCountdown());
    $('#btn-levels').onclick = () => this.openLevels();
    // 혼자 한 판 (레이스, 연습) 뒤: 방 고르기 화면으로. 방 안에서 한 판은 다시 하기로 그 방에 돌아가 거기서 나간다
    $('#btn-result-rooms').onclick = () => {
      this.leaveRaid();
      this.openLobby();
    };
    $('#btn-next').onclick = () => {
      this.leaveRaid();
      this.openLogin();
    };
  },

  renderResult(record, previousBest) {
    const reasons = { time: '시간이 다 됐어요!', quit: '그만했어요', blocked: '블록이 꼭대기까지 쌓였어요', lockout: '블록이 꼭대기까지 쌓였어요', garbage: '방해 줄에 밀려났어요',
      fell: '계단이 모자라 물에 잠겼어요!', arrived: '꼭대기에 올랐어요!', 'host-lost': '방장 태블릿 연결이 끊겼어요' };
    $('#result-player').textContent = `${SKIP_LOGIN ? this.playerText() : `${gradeLabel(record.grade)} ${record.classNo}반 ${record.studentNo}번`} · ${variantById(record.variantId).title}`;
    $('#btn-next').classList.toggle('hidden', SKIP_LOGIN); // 다음 사람: 고를 사람이 없다
    $('#result-reason').textContent = reasons[record.endReason] || '';
    const isRace = Array.isArray(record.distanceTrace);
    const isRaid = !!variantById(record.variantId).raid;
    const isBridge = !!variantById(record.variantId).bridge;
    $('#result-score').textContent = (isRaid ? '피해 ' : '') + record.score.toLocaleString('ko-KR') + (isRace || isBridge ? ' m' : '');
    const trainLevel = isBridge ? levelById(record.level) : null;
    $('#btn-levels').classList.toggle('hidden', !isBridge || !!record.networked);
    $('#btn-result-rooms').classList.toggle('hidden', !!this.raid && !this.raid.offline);
    if (isBridge) $('#result-reason').textContent = `${trainLevel ? `${trainLevel.name} · ` : ''}${reasons[record.endReason] || ''} · ${record.teamSize}명이 함께 · 팀 줄 ${record.lines}`;
    if (trainLevel && record.arrived) {
      // 탑: 점수는 오른 시간과 별
      const clock = `${Math.floor(record.durationSec / 60)}:${String(Math.round(record.durationSec % 60)).padStart(2, '0')}`;
      $('#result-score').textContent = `${'★'.repeat(record.stars)}${'☆'.repeat(3 - record.stars)} ${clock}`;
    } else if (trainLevel) {
      $('#result-score').textContent = `${record.score} / ${trainLevel.distance} m`;
    }
    if (isRace) $('#result-reason').textContent = `${record.place}위 / ${record.fieldSize}명 · 크래시 ${record.crashes}번 · 블록 점수 ${record.puzzleScore.toLocaleString('ko-KR')}`;
    if (isRaid) {
      const team = record.teamSize > 1 ? ` · ${record.teamSize}명이 함께` : '';
      $('#result-reason').textContent = record.raidResult === 'won' ? `토벌 성공!${team}`
        : record.raidResult === 'lost' ? `보스가 체력 ${record.bossHpLeft}%를 남기고 도망쳤어요${team}`
          : record.endReason === 'time' ? '레이드 결과를 받지 못했어요 (연결 끊김)' : '중간에 그만했어요';
    }
    $('#result-best').classList.toggle('new-best', record.score > previousBest);
    $('#result-best').textContent = record.score > previousBest && previousBest > 0 ? '새 최고 기록!'
      : previousBest > 0 ? `내 최고 기록 ${previousBest.toLocaleString('ko-KR')}` : '첫 기록!';
    const minutes = Math.floor(record.durationSec / 60);
    const seconds = Math.round(record.durationSec % 60);
    $('#result-detail').innerHTML = [
      ['줄', record.lines], ['시간', `${minutes}:${String(seconds).padStart(2, '0')}`],
      ['평균 페달 속도', record.averageRpm], ['목표 속도 유지', `${Math.round(record.shareAtTarget * 100)}%`],
    ].concat(isRaid ? [['팀원 도움', `${record.heals}번`], ['도움 받음', `${record.helped}번`], ['보호막 깨기', record.pips], ['쓰러짐', record.downs]] : [])
      .concat(isBridge ? [['내 블록', record.myPieces], ['내가 지운 줄', record.myLines], ['겹쳐서 줄어듦', `${record.merged}번`], ['내 구역 비워짐', `${record.wipes ?? 0}번`]] : [])
      .map(([label, value]) => `<div>${label}<b>${value}</b></div>`).join('');
    if (isBridge) {
      // 탑마다 따로 (오른 시간), 끝없는 탑은 높이
      const before = this.trainBefore || { stars: 0, fastest: Infinity, farthest: 0 };
      const best = $('#result-best');
      if (trainLevel) {
        const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
        const faster = record.arrived && record.durationSec < before.fastest;
        best.classList.toggle('new-best', faster);
        best.textContent = record.arrived ? (before.fastest === Infinity ? '첫 정복!' : faster ? '가장 빨리 올랐어요!' : `가장 빨리 오름 ${clock(before.fastest)}`)
          : before.fastest < Infinity ? `가장 빨리 오름 ${clock(before.fastest)}` : '다시 도전해요!';
      } else {
        best.classList.toggle('new-best', record.score > before.farthest);
        best.textContent = record.score > before.farthest && before.farthest > 0 ? '새 최고 기록!' : before.farthest > 0 ? `가장 높이 ${before.farthest} m` : '첫 기록!';
      }
    }
    $('#standings-block').classList.toggle('hidden', isRaid || !!trainLevel);
    const standings = classStandings(record.variantId, record.grade, isBridge ? (game) => !game.level : undefined);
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
    const themeOptions = $('#theme-options');
    for (const theme of THEMES) {
      const button = document.createElement('button');
      button.className = 'theme-option';
      button.dataset.id = theme.id;
      button.innerHTML = `${theme.title}<span>${theme.note}</span>`
        + `<span class="theme-swatches">${theme.swatches.map((color) => `<i style="background:${color}"></i>`).join('')}</span>`;
      button.onclick = () => {
        this.settings.theme = applyTheme(theme.id);
        this.saveAndRenderSettings();
      };
      themeOptions.append(button);
    }
    const bandRows = $('#band-rows');
    for (const band of GRADE_BANDS) {
      const row = document.createElement('label');
      row.className = 'slider-row';
      row.innerHTML = `<span class="slider-name">${band.label}</span>`
        + `<input type="number" min="20" max="120" step="1" data-band="${band.id}" data-field="targetRpm"><span class="slider-unit">RPM</span>`;
      bandRows.append(row);
    }
    bandRows.addEventListener('change', (event) => {
      const input = event.target;
      const value = Number(input.value);
      if (!Number.isFinite(value)) return;
      this.settings.bands[input.dataset.band][input.dataset.field] = value;
      this.saveAndRenderSettings();
    });
    for (const field of ['revolutionsPerPiece', 'autoPauseSeconds', 'bridgeTeam', 'bridgeLatencyMs']) {
      $(`#set-${field}`).onchange = (event) => {
        const value = Number(event.target.value);
        if (Number.isFinite(value) && value >= 0) this.settings[field] = value;
        this.saveAndRenderSettings();
      };
    }
    $('#set-raidRelay').onchange = (event) => {
      this.settings.raidRelay = event.target.value.trim();
      this.saveAndRenderSettings();
    };
    // 레이드 보스 값: 묶음마다 하위 메뉴 하나, 값마다 슬라이더 + 숫자. 기본값과 다르면 표시. 방장 태블릿의 값으로 판이 돈다
    const tuningGrid = $('#raid-tuning');
    const subtabs = $('#raid-subtabs');
    let page = null;
    for (const field of RAID_TUNING) {
      if (field.group) {
        const sub = `tune-${tuningGrid.children.length + 1}`; // 묶음 차례 (1부터)
        const button = document.createElement('button');
        button.dataset.sub = sub;
        button.textContent = field.group;
        subtabs.append(button);
        page = document.createElement('div');
        page.className = 'raid-sub slider-list';
        page.dataset.sub = sub;
        tuningGrid.append(page);
        continue;
      }
      const label = document.createElement('label');
      label.className = 'slider-row';
      label.innerHTML = `<span class="slider-name">${field.label}</span>`
        + `<input type="number" min="${field.min}" max="${field.max}" step="${field.step}" data-tune="${tuningId(field)}">`
        + `<span class="slider-unit tune-default"></span>`;
      page.append(label);
    }
    // 메뉴: 위 탭 → 레이드 안에서 하위 탭
    $('#settings-tabs').onclick = (event) => { if (event.target.dataset.tab) this.showSettingsTab(event.target.dataset.tab); };
    subtabs.onclick = (event) => { if (event.target.dataset.sub) this.showRaidSub(event.target.dataset.sub); };
    // 숫자 칸마다 슬라이더를 붙인다 (끌면 숫자가 따라가고, 놓으면 저장)
    document.querySelectorAll('#screen-settings input[type="number"]').forEach((input) => attachSlider(input));
    tuningGrid.addEventListener('change', (event) => {
      const id = event.target.dataset.tune;
      if (!id) return;
      const value = event.target.value === '' ? NaN : Number(event.target.value);
      const next = { ...this.settings.raidTuning };
      if (Number.isFinite(value)) next[id] = value;
      else delete next[id];
      this.settings.raidTuning = cleanManual(next, this.settings.raidDifficulty);
      this.saveAndRenderSettings();
    });
    $('#set-raidDifficulty').onchange = (event) => {
      const value = Math.round(Number(event.target.value));
      if (Number.isFinite(value)) this.settings.raidDifficulty = Math.max(DIFFICULTY_MIN, Math.min(DIFFICULTY_MAX, value));
      this.settings.raidTuning = cleanManual(this.settings.raidTuning, this.settings.raidDifficulty);
      this.saveAndRenderSettings();
    };
    $('#btn-diff-down').onclick = () => {
      if (this.raid?.tower) return this.raid.setLevel(-1), this.renderLobby();
      this.raid?.setDifficulty((this.raid.view?.difficulty ?? 3) - 1); this.rememberDifficulty();
    };
    $('#btn-diff-up').onclick = () => {
      if (this.raid?.tower) return this.raid.setLevel(1), this.renderLobby();
      this.raid?.setDifficulty((this.raid.view?.difficulty ?? 3) + 1); this.rememberDifficulty();
    };
    $('#btn-tuning-reset').onclick = () => {
      this.settings.raidTuning = {};
      this.saveAndRenderSettings();
    };
    $('#set-showSimulator').onchange = (event) => {
      this.settings.showSimulator = event.target.checked;
      this.saveAndRenderSettings();
    };
    $('#set-bridgeHazards').onchange = (event) => {
      this.settings.bridgeHazards = event.target.checked;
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

  // 대기실에서 고른 난이도를 다음 방의 처음 값으로 (방장만)
  rememberDifficulty() {
    const level = this.raid?.view?.difficulty;
    if (this.raid?.isHost && level) {
      this.settings.raidDifficulty = level;
      saveSettings(this.settings);
    }
    this.renderLobby();
  },

  openSettings() {
    this.renderSettings();
    this.showSettingsTab(this.settingsTab || 'mode');
    this.show('settings');
  },

  showSettingsTab(tab) {
    this.settingsTab = tab;
    document.querySelectorAll('#settings-tabs button').forEach((button) => button.classList.toggle('selected', button.dataset.tab === tab));
    document.querySelectorAll('.settings-page').forEach((page) => page.classList.toggle('hidden', page.dataset.page !== tab));
    if (tab === 'raid') this.showRaidSub(this.raidSub || 'difficulty');
  },

  showRaidSub(sub) {
    this.raidSub = sub;
    document.querySelectorAll('#raid-subtabs button').forEach((button) => button.classList.toggle('selected', button.dataset.sub === sub));
    document.querySelectorAll('.raid-sub').forEach((page) => page.classList.toggle('hidden', page.dataset.sub !== sub));
    $('#tuning-foot').classList.toggle('hidden', sub === 'connection');
  },

  saveAndRenderSettings() {
    saveSettings(this.settings);
    this.renderSettings();
    this.updateTouch();
  },

  renderSettings() {
    document.querySelectorAll('.theme-option').forEach((button) =>
      button.classList.toggle('selected', button.dataset.id === this.settings.theme));
    document.querySelectorAll('#band-rows input[type="number"]').forEach((input) => (input.value = this.settings.bands[input.dataset.band][input.dataset.field]));
    for (const field of ['revolutionsPerPiece', 'autoPauseSeconds', 'bridgeTeam', 'bridgeLatencyMs']) {
      $(`#set-${field}`).value = this.settings[field];
    }
    $('#set-showSimulator').checked = this.settings.showSimulator;
    document.querySelectorAll('[data-touch]').forEach((button) => button.classList.toggle('selected', button.dataset.touch === (this.settings.touchControls || 'auto')));
    $('#set-bridgeHazards').checked = this.settings.bridgeHazards;
    $('#set-raidRelay').value = this.settings.raidRelay;
    // 보스 값: 고른 난이도의 값 + 손댄 값 (노란색)
    const level = this.settings.raidDifficulty;
    $('#set-raidDifficulty').value = level;
    $('#difficulty-name').textContent = difficultyName(level);
    const tuning = cleanManual(this.settings.raidTuning, level);
    for (const field of RAID_TUNING) {
      if (!field.key) continue;
      const input = document.querySelector(`[data-tune="${tuningId(field)}"]`);
      const changed = tuningId(field) in tuning;
      const base = levelValue(field, level);
      input.value = changed ? tuning[tuningId(field)] : base;
      input.closest('label').classList.toggle('changed', changed);
      input.closest('label').querySelector('.tune-default').textContent = `난이도 ${level}: ${base}`;
    }
    $('#tuning-summary').textContent = Object.keys(tuning).length ? `난이도 ${level}에서 ${Object.keys(tuning).length}개 바꿈` : `난이도 ${level} 그대로`;
    // 난이도 미리 보기: 몇 가지 중요한 값
    const pick = (key, index) => levelValue(RAID_TUNING.find((field) => field.key === key && field.index === index), level);
    const on = (key) => (pick(key) ? '' : ' (안 씀)');
    $('#difficulty-preview').innerHTML = [
      ['공격 간격', `${pick('ATTACK_SECONDS', 0)} / ${pick('ATTACK_SECONDS', 1)} / ${pick('ATTACK_SECONDS', 2)}초`],
      ['모두에게 줄', `${pick('ALL_ROWS', 0)} / ${pick('ALL_ROWS', 1)} / ${pick('ALL_ROWS', 2)}`],
      ['고장', `${pick('JAM_REVOLUTIONS')}바퀴${on('ATTACK_JAM')}`],
      ['폭탄', `${pick('BOMB_COUNT')}개 · ${pick('BOMB_SECONDS')}초${on('ATTACK_BOMB')}`],
      ['운석', `${pick('METEOR_COUNT')}개 · ${pick('METEOR_FALL_SECONDS')}초`],
      ['한 명에게 몰아서', `${pick('TARGET_ROWS')}줄`],
      ['기절 · 보호막 피해', `${pick('STUN_SECONDS')}초 · ×${pick('SHIELD_LEAK')}`],
    ].map(([name, value]) => `<div><span>${name}</span><strong>${value}</strong></div>`).join('');
    document.querySelectorAll('#screen-settings input[type="number"]').forEach((input) => input.syncSlider?.());
    // 바꾼 값이 있는 하위 메뉴에 점
    document.querySelectorAll('#raid-subtabs button').forEach((button) => button.classList.toggle('changed',
      !!document.querySelector(`.raid-sub[data-sub="${button.dataset.sub}"] .slider-row.changed`)));
    $('#set-raidRelay').placeholder = relayUrlFor('') || 'wss://...';
    $('#record-count').textContent = `저장된 판 ${loadGames().length}개`;
  },

  // ---------- 페달 시뮬레이터 ----------
  bindSimulator() {
    document.querySelectorAll('[data-auto]').forEach((button) => {
      button.onclick = () => this.setAutoRatio(Number(button.dataset.auto));
    });
    $('#sim-slider').oninput = (event) => this.setAutoRpm(Number(event.target.value));
    $('#sim-phone').onclick = () => this.togglePhonePedal();
    this.bindPhoneCalibration();
  },

  // 휴대폰 페달 (phone.html): 중계에 숨은 방을 만들고 번호를 보인다. 휴대폰이 들어와 있는 동안은 휴대폰 RPM 을 쓴다
  togglePhonePedal() {
    const pedal = this.pedalInput.pedal;
    if (!this.phoneHost) {
      this.phoneHost = new PhonePedalHost({
        onRpm: (rpm) => pedal.phoneFrame(rpm),
        onPhone: (data) => { if (data.p === 'calibration') this.calibrationWaiter?.(data); },
        onState: (state, code) => {
          const paired = state === 'paired' || (state === 'lost' && pedal.phoneOn);
          if (paired !== pedal.phoneOn) pedal.setPhone(paired);
          this.showPhonePedal(state, code);
        },
      });
    }
    if (this.phoneHost.wanted) this.phoneHost.stop();
    else this.phoneHost.start();
  },

  // 목표 RPM: 보통은 학년대의 값. 휴대폰 페달 (진짜 페달 센서 없이) 을 쓰고 빠르게 재기를 했으면 그 빠르기가 목표다.
  // 휴대폰 동작은 페달보다 쉬워서 학년 목표는 금방 넘는다. RPM 은 바꾸지 않고 (화면의 RPM 은 언제나 읽은 그대로) 목표를 옮긴다
  pedalTarget() {
    const pedal = this.pedalInput?.pedal;
    const phone = this.phoneHost?.phone;
    if (pedal?.phoneOn && !pedal.sensorOn && phone?.fast > 0 && !this.phoneOutdated()) return Math.round(phone.fast);
    return this.gradeTarget();
  },

  gradeTarget() {
    return this.settings.bands[bandOf(this.player?.grade).id].targetRpm;
  },

  bindPhoneCalibration() {
    $('#sim-phone-calib').onclick = () => {
      $('#phone-calib').classList.remove('hidden');
      $('#calib-result').textContent = '';
      $('#calib-step').textContent = '';
      $('#calib-beat').textContent = '';
    };
    $('#calib-close').onclick = () => {
      if (this.calibrationRun) {
        this.calibrationRun.cancelled = true;
        this.phoneHost?.toPhone({ p: 'calibrate', op: 'cancel' });
      }
      $('#phone-calib').classList.add('hidden');
    };
    $('#calib-run').onclick = () => this.runPhoneCalibration();
    $('#calib-fast').onclick = () => this.runPhoneCalibration({ fastOnly: true });
    $('#calib-clear').onclick = async () => {
      this.phoneHost?.toPhone({ p: 'calibrate', op: 'clear' });
      const reply = await this.waitCalibration(3000);
      this.showCalibrationResult(reply?.cleared ? { text: '보정과 빠르게 재기를 지웠어요. 휴대폰은 가장 크게 흔들리는 축을 쓰고, 읽은 RPM 을 그대로 씁니다.' } : { bad: true, text: '휴대폰에서 답이 없어요.' });
    };
  },

  waitCalibration(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.calibrationWaiter = null; resolve(null); }, ms);
      this.calibrationWaiter = (data) => { clearTimeout(timer); this.calibrationWaiter = null; resolve(data); };
    });
  },

  showCalibrationResult({ text, bad = false }) {
    $('#calib-result').textContent = text;
    $('#calib-result').classList.toggle('bad', bad);
  },

  // 1. 박자: 세 박자를 센 뒤 휴대폰에 '지금부터 12초 기록' 을 보내고, 박자를 계속 보이고 들려준다. 휴대폰이 셈한 결과를 받아 보인다
  // 2. 빠르게: 이어서 10초 동안 휴대폰이 읽은 RPM 을 모아 빠르기를 정하고 휴대폰에 저장한다 (fastOnly 면 이것만)
  async runPhoneCalibration({ fastOnly = false } = {}) {
    if (this.calibrationRun || this.phoneHost?.state !== 'paired' || this.phoneOutdated()) return;
    const BEAT_MS = 1000;
    const COUNT_IN = 3;
    const RECORD_BEATS = 12;
    const run = { cancelled: false };
    this.calibrationRun = run;
    this.calibrationAudio ||= new (window.AudioContext || window.webkitAudioContext)();
    const audio = this.calibrationAudio;
    audio.resume?.();
    $('#calib-run').disabled = true;
    $('#calib-fast').disabled = true;
    $('#calib-clear').disabled = true;
    this.showCalibrationResult({ text: '' });
    const lines = [];
    let ok = true;
    if (!fastOnly) {
      const beatText = await this.runBeatStep(run, { BEAT_MS, COUNT_IN, RECORD_BEATS });
      ok = !!beatText?.ok;
      if (beatText) lines.push(beatText);
      this.showCalibrationResult({ text: lines.map((line) => line.text).join(' '), bad: !ok });
    }
    if (ok && !run.cancelled) {
      const fastText = await this.runFastStep(run, { COUNT_IN, BEAT_MS });
      if (fastText) lines.push(fastText);
      this.showCalibrationResult({ text: lines.map((line) => line.text).join(' '), bad: lines.some((line) => !line.ok) });
    }
    this.calibrationRun = null;
    $('#calib-run').disabled = false;
    $('#calib-fast').disabled = false;
    $('#calib-clear').disabled = false;
  },

  // 박자 소리: 높은 소리 = 동작할 박자, 낮은 소리 = 세는 박자
  calibrationClick(high) {
    const audio = this.calibrationAudio;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = high ? 1320 : 880;
    gain.gain.setValueAtTime(0.25, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.06);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + 0.07);
  },

  async runBeatStep(run, { BEAT_MS, COUNT_IN, RECORD_BEATS }) {
    const click = (high) => this.calibrationClick(high);
    const beat = $('#calib-beat');
    let reply = null;
    const started = performance.now();
    for (let i = 0; i < COUNT_IN + RECORD_BEATS && !run.cancelled; i++) {
      const counting = i < COUNT_IN;
      if (i === COUNT_IN) {
        reply = this.waitCalibration((RECORD_BEATS + 5) * BEAT_MS);
        this.phoneHost.toPhone({ p: 'calibrate', op: 'start', beatMs: BEAT_MS, ms: RECORD_BEATS * BEAT_MS });
      }
      beat.classList.toggle('count', counting);
      beat.textContent = counting ? String(COUNT_IN - i) : String(i - COUNT_IN + 1);
      $('#calib-step').textContent = counting ? '1. 박자 맞추기 준비: 다음 박자부터 동작을 시작하세요' : `1. 박자에 맞춰 되풀이하세요 (${RECORD_BEATS - (i - COUNT_IN)}초 남음)`;
      beat.classList.add('flash');
      click(!counting);
      setTimeout(() => beat.classList.remove('flash'), 120);
      // 박자가 밀리지 않게 시작 시각을 기준으로 기다린다
      await new Promise((resolve) => setTimeout(resolve, started + (i + 1) * BEAT_MS - performance.now()));
    }
    beat.textContent = '';
    beat.classList.remove('count');
    if (run.cancelled) return null;
    $('#calib-step').textContent = '휴대폰이 셈하는 중…';
    const result = await reply;
    $('#calib-step').textContent = '';
    const errors = {
      'no-sensor': '휴대폰의 움직임 센서가 아직 값을 보내지 않아요. 휴대폰에서 연결을 다시 눌러 보세요.',
      'too-short': '기록이 너무 짧아요. 센서 값이 제대로 오지 않았어요.',
      still: '움직임이 거의 없었어요. 조금 더 크게 움직여 주세요.',
      irregular: '움직임이 고르지 않았어요. 박자에 맞춰 같은 동작을 되풀이해 주세요.',
      'too-slow': '박자보다 느렸어요. 소리 한 번에 동작 한 번이에요.',
      'off-beat': '박자와 맞지 않았어요. 소리 한 번에 동작 한 번 (한 바퀴) 이에요.',
    };
    if (!result) return { ok: false, text: '휴대폰에서 답이 없어요. 연결을 확인하세요.' };
    if (result.error) return { ok: false, text: `보정하지 못했어요: ${errors[result.error] || result.error} 휴대폰은 이전 설정을 그대로 씁니다.` };
    return { ok: true, text: `1. 박자: 한 바퀴에 ${result.cyclesPerRev}번 흔들리는 동작. 같은 기록을 다시 읽어 보니 ${Math.round(result.rpm)} RPM (박자는 ${Math.round(result.beatRpm)}), 고른 정도 ${Math.round(result.quality * 100)}%.` };
  },

  // 빠르게: 세 박자를 센 뒤 10초 동안 휴대폰이 읽은 RPM (게임 쪽으로 줄이기 전) 을 0.25초마다 모은다.
  // 앞 4초는 빠르기를 올리고 휴대폰 읽기가 따라오는 동안이라 버리고, 나머지의 가운데 값을 쓴다
  async runFastStep(run, { COUNT_IN, BEAT_MS }) {
    const FAST_MS = 10000;
    const SETTLE_MS = 4000;
    const beat = $('#calib-beat');
    const started = performance.now();
    for (let i = 0; i < COUNT_IN && !run.cancelled; i++) {
      beat.classList.add('count');
      beat.textContent = String(COUNT_IN - i);
      $('#calib-step').textContent = '2. 빠르게 준비: 같은 동작을, 편하게 이어 갈 수 있는 가장 빠른 빠르기로 (무리하지 않게)';
      beat.classList.add('flash');
      this.calibrationClick(false);
      setTimeout(() => beat.classList.remove('flash'), 120);
      await new Promise((resolve) => setTimeout(resolve, started + (i + 1) * BEAT_MS - performance.now()));
    }
    beat.classList.remove('count');
    this.calibrationClick(true);
    const readings = [];
    const from = performance.now();
    while (!run.cancelled && performance.now() - from < FAST_MS) {
      const elapsed = performance.now() - from;
      const raw = this.phoneHost?.phone?.rpm || 0;
      if (elapsed >= SETTLE_MS) readings.push(raw);
      beat.textContent = String(Math.round(raw));
      $('#calib-step').textContent = `2. 빠르게 이어 가세요 (${Math.ceil((FAST_MS - elapsed) / 1000)}초 남음)`;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    beat.textContent = '';
    $('#calib-step').textContent = '';
    if (run.cancelled) return null;
    this.calibrationClick(true);
    const moving = readings.filter((rpm) => rpm > 0).sort((a, b) => a - b);
    if (moving.length < readings.length * 0.7) return { ok: false, text: '2. 빠르게: 휴대폰이 동작을 제대로 읽지 못했어요. 다시 해 주세요.' };
    const fast = moving[Math.floor(moving.length / 2)];
    const beatRpm = 60000 / BEAT_MS;
    if (fast < beatRpm * 1.15) return { ok: false, text: `2. 빠르게: ${Math.round(fast)} RPM 으로 박자 (${beatRpm}) 와 거의 같았어요. 조금 더 빠르게 해 주세요. 이전 값을 그대로 씁니다.` };
    this.phoneHost.toPhone({ p: 'calibrate', op: 'fast', rpm: Math.round(fast) });
    const reply = await this.waitCalibration(3000);
    if (!reply || !(reply.fast > 0)) return { ok: false, text: '2. 빠르게: 휴대폰에서 답이 없어요. 휴대폰 페이지를 새로 고쳐 보세요.' };
    const target = this.gradeTarget();
    return { ok: true, text: `2. 빠르게: ${Math.round(fast)} RPM. 휴대폰을 쓰는 동안은 이것이 목표 RPM 이에요${this.player ? ` (학년 목표 ${target} 대신)` : ''}. 탑에서는 이 빠르기로 페달 막대가 꽉 차고 블록이 가장 빨리 떨어져요. 휴대폰에 저장했어요.` };
  },

  // 휴대폰 페이지가 이 게임과 다른 (예전) 코드다: 열어 둔 탭은 새로 고치기 전까지 예전 코드가 돈다
  phoneOutdated() {
    const phone = this.phoneHost?.phone;
    return !!phone && phone.v !== PHONE_PROTOCOL;
  },

  // 매 프레임: 휴대폰이 보낸 흔들림 크기와 보정 상태
  updatePhoneLive(rpm) {
    const phone = this.phoneHost?.state === 'paired' ? this.phoneHost.phone : null;
    $('#sim-phone-live').classList.toggle('hidden', !phone);
    const open = !$('#phone-calib').classList.contains('hidden');
    const outdated = this.phoneOutdated();
    if (open) {
      for (const id of ['#calib-run', '#calib-fast', '#calib-clear']) $(id).disabled = !!this.calibrationRun || !phone || outdated;
    }
    if (!phone) {
      if (open) $('#calib-mode').textContent = '휴대폰이 연결돼 있지 않아요';
      return;
    }
    $('#sim-phone-mode').classList.toggle('warn-text', outdated);
    $('#calib-mode').classList.toggle('warn-text', outdated);
    if (outdated) {
      // 새로 고치라고 부탁한다 (그 부탁을 아는 페이지면 스스로 새로 고친다). 10초마다
      if (!(performance.now() - (this.phoneReloadAt || -Infinity) < 10000)) {
        this.phoneReloadAt = performance.now();
        this.phoneHost.toPhone({ p: 'reload' });
      }
      const text = '휴대폰 페이지가 예전 것이에요. 휴대폰에서 새로 고침 하세요';
      $('#sim-phone-mode').textContent = text;
      if (open) $('#calib-mode').textContent = text;
      return;
    }
    const width = `${Math.min(100, (phone.amp || 0) / 4 * 100)}%`;
    const still = (phone.amp || 0) < (phone.thr || 0);
    const mode = `${phone.cal ? `보정됨 · 한 바퀴에 ${phone.cal}번` : '보정 안 함'}${phone.fast ? ` · 최고 ${Math.round(phone.fast)}` : ''}`;
    for (const id of ['#sim-phone-meter', '#calib-meter']) {
      $(id).style.width = width;
      $(id).classList.toggle('still', still);
    }
    $('#sim-phone-mode').textContent = mode;
    if (open) {
      // 보정 창에는 휴대폰이 읽은 그대로 (빠르게 재기도 이것으로 한다)
      $('#calib-rpm').textContent = Math.round(phone.rpm || 0);
      $('#calib-mode').textContent = still ? `${mode} · 가만히 있음` : mode;
    }
  },

  // 휴대폰이 열 phone.html 주소. 움직임 센서는 HTTPS 에서만 열리므로, node server.js 로 열었으면
  // 그 서버의 HTTPS 포트로 (server.js 의 /lan.json). localhost 로 열었으면 이 PC 의 와이파이 주소로
  async phonePageUrl() {
    const url = new URL('phone.html', location.href);
    if (location.protocol === 'http:') {
      try {
        const lan = await (await fetch('lan.json')).json();
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
        const host = local ? lan.addresses?.[0] : location.hostname;
        if (host && lan.httpsPort) {
          url.protocol = 'https:';
          url.host = `${host}:${lan.httpsPort}`;
        } else if (host) {
          url.host = `${host}:${lan.port}`;
        }
      } catch { /* 주소를 모르면 그대로 보인다 */ }
    }
    const relay = new URLSearchParams(location.search).get('relay');
    if (relay) url.searchParams.set('relay', relay);
    return url;
  },

  async showPhonePedal(state, code) {
    const info = $('#sim-phone-info');
    $('#sim-phone').textContent = state === 'off' ? '휴대폰 연결' : '휴대폰 끊기';
    info.classList.toggle('hidden', state === 'off');
    if (state === 'waiting') {
      this.phoneUrl ||= await this.phonePageUrl();
      if (this.phoneHost.state !== 'waiting') return; // 기다리는 사이 바뀌었다
    }
    const url = this.phoneUrl;
    const address = url && `${url.protocol === 'https:' ? '' : 'http://'}${url.host}${url.pathname}${url.search}`;
    if (state === 'connecting') info.textContent = '연결하는 중…';
    else if (state === 'lost') info.textContent = '연결이 끊겼어요. 다시 연결하는 중…';
    else if (state === 'paired') info.textContent = `휴대폰 연결됨 (${code}번)`;
    else if (state === 'waiting') {
      // QR 코드에는 번호까지 넣은 주소: 찍으면 번호가 채워진 채로 열린다
      const link = `${url.href.split('#')[0]}#code=${code}`;
      info.innerHTML = `<div class="sim-qr">${qrSvg(link)}</div>`;
      info.append('휴대폰으로 찍거나, ', Object.assign(document.createElement('a'), { textContent: address, href: link, target: '_blank' }),
        ' 를 열고 이 번호를 넣으세요', document.createElement('br'),
        Object.assign(document.createElement('strong'), { textContent: code }));
    }
  },

  simulatorTarget() {
    return this.game ? this.game.targetRpm : this.pedalTarget();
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
    const sourceNames = { 'sensor-wave': '센서 (파형)', sensor: '센서', phone: '휴대폰', auto: '자동', keyboard: 'A/D 키' };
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
    this.updatePhoneLive(rpm);
    // 판 도중에 휴대폰을 붙이거나 빠르게 재기를 해도 목표가 따라간다
    if (this.game && !this.balanceRun) this.game.settings.targetRpm = this.pedalTarget();
    this.updateTouchPanel();
    this.tickRaid();
    // 휴대폰을 세워 들었다: 가로로 돌릴 때까지 기다린다 (여럿이 하는 판은 연결만 돌린다)
    const waitTurn = !$('#rotate-hint').classList.contains('hidden');

    // 여럿이 하는 판은 모두 같은 순간에 시작한다: 세워 든 휴대폰도 소개·카운트다운 시계는 그대로 흐른다
    const sharedClock = this.game?.networked && ['intro', 'countdown'].includes(this.state);
    if (waitTurn && !sharedClock && ['intro', 'countdown', 'playing'].includes(this.state)) {
      if (this.state === 'playing' && this.game.variant.idle) {
        this.game.variant.idle();
        if (this.game.over) this.finishGame();
      }
    } else if (this.state === 'intro') {
      this.sceneTime += deltaSeconds;
      const introLeft = this.game.variant.introSeconds() - this.sceneTime;
      if (introLeft <= 0 || (skip && this.sceneTime > 0.3)) {
        // 여럿이 하는 판: 건너뛰어도 먼저 시작하지 않는다. 남은 소개 시간만큼 카운트다운이 길어진다
        if (this.game.networked && introLeft > 0) this.countdown += introLeft;
        this.show('countdown');
      }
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
      // 레이드는 쉬는 동안에도 흘러간다: 끝나면 판을 끝낸다
      if (this.game.variant.idle) {
        this.game.variant.idle();
        if (this.game.over) this.finishGame();
      }
    } else if (this.state === 'title' && actions.confirm) {
      this.openLogin();
    } else if (this.state === 'result' && actions.confirm) {
      if (this.isRaidMode() || this.towerStart) this.openLobby();
      else this.startCountdown();
    } else if (this.state === 'lobby') {
      this.lobbyTimer -= deltaSeconds;
      if (this.lobbyTimer <= 0) {
        this.lobbyTimer = 0.25;
        this.renderLobby();
      }
    }

    this.renderer.advance(deltaSeconds, rpm);
    const inGame = ['intro', 'countdown', 'playing', 'paused', 'finish'].includes(this.state);
    let overlay = null;
    if (this.state === 'intro') {
      overlay = { scene: (painter, screen) => this.game.variant.drawIntro(painter, screen, this.sceneTime) };
    } else if (this.state === 'finish') {
      overlay = { scene: (painter, screen) => this.game.variant.drawFinish(painter, screen, this.sceneTime) };
    } else if (this.state === 'countdown') {
      // quietCountdown: 숫자만 (설명 글 없이)
      overlay = this.game.variant.quietCountdown
        ? { big: String(Math.ceil(this.countdown)), lines: this.countdown > COUNTDOWN_SECONDS ? ['다 같이 시작해요'] : [] }
        : { big: String(Math.ceil(this.countdown)), title: this.game.variant.constructor.title, lines: [...this.game.variant.constructor.howTo, '페달을 밟으며 준비하세요!'] };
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
    if (this.game.settings.raid || this.game.networked) return; // 레이드는 팀이 기다려 주지 않는다: 안 밟으면 피해만 없다
    this.idleSeconds = rpm < 3 ? this.idleSeconds + deltaSeconds : 0;
    if (this.settings.autoPauseSeconds > 0 && this.idleSeconds >= this.settings.autoPauseSeconds) this.setPaused(true, 'idle');
  },
};

App.init();
