import { sql, type DatabasePool } from '@silverhand/slonik';

import type { AlterationScript } from '../lib/types/alteration.js';

const batchSize = 1000;

type UserCursor = {
  tenantId: string;
  userId: string;
};

type UserIdentifierRow = UserCursor & {
  primaryEmail: string | null;
  primaryPhone: string | null;
  username: string | null;
};

const insertMissingRoute = async (
  pool: DatabasePool,
  row: UserIdentifierRow,
  identifier: string,
  identifierType: 'email' | 'phone' | 'username'
) => {
  await pool.query(sql`
    insert into tenant_routes
      (id, tenant_id, identifier, identifier_type, user_id)
    select
      substring(replace(gen_random_uuid()::text, '-', '') from 1 for 21),
      ${row.tenantId},
      lower(trim(${identifier})),
      ${identifierType},
      ${row.userId}
    where not exists (
      select 1
      from tenant_routes
      where user_id = ${row.userId}
        and identifier_type = ${identifierType}
    )
  `);
};

/** Fill routing rows for users that existed before their trigger was installed. */
const backfillTenantRoutes = async (pool: DatabasePool) => {
  // eslint-disable-next-line @silverhand/fp/no-let -- keyset cursor advances between batches
  let cursor: UserCursor | undefined;

  // Fixed `(tenant_id, id)` order lets every batch resume after the last row seen.
  // eslint-disable-next-line no-constant-condition, @typescript-eslint/no-unnecessary-condition -- keyset pagination until the short batch
  while (true) {
    // eslint-disable-next-line no-await-in-loop -- each batch waits for the previous keyset
    const rows = await pool.any<UserIdentifierRow>(sql`
      select
        tenant_id as "tenantId",
        id as "userId",
        primary_email as "primaryEmail",
        primary_phone as "primaryPhone",
        username
      from users
      where tenant_id <> 'admin'
      ${
        cursor
          ? sql`
              and (tenant_id, id) > (${cursor.tenantId}, ${cursor.userId})
            `
          : sql``
      }
      order by tenant_id, id
      limit ${batchSize}
    `);

    for (const row of rows) {
      if (row.primaryEmail) {
        // eslint-disable-next-line no-await-in-loop -- inserts stay bounded per batch
        await insertMissingRoute(pool, row, row.primaryEmail, 'email');
      }

      if (row.primaryPhone) {
        // eslint-disable-next-line no-await-in-loop -- inserts stay bounded per batch
        await insertMissingRoute(pool, row, row.primaryPhone, 'phone');
      }

      if (row.username) {
        // eslint-disable-next-line no-await-in-loop -- inserts stay bounded per batch
        await insertMissingRoute(pool, row, row.username, 'username');
      }
    }

    const lastRow = rows.at(-1);
    if (!lastRow) {
      break;
    }

    // eslint-disable-next-line @silverhand/fp/no-mutation -- advance the keyset cursor
    cursor = { tenantId: lastRow.tenantId, userId: lastRow.userId };

    if (rows.length < batchSize) {
      break;
    }
  }

  const missing = await pool.oneFirst<string>(sql`
    select count(*)
    from users
    where tenant_id <> 'admin' and (
      primary_email is not null
      and not exists (
        select 1
        from tenant_routes
        where user_id = users.id
          and identifier_type = 'email'
      )
    ) or (
      primary_phone is not null
      and not exists (
        select 1
        from tenant_routes
        where user_id = users.id
          and identifier_type = 'phone'
      )
    ) or (
      username is not null
      and not exists (
        select 1
        from tenant_routes
        where user_id = users.id
          and identifier_type = 'username'
      )
    )
  `);

  if (Number(missing) > 0) {
    throw new Error(
      `${missing} user identifier rows are still missing tenant routes. Deploy again to retry.`
    );
  }
};

const alteration: AlterationScript = {
  beforeUp: async (pool) => {
    await backfillTenantRoutes(pool);
  },
  up: async () => {
    /** The backfill runs outside the alteration transaction in `beforeUp`. */
  },
  down: async () => {
    /** Backfilled rows are removed with the table in the preceding alteration. */
  },
};

export default alteration;
