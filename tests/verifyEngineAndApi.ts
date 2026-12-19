import assert from 'node:assert/strict';
import {
  computeAdaptiveAllocations,
  DEFAULT_COLD_SCORE_WEIGHTS,
} from '../src/server/allocationEngine.ts';
import type { ShelterAllocationInput } from '../src/types/reliefroute.ts';

function makeShelter(overrides: Partial<ShelterAllocationInput>): ShelterAllocationInput {
  return {
    shelterId: 'test',
    shelterName: 'Test Shelter',
    neighborhood: 'Central',
    residentsCount: 60,
    availableStock: 0,
    requiredStock: 60,
    verifiedShortage: 60,
    vulnerableCounts: { pregnantWomen: 2, seniors: 10, children: 10, disabilities: 4 },
    temperatureC: 3.0,
    feelsLikeC: 1.0,
    precipitationProb: 40,
    coldHoursNext12h: 6,
    weatherCondition: 'Cold',
    weatherSource: 'simulated',
    distanceKm: 4.0,
    estimatedMinutes: 30,
    ...overrides,
  };
}

// Test 1: Prompt Cold Score Example (30 blankets: Shelter A 2h vs Shelter B 9h)
const shelterA = makeShelter({
  shelterId: 'A',
  shelterName: 'Shelter A',
  verifiedShortage: 60,
  coldHoursNext12h: 2.5,
  estimatedMinutes: 30, // 0.5h transit -> 2.0h remaining cold exposure
});
const shelterB = makeShelter({
  shelterId: 'B',
  shelterName: 'Shelter B',
  verifiedShortage: 30,
  coldHoursNext12h: 9.5,
  estimatedMinutes: 30, // 0.5h transit -> 9.0h remaining cold exposure
});

const ex1 = computeAdaptiveAllocations(30, [shelterA, shelterB], DEFAULT_COLD_SCORE_WEIGHTS);
assert.equal(ex1.recommendations[0].shelterId, 'B', 'Shelter B should be prioritized first');
assert.equal(ex1.recommendations[0].recommendedQty, 30, 'Shelter B should receive all 30 blankets');
assert.equal(ex1.recommendations[0].coldPersonHoursPrevented, 270, 'Shelter B should prevent 270 cold person-hours');
assert.equal(ex1.recommendations[1].recommendedQty, 0, 'Shelter A should receive 0 when supply exhausted');

// Test 2: Adaptive Recalculation when a shelter receives stock from another source
const sA = makeShelter({ shelterId: 'sA', shelterName: 'A', verifiedShortage: 20, coldHoursNext12h: 4 });
const sB = makeShelter({ shelterId: 'sB', shelterName: 'B', verifiedShortage: 95, coldHoursNext12h: 9 });
const sC = makeShelter({ shelterId: 'sC', shelterName: 'C', verifiedShortage: 60, coldHoursNext12h: 7 });

const runBefore = computeAdaptiveAllocations(100, [sA, sB, sC]);
assert.equal(runBefore.totalAllocated, 100);
assert.equal(runBefore.recommendations[0].shelterId, 'sB');
assert.equal(runBefore.recommendations[0].recommendedQty, 95);
assert.equal(runBefore.recommendations[1].recommendedQty, 5);

// Now sB receives 50 blankets elsewhere -> shortage drops from 95 to 45
const sBUpdated = { ...sB, verifiedShortage: 45 };
const runAfter = computeAdaptiveAllocations(100, [sA, sBUpdated, sC]);
assert.equal(runAfter.recommendations[0].recommendedQty, 45, 'Never allocate beyond updated shortage');
assert.equal(runAfter.recommendations[1].recommendedQty, 55, 'Remaining 55 blankets shift to next priority shelter C');

console.log('ALL RELIEFROUTE ENGINE ASSERTIONS PASSED (2/2 suites)');
