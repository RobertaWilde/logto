import { assert } from '@silverhand/essentials';
import { createInterceptorsPreset, createPool, sql, type DatabasePool } from '@silverhand/slonik';

import { createReservedUsernamesQueries } from './reserved-usernames.js';

const databaseUrl = process.env.RESERVED_USERNAME_TEST_DB_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const setupSchema = sql`
  create table if not exists tenants (
    id varchar(64) primary key,
    db_user varchar(128) not null
  );
  insert into tenants (id, db_user)
  values ('default', current_user)
  on conflict (id) do nothing;

  create or replace function set_tenant_id() returns trigger as $$ begin
    if new.tenant_id is not null then return new; end if;
    select tenants.id into new.tenant_id from tenants where tenants.db_user = current_user;
    return new;
  end; $$ language plpgsql;

  create or replace function set_updated_at() returns trigger as $$ begin
    new.updated_at = now();
    return new;
  end; $$ language plpgsql;

  create table if not exists reserved_usernames (
    tenant_id varchar(64) not null references tenants (id) on update cascade on delete cascade,
    id varchar(21) not null,
    name varchar(128) not null,
    source varchar(32) not null default 'system',
    domain varchar(256) not null default '*',
    created_at timestamptz not null default(now()),
    updated_at timestamptz not null default(now()),
    primary key (id),
    constraint reserved_usernames__source check (source in ('system', 'custom')),
    constraint reserved_usernames__tenant_name_domain unique (tenant_id, name, domain)
  );

  create trigger set_tenant_id_reserved_usernames
    before insert on reserved_usernames
    for each row execute procedure set_tenant_id();

  create trigger set_updated_at_reserved_usernames
    before update on reserved_usernames
    for each row execute procedure set_updated_at();

  create or replace function reserved_usernames__normalize_keys() returns trigger as
  $$ begin
    new.name = lower(trim(new.name));
    new.domain = lower(trim(new.domain));
    return new;
  end; $$ language plpgsql;

  drop trigger if exists reserved_usernames__normalize_keys on reserved_usernames;
  create trigger reserved_usernames__normalize_keys
    before insert or update of name, domain on reserved_usernames
    for each row execute procedure reserved_usernames__normalize_keys();
`;

describeWithDatabase('reserved usernames queries', () => {
  // eslint-disable-next-line @silverhand/fp/no-let -- Jest lifecycle initializes the shared pool
  let pool: DatabasePool;

  beforeAll(async () => {
    assert(databaseUrl, new Error('RESERVED_USERNAME_TEST_DB_URL is required'));
    // eslint-disable-next-line @silverhand/fp/no-mutation -- the shared pool is assigned once by the Jest beforeAll lifecycle
    pool = await createPool(databaseUrl, { interceptors: createInterceptorsPreset() });
    await pool.query(setupSchema);
    await pool.query(sql`delete from reserved_usernames where id like 'test-%'`);
  }, 120_000);

  afterAll(async () => {
    await pool.query(sql`drop table if exists reserved_usernames`);
    await pool.query(sql`drop function if exists reserved_usernames__normalize_keys`);
    await pool.end();
  }, 120_000);

  it('inserts rows and folds case on write', async () => {
    const { insertReservedUsername, findReservedUsernameByName } =
      createReservedUsernamesQueries(pool);

    await insertReservedUsername({
      id: 'test-case-1',
      name: 'MixedCase',
      source: 'custom',
      domain: '*',
    });

    const row = await findReservedUsernameByName('mixedcase');
    expect(row).toMatchObject({
      id: 'test-case-1',
      name: 'mixedcase',
      source: 'custom',
      domain: '*',
    });

    // Lookup by an uppercase variant folds the query parameter too.
    expect(await findReservedUsernameByName('MIXEDCASE')).toMatchObject({ name: 'mixedcase' });
  });

  it('lists all rows for the set-index build', async () => {
    const { insertReservedUsername, findAllReservedUsernames } =
      createReservedUsernamesQueries(pool);

    await insertReservedUsername({
      id: 'test-list-1',
      name: 'alpha',
      source: 'system',
      domain: '*',
    });
    await insertReservedUsername({
      id: 'test-list-2',
      name: 'beta',
      source: 'custom',
      domain: 'example.com',
    });

    const rows = await findAllReservedUsernames();
    const names = rows.map(({ name }) => name);
    expect(names).toContain('mixedcase');
    expect(names).toContain('alpha');
    expect(names).toContain('beta');
  });

  it('deletes a reservation by name and reports whether a row was removed', async () => {
    const { insertReservedUsername, deleteReservedUsernameByName, findReservedUsernameByName } =
      createReservedUsernamesQueries(pool);

    await insertReservedUsername({
      id: 'test-delete-1',
      name: 'ToDelete',
      source: 'custom',
      domain: '*',
    });
    expect(await findReservedUsernameByName('todelete')).toBeDefined();

    await expect(deleteReservedUsernameByName('TODELETE')).resolves.toBe(true);
    expect(await findReservedUsernameByName('todelete')).toBeUndefined();
    await expect(deleteReservedUsernameByName('todelete')).resolves.toBe(false);
  });
});
