import { PedalGravity } from './v1-gravity.js';
import { PowerMeter } from './v2-power.js';
import { PieceSupply } from './v3-supply.js';
import { ConveyorSupply } from './v3c-conveyor.js';
import { RaceSupply } from './v3r-race.js';
import { IntervalZones } from './v4-zones.js';
import { RideAndBuild } from './v5-ride-build.js';
import { RaidVariant } from './v6-raid.js';

export const VARIANTS = [PedalGravity, PowerMeter, PieceSupply, ConveyorSupply, RaceSupply, IntervalZones, RideAndBuild, RaidVariant];
export const variantById = (id) => VARIANTS.find((variant) => variant.id === id) || VARIANTS[0];
