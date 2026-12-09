// 변형 규칙의 기본값. 각 변형은 이것을 상속해 필요한 것만 바꾼다.
// game: js/game.js 의 Game. 화면 그리기는 draw* (painter = js/draw.js)
export class Variant {
  constructor(game) {
    this.game = game;
  }

  update(deltaSeconds) {}                  // eslint-disable-line no-unused-vars
  level() { return this.game.timeLevel; }  // 지금 레벨 (낙하 속도와 줄 점수)
  usesLevel() { return true; }             // false 면 화면에 레벨을 보이지 않는다
  gravityMultiplier() { return 1; }        // 낙하 속도 배율
  pointsMultiplier() { return 1; }         // 줄 점수 배율
  boardFrozen() { return false; }          // true 면 블록 조작과 낙하가 멈춘다
  takePiece() { return true; }             // 새 블록을 내보내도 되는가 (true 면 하나를 쓴 것으로 본다)
  helper(index) {}                         // eslint-disable-line no-unused-vars
  onEvent(event) {}                        // eslint-disable-line no-unused-vars

  // 화면: 오른쪽 아래 패널, 보드 위 덮개, 보드 테두리 색
  drawPanel(painter, rect) {}              // eslint-disable-line no-unused-vars
  drawBoardOverlay(painter, rect) {}       // eslint-disable-line no-unused-vars
  drawBoardSurround(painter, board) {}     // eslint-disable-line no-unused-vars -- 보드 바깥 둘레 (흔들림 없이, 패널 다음에)
  frameWarmth() { return 0; }              // 0 = 평소, 1 = 위험 (테두리가 붉어진다)
  statusText() { return ''; }              // 보드 아래 한 줄 안내
  headline() { return null; }              // 왼쪽 큰 숫자를 점수 대신 다른 것으로: { label, value, unit }
  rankValue() { return this.game.engine.score; } // 개인 최고와 비교하는 값
  remainingSeconds() { return Math.max(0, this.game.settings.maxSeconds - this.game.elapsed); } // 왼쪽 '남음' 표시
  summaryExtras() { return {}; }           // 판 기록에 덧붙이거나 바꿀 값 (score 를 바꾸면 순위도 그 값으로)
  topStripCells() { return 0; }            // 보드 위에 띠가 필요하면 그 높이 (칸)
  drawTopStrip(painter, strip, board) {}   // eslint-disable-line no-unused-vars
}

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const approach = (current, target, deltaSeconds, seconds) =>
  current + (target - current) * (1 - Math.exp(-deltaSeconds / seconds));
