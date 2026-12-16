// 키보드, 게임패드(핸들 컨트롤러), 화면 터치 버튼을 게임 동작으로 바꾼다. 컨트롤러 배치는 아직 정해지지 않아
// 표준 게임패드 배치를 가정한다 (두 컨트롤러 모두 받아들인다).
const KEYBOARD = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'softDrop',
  Space: 'hardDrop', ArrowUp: 'rotateCW', KeyX: 'rotateCW', KeyZ: 'rotateCCW', ControlLeft: 'rotateCCW',
  KeyC: 'hold', ShiftLeft: 'hold', ShiftRight: 'hold',
  Escape: 'pause', Enter: 'confirm',
};

// 표준 게임패드 버튼 번호
const GAMEPAD = {
  14: 'left', 15: 'right', 13: 'softDrop', 12: 'hardDrop',
  0: 'rotateCW', 1: 'rotateCCW', 2: 'hold', 3: 'hardDrop',
  9: 'pause', 8: 'confirm',
};

const EDGE_ACTIONS = ['hardDrop', 'rotateCW', 'rotateCCW', 'hold', 'pause', 'confirm'];

export class Controls {
  constructor() {
    this.keysHeld = new Set();
    this.keyEdges = new Set();
    this.gamepadHeld = new Set();
    this.touchHeld = new Set();   // 화면 터치 버튼 (main.js bindTouch)
    this.previousHeld = new Set();
    this.direction = 0;
    this.dasTimer = 0;
    this.arrTimer = 0;
    this.onRawKey = null; // (event) 게임 동작이 아닌 키 (페달 A/D, 시뮬레이터 등)
    window.addEventListener('keydown', (event) => {
      // 글자 칸(이름, 중계 주소)에 쓰는 중: 스페이스, X, Z, C, Enter 가 게임 동작이 되면 쓸 수가 없다
      const typing = event.target instanceof HTMLInputElement && event.target.type === 'text';
      const action = typing ? null : KEYBOARD[event.code];
      if (action) {
        event.preventDefault();
        if (!event.repeat) this.keyEdges.add(action);
        this.keysHeld.add(action);
      }
      if (this.onRawKey && !event.repeat) this.onRawKey(event);
    });
    window.addEventListener('keyup', (event) => {
      const action = KEYBOARD[event.code];
      if (action) this.keysHeld.delete(action);
    });
    window.addEventListener('blur', () => { this.keysHeld.clear(); this.touchHeld.clear(); });
  }

  // 터치 버튼: 누르면 키를 누른 것과 같다 (이동은 누르고 있으면 반복)
  touchDown(action) {
    this.keyEdges.add(action);
    this.touchHeld.add(action);
  }

  touchUp(action) { this.touchHeld.delete(action); }

  pollGamepads() {
    this.gamepadHeld = new Set();
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad) continue;
      pad.buttons.forEach((button, index) => {
        if (button.pressed && GAMEPAD[index]) this.gamepadHeld.add(GAMEPAD[index]);
      });
      const [axisX = 0, axisY = 0] = pad.axes;
      if (axisX < -0.5) this.gamepadHeld.add('left');
      if (axisX > 0.5) this.gamepadHeld.add('right');
      if (axisY > 0.5) this.gamepadHeld.add('softDrop');
    }
  }

  held(action) {
    return this.keysHeld.has(action) || this.gamepadHeld.has(action) || this.touchHeld.has(action);
  }

  // 한 프레임의 동작. 이동은 처음 한 칸, DAS 뒤 ARR 간격으로 반복
  poll(deltaSeconds) {
    this.pollGamepads();
    const nowHeld = new Set([...this.keysHeld, ...this.gamepadHeld, ...this.touchHeld]);
    const pressed = (action) => this.keyEdges.has(action) || (this.gamepadHeld.has(action) && !this.previousHeld.has(action));
    const edges = Object.fromEntries(EDGE_ACTIONS.map((action) => [action, pressed(action)]));
    // 왼쪽·오른쪽 키를 모두 누르고 있으면 나중에 누른 쪽
    const leftHeld = this.held('left');
    const rightHeld = this.held('right');
    let direction = 0;
    if (leftHeld && rightHeld) direction = pressed('right') ? 1 : pressed('left') ? -1 : this.direction || -1;
    else direction = leftHeld ? -1 : rightHeld ? 1 : 0;
    const leftTap = this.keyEdges.has('left') && !leftHeld;   // 한 프레임 사이에 눌렀다 뗀 경우
    const rightTap = this.keyEdges.has('right') && !rightHeld;

    let moveSteps = 0;
    if (direction !== this.direction) {
      this.direction = direction;
      this.dasTimer = 0;
      this.arrTimer = 0;
      moveSteps = direction;
    } else if (direction !== 0) {
      this.dasTimer += deltaSeconds;
      if (this.dasTimer >= Controls.DAS_SECONDS) {
        this.arrTimer += deltaSeconds;
        while (this.arrTimer >= Controls.ARR_SECONDS) {
          this.arrTimer -= Controls.ARR_SECONDS;
          moveSteps += direction;
        }
      }
    }
    if (!moveSteps && leftTap) moveSteps = -1;
    if (!moveSteps && rightTap) moveSteps = 1;

    this.previousHeld = nowHeld;
    this.keyEdges.clear();
    return {
      moveSteps,
      softDrop: this.held('softDrop'),
      hardDrop: edges.hardDrop,
      rotateCW: edges.rotateCW,
      rotateCCW: edges.rotateCCW,
      hold: edges.hold,
      pause: edges.pause,
      confirm: edges.confirm,
    };
  }
}

Controls.DAS_SECONDS = 0.17;
Controls.ARR_SECONDS = 0.05;
