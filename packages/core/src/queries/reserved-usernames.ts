import { ReservedUsernames, type ReservedUsername } from '@logto/schemas';
import type { CommonQueryMethods } from '@silverhand/slonik';
import { sql } from '@silverhand/slonik';

import { buildInsertIntoWithPool } from '#src/database/insert-into.js';
import { convertToIdentifiers, manyRows } from '#src/utils/sql.js';

const { table, fields } = convertToIdentifiers(ReservedUsernames);

/**
 * Data access for the `reserved_usernames` table (reserved name – source – effective domain).
 *
 * The table is small and fully loaded per generation so the hot conflict judgment runs against
 * an in-memory Set; the single-name lookup/delete paths use the plain `(tenant_id, name)` index
 * and compare the canonical case-folded `name` column (the normalize trigger lowercases writes).
 */
export const createReservedUsernamesQueries = (pool: CommonQueryMethods) => {
  const findAllReservedUsernames = async (): Promise<readonly ReservedUsername[]> =>
    manyRows(
      pool.query<ReservedUsername>(sql`
        select ${sql.join(Object.values(fields), sql`, `)}
        from ${table}
        order by ${fields.source} asc, ${fields.domain} asc, ${fields.name} asc
      `)
    );

  const findReservedUsernameByName = async (name: string): Promise<ReservedUsername | undefined> =>
    (await pool.maybeOne<ReservedUsername>(sql`
      select ${sql.join(Object.values(fields), sql`, `)}
      from ${table}
      where ${fields.name} = ${name.trim().toLowerCase()}
    `)) ?? undefined;

  const insertReservedUsername = buildInsertIntoWithPool(pool)(ReservedUsernames, {
    returning: true,
  });

  /** Delete a reservation by name (any case variant); returns whether a row was removed. */
  const deleteReservedUsernameByName = async (name: string): Promise<boolean> => {
    const { rowCount } = await pool.query(sql`
      delete from ${table}
      where ${fields.name} = ${name.trim().toLowerCase()}
    `);
    return rowCount > 0;
  };

  return {
    findAllReservedUsernames,
    findReservedUsernameByName,
    insertReservedUsername,
    deleteReservedUsernameByName,
  };
};
