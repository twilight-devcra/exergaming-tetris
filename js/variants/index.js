import { RaceSupply } from './v3r-race.js';
import { RaidVariant } from './v6-raid.js';
import { BridgeGame } from '../bridge/bridge-game.js';

// 고를 수 있는 모드: 레이스(V3r), 레이드(V6e), 다리(협동 한 보드, 시험판). V3·V3c 는 앞의 둘의 바탕 규칙(블록 공급, 컨베이어)으로만 남는다.
// 다리는 Variant 가 아니라 판 전체(BridgeGame)를 따로 돌린다 (createGame).
export const VARIANTS = [RaceSupply, RaidVariant, BridgeGame];
export const variantById = (id) => VARIANTS.find((variant) => variant.id === id) || VARIANTS[0];
