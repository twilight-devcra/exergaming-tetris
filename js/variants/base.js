// 변형 규칙의 기본값. 각 변형은 이것을 상속해 필요한 것만 바꾼다.
// game: js/game.js 의 Game. 화면 그리기는 draw* (painter = js/draw.js)
export class Variant {
  constructor(game) {
    this.game = game;
  }

  update(deltaSeconds) {}                  // eslint-disable-line no-unused-vars
  level() { return this.game.timeLevel; }  // 지금 레벨 (낙하 속도와 줄 점수)
  gravityMultiplier() { return 1; }        // 낙하 속도 배율
  pointsMultiplier() { return 1; }         // 줄 점수 배율
  boardFrozen() { return false; }          // true 면 블록 조작과 낙하가 멈춘다
  takePiece() { return true; }             // 새 블록을 내보내도 되는가 (true 면 하나를 쓴 것으로 본다)
  helper(index) {}                         // eslint-disable-line no-unused-vars
  onEvent(event) {}                        // eslint-disable-line no-unused-vars

  // 화면: 오른쪽 아래 패널, 보드 위 덮개, 보드 테두리 색
  drawPanel(painter, rect) {}              // eslint-disable-line no-unused-vars
  drawBoardOverlay(painter, rect) {}       // eslint-disable-line no-unused-vars
  frameWarmth() { return 0; }              // 0 = 평소, 1 = 위험 (테두리가 붉어진다)
  statusText() { return ''; }              // 보드 아래 한 줄 안내
  topStripCells() { return 0; }            // 보드 위에 띠가 필요하면 그 높이 (칸)
  drawTopStrip(painter, strip, board) {}   // eslint-disable-line no-unused-vars
}

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const approach = (current, target, deltaSeconds, seconds) =>
  current + (target - current) * (1 - Math.exp(-deltaSeconds / seconds));
