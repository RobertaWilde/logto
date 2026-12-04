import { defaultTenantId } from '@logto/schemas';
import { assert } from '@silverhand/essentials';
import { createInterceptorsPreset, createPool, sql, type DatabasePool } from '@silverhand/slonik';

import { createTenantRoutingQueries } from './tenant-routing.js';

const databaseUrl = process.env.TENANT_ROUTING_TEST_DB_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const routeCount = 100_000;
const sampleCount = 500;

const percentile = (values: number[], percentileValue: number) => {
  const sorted = values.toSorted((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil((percentileValue / 100) * sorted.length) - 1);

  return sorted[index] ?? 0;
};

describeWithDatabase('tenant routing query performance', () => {
  // eslint-disable-next-line @silverhand/fp/no-let -- Jest lifecycle initializes the shared database pool
  let pool: DatabasePool;

  beforeAll(async () => {
    assert(databaseUrl, new Error('TENANT_ROUTING_TEST_DB_URL is required'));
    // eslint-disable-next-line @silverhand/fp/no-mutation -- assigned once by the Jest lifecycle
    pool = await createPool(databaseUrl, { interceptors: createInterceptorsPreset() });

    await pool.query(sql`
      insert into tenant_routes
        (id, tenant_id, identifier, identifier_type, priority)
      select
        'perf-' || n,
        ${defaultTenantId},
        'perf-' || n || '@example.com',
        'email',
        n % 10
      from generate_series(1, ${routeCount}) as n
      on conflict (id) do nothing
    `);
    await pool.query(sql`analyze tenant_routes`);
  }, 120_000);

  afterAll(async () => {
    await pool.query(sql`delete from tenant_routes where id like 'perf-%'`);
    await pool.end();
  }, 120_000);

  it('keeps the 100k-identifier routing lookup P99 under 2 ms', async () => {
    const { findTenantRouteCandidates } = createTenantRoutingQueries(pool);
    const samples: number[] = [];

    // Warm caches and the query builder before collecting samples.
    await findTenantRouteCandidates('perf-1@example.com');
    await findTenantRouteCandidates('perf-50000@example.com');

    // eslint-disable-next-line @silverhand/fp/no-let, @silverhand/fp/no-mutation -- measurement loop state
    for (let index = 0; index < sampleCount; index += 1) {
      const identifier = `perf-${((index * 193) % routeCount) + 1}@example.com`;
      const start = performance.now();
      // eslint-disable-next-line no-await-in-loop -- latency samples must be collected serially
      await findTenantRouteCandidates(identifier);
      // eslint-disable-next-line @silverhand/fp/no-mutating-methods -- collecting latency samples
      samples.push(performance.now() - start);
    }

    const p99 = percentile(samples, 99);

    expect(p99).toBeLessThanOrEqual(2);
  });

  it('seeks the required identifier-tenant-priority-source-domain index', async () => {
    const planLines = await pool.anyFirst<string>(sql`
      explain
      select identifier
      from tenant_routes
      where identifier = 'perf-50000@example.com'
    `);
    const plan = planLines.join('\n');

    expect(plan).toContain('tenant_routes__identifier_tenant_id_priority_source_domain');
  });
});
