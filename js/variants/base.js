// 변형 규칙의 기본값. 각 변형은 이것을 상속해 필요한 것만 바꾼다.
// game: js/game.js 의 Game. 화면 그리기는 draw* (painter = js/draw.js)
export class Variant {
  constructor(game) {
    this.game = game;
  }

  update(deltaSeconds) {}                  // eslint-disable-line no-unused-vars
  level() { return 1; }                    // 지금 레벨 (낙하 속도와 줄 점수)
  usesLevel() { return false; }            // true 면 화면에 레벨을 보인다
  boardFrozen() { return false; }          // true 면 블록 조작과 낙하가 멈춘다
  takePiece() { return true; }             // 새 블록을 내보내도 되는가 (true 면 하나를 쓴 것으로 본다)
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
  // 화면 양옆을 통째로 그리고 싶으면 true 를 돌려준다 (그러면 왼쪽·오른쪽 패널, 알림 피드를 그리지 않는다)
  // layout: { board, strip, leftX, rightX, sideWidth, width, height }
  drawHud(painter, layout) { return false; } // eslint-disable-line no-unused-vars
  // 배경을 직접 그리면 true (그러면 기본 바닥 격자를 그리지 않는다). scene: { width, height, distance, rpm }
  drawBackdrop(painter, scene) { return false; } // eslint-disable-line no-unused-vars
  // 보드 둘레(받침과 모서리 꺾쇠 자리)를 직접 그리면 true. 보드와 함께 흔들린다. frame: { warmth, danger, pulse }
  drawBoardFrame(painter, board, frame) { return false; } // eslint-disable-line no-unused-vars
}

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const approach = (current, target, deltaSeconds, seconds) =>
  current + (target - current) * (1 - Math.exp(-deltaSeconds / seconds));
