import assert from 'node:assert/strict';
import { dbStore } from '../src/server/dynamodbStore.ts';
import { seedDatabaseIfEmpty } from '../src/server/seed.ts';
import type { AllocationEntity, DonationEntity, DonorEntity, InventoryEntity } from '../src/types/reliefroute.ts';

async function run() {
  await seedDatabaseIfEmpty();

  // Verify seeded counts
  const shelters = dbStore.queryByEntityType('SHELTER');
  const cps = dbStore.queryByEntityType('COLLECTION_POINT');
  const donors = dbStore.queryByEntityType<DonorEntity>('DONOR');
  const volunteers = dbStore.queryByEntityType('VOLUNTEER');
  const cpBlankets = dbStore
    .queryByEntityType<InventoryEntity>('INVENTORY')
    .filter((i) => i.ownerType === 'COLLECTION_POINT' && i.category === 'Blankets')
    .reduce((sum, i) => sum + i.availableStock, 0);

  assert.equal(shelters.length, 6, '5 approved + 1 pending shelter seeded');
  assert.equal(cps.length, 3, '3 collection points seeded');
  assert.equal(donors.length, 10, '10 donors seeded');
  assert.equal(volunteers.length, 8, '8 volunteers seeded');
  assert.equal(cpBlankets, 100, '100 blankets seeded across 3 collection points');

  // Verify conditional write prevents duplicate lock creation (simulating two volunteers claiming same allocation)
  const lockKey = 'LOCK#ALLOC#TEST-ATOMIC-1';
  await dbStore.putItem(
    {
      PK: lockKey,
      SK: 'RESERVATION',
      entityType: 'ALLOCATION_LOCK',
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    { conditionMustNotExist: true }
  );

  let conflictCaught = false;
  try {
    await dbStore.putItem(
      {
        PK: lockKey,
        SK: 'RESERVATION',
        entityType: 'ALLOCATION_LOCK',
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { conditionMustNotExist: true }
    );
  } catch (err) {
    conflictCaught = (err as Error).message.includes('ConditionalCheckFailedException');
  }
  assert.equal(conflictCaught, true, 'Duplicate volunteer reservation must fail conditionally');

  // Clean up test lock
  await dbStore.transactWrite([{ type: 'delete', PK: lockKey, SK: 'RESERVATION' }]);

  // Verify seeded open allocation exists for volunteers
  const openAllocs = dbStore
    .queryByEntityType<AllocationEntity>('ALLOCATION')
    .filter((a) => a.status === 'approved');
  assert.ok(openAllocs.length >= 1, 'At least 1 approved allocation ready for volunteer claim');

  const donations = dbStore.queryByEntityType<DonationEntity>('DONATION');
  assert.ok(donations.length >= 6, 'Seeded donations exist');

  console.log('ALL CLOSED-LOOP DYNAMODB & SEED ASSERTIONS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
