import { inRange } from './settings';

// The units have no power meter. Their power is estimated from what they do
// report: whether the after-heater is on (coil 32) and the fan speeds (HREG 3
// and 4). The after-heating output (HREG 49) is not the share of the heater's
// power: measured on a Pingvin XL, the heater drew the same at 1% and at 8%.

/** Rated power in W: the electric after-heater, and both fans together at full speed. */
export interface PowerRatings {
  heater: number;
  fans: number;
}

/**
 * Ratings by the values of the power_model setting, for models with an
 * electric after-heater. The heater is from Enervent's technical leaflets, the
 * fans ("electric power input of the fan drive at maximum flow rate") from the
 * product information under EU regulation 1254/2014. Models whose documents
 * disagree or lack a figure are left out; their owners enter the figures.
 * A heater can draw less than its rating: the Pingvin XL measured drew about
 * 350 W, against 800 W in the leaflet.
 */
export const MODEL_RATINGS: Record<string, PowerRatings> = {
  ltr3: { heater: 500, fans: 190 },
  pandion: { heater: 800, fans: 258 },
  pelican: { heater: 2000, fans: 275 },
  pingvin: { heater: 400, fans: 176 },
  pingvin_xl: { heater: 800, fans: 306 },
};

/** The min and max of the rating settings, as in driver.compose.json. */
export const HEATER_POWER_RANGE: [number, number] = [0, 10000];
export const FAN_POWER_RANGE: [number, number] = [0, 3000];

/**
 * How fan power follows fan speed. Enervent gives the power at full flow and
 * at 70% of it; on the models above that makes the exponent 1.9 to 2.4.
 */
const FAN_POWER_EXPONENT = 2.2;

/** Readings further apart than this are not counted as energy: nobody knows what the unit did meanwhile. */
const MAX_ENERGY_GAP_MS = 5 * 60 * 1000;

/** The ratings in the device settings, or undefined when both are 0 and nothing is to be estimated. */
export function powerRatings(heater: unknown, fans: unknown): PowerRatings | undefined {
  const ratings = {
    heater: inRange(heater, HEATER_POWER_RANGE) ?? 0,
    fans: inRange(fans, FAN_POWER_RANGE) ?? 0,
  };
  return ratings.heater > 0 || ratings.fans > 0 ? ratings : undefined;
}

/** The estimated power in W, from the after-heater being on or off and the fan speeds in percent. */
export function estimatePower(ratings: PowerRatings, heaterOn: boolean, supplyFan: number, extractFan: number): number {
  const fan = (percent: number) => (ratings.fans / 2) * (Math.min(100, Math.max(0, percent)) / 100) ** FAN_POWER_EXPONENT;
  return (heaterOn ? ratings.heater : 0) + fan(supplyFan) + fan(extractFan);
}

/** A power estimate and when it was made. */
export interface PowerSample {
  watts: number;
  at: number;
}

/** The energy in kWh between two estimates. */
export function energyBetween(from: PowerSample, to: PowerSample): number {
  const elapsed = to.at - from.at;
  if (elapsed <= 0 || elapsed > MAX_ENERGY_GAP_MS) return 0;
  return (((from.watts + to.watts) / 2) * elapsed) / 3.6e9;
}
