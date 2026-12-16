import { afterEach, test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  cleanupDevices, delay, edaUnit, mdUnit, readJson, startDevice,
} from './device-harness';
import {
  FAN_POWER_RANGE, HEATER_POWER_RANGE, MODEL_FAN_POWER, energyBetween, estimatePower, powerRatings,
} from '../lib/power';

afterEach(cleanupDevices);

const RATINGS = { heater: 800, fans: 306 };

test('power is the heater while it is on, plus the fans', () => {
  assert.equal(estimatePower(RATINGS, false, 0, 0), 0);
  assert.equal(estimatePower(RATINGS, false, 100, 100), 306);
  assert.equal(estimatePower(RATINGS, true, 100, 100), 1106);
  assert.equal(Math.round(estimatePower(RATINGS, false, 70, 70)), 140); // Enervent: 0.36 W/(m³/h) at 364 m³/h = 131 W
});

test('energy is counted between estimates, but not across a gap', () => {
  assert.equal(energyBetween({ watts: 100, at: 0 }, { watts: 200, at: 60_000 }), 0.0025);
  assert.equal(energyBetween({ watts: 100, at: 0 }, { watts: 100, at: 600_000 }), 0);
  assert.equal(energyBetween({ watts: 100, at: 60_000 }, { watts: 100, at: 0 }), 0);
});

test('no ratings, no estimate', async () => {
  assert.equal(powerRatings(0, 0), undefined);
  assert.equal(powerRatings(undefined, undefined), undefined);
  assert.deepEqual(powerRatings(0, 306), { heater: 0, fans: 306 });
  for (const [driver, unit] of [['eWind', mdUnit()], ['eda', edaUnit()]] as const) {
    const device = await startDevice(driver, unit);
    assert.equal(device.hasCapability('measure_power'), false, driver);
    assert.equal(device.hasCapability('meter_power'), false, driver);
  }
});

test('a unit with ratings shows power and adds up energy across restarts', async (t) => {
  const unit = mdUnit({ 3: 55, 4: 67, 49: 103 }, { 32: true });
  const device = await startDevice('eWind', unit, {
    settings: { heater_power: 800, fan_power: 306 }, capabilities: ['measure_power', 'meter_power'], values: { meter_power: 12.5 },
  });
  assert.equal(device.getCapabilityValue('measure_power'), Math.round(estimatePower(RATINGS, true, 55, 67)));
  assert.equal(device.getCapabilityValue('meter_power'), 12.5);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 60_000);
  await device.pollDevice();
  const added = device.getCapabilityValue('meter_power') as number - 12.5;
  assert.ok(added > 0.015 && added < 0.0152, `added ${added} kWh`);
});

test('a stopped unit uses nothing, whatever its fan registers hold', async () => {
  const device = await startDevice('eWind', mdUnit({ 44: 8 }), { settings: { heater_power: 800, fan_power: 306 } });
  assert.equal(device.getCapabilityValue('measure_power'), 0);
});

test('picking a model fills in the fans only and starts the estimate; zeros stop it', async () => {
  const device = await startDevice('eWind', mdUnit());
  const save = async (changed: Record<string, unknown>) => {
    const newSettings = { ...device.settings, ...changed };
    await device.onSettings({ newSettings, changedKeys: Object.keys(changed) });
    Object.assign(device.settings, changed); // Homey stores them once onSettings has returned.
    await delay(700);
  };
  await save({ power_model: 'pingvin_xl' });
  assert.equal(device.settings.heater_power, 0);
  assert.equal(device.settings.fan_power, 306);
  assert.ok(device.getCapabilityValue('measure_power') as number > 0);
  await save({ heater_power: 350 });
  await save({ power_model: 'pandion' });
  assert.equal(device.settings.heater_power, 350);
  assert.equal(device.settings.fan_power, 258);
  await save({ power_model: 'pingvin', fan_power: 160 });
  assert.equal(device.settings.fan_power, 160);
  await save({ heater_power: 0, fan_power: 0 });
  assert.equal(device.hasCapability('measure_power'), false);
  assert.equal(device.hasCapability('meter_power'), false);
});

test('the model setting offers every model with a fan figure, within the ranges of the settings', () => {
  for (const driver of ['eWind', 'eAir']) {
    const settings = readJson(`drivers/${driver}/driver.compose.json`).settings.flatMap((group: any) => group.children);
    const setting = (id: string) => settings.find((item: any) => item.id === id);
    const models = setting('power_model').values.map((value: any) => value.id).filter((id: string) => id !== 'other');
    assert.deepEqual(models.sort(), Object.keys(MODEL_FAN_POWER).sort(), driver);
    assert.deepEqual([setting('heater_power').min, setting('heater_power').max], HEATER_POWER_RANGE, driver);
    assert.deepEqual([setting('fan_power').min, setting('fan_power').max], FAN_POWER_RANGE, driver);
  }
});
