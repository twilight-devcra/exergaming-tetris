// 시험용 봇 (tools/simulate.mjs, tools/raid-test.mjs): 레이드의 시뮬레이션 팀원과 같은 봇이다
globalThis.performance ??= { now: () => Date.now() };
export { Bot, bestPlacement } from '../js/raid/bot-player.js';
