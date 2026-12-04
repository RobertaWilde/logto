import { DomainStatus, Domains, TenantRoutes } from '@logto/schemas';
import { Tenants } from '@logto/schemas/models';
import type { Nullable } from '@silverhand/essentials';
import type { CommonQueryMethods } from '@silverhand/slonik';
import { sql } from '@silverhand/slonik';

import { convertToIdentifiers, manyRows } from '#src/utils/sql.js';

const routes = convertToIdentifiers(TenantRoutes);
const domains = convertToIdentifiers(Domains);
const tenantTable = sql.identifier([Tenants.tableName]);
const tenantId = sql.identifier([Tenants.tableName, Tenants.rawKeys.id]);
const tenantIsSuspended = sql.identifier([Tenants.tableName, Tenants.rawKeys.isSuspended]);

export type TenantRouteRecord = {
  identifier: string;
  identifierType: string;
  tenantId: string;
  priority: number;
  sourceDomain: Nullable<string>;
  isSuspended: boolean;
  /** Present only when a source domain was supplied. */
  domainMatch: Nullable<boolean>;
};

/**
 * Read every routing candidate for a normalized identifier with one index seek.
 *
 * `domainMatch` is evaluated per candidate instead of pre-filtering by domain: the required
 * index is keyed by identifier first, and a source domain can either be an exact route entry
 * or an active custom domain owned by the candidate tenant.
 */
export const createTenantRoutingQueries = (pool: CommonQueryMethods) => {
  const findTenantRouteCandidates = async (
    identifier: string,
    sourceDomain?: string
  ): Promise<readonly TenantRouteRecord[]> => {
    const domain = sourceDomain;

    return manyRows(
      pool.query<TenantRouteRecord>(sql`
        select
          ${routes.fields.identifier},
          ${routes.fields.identifierType} as ${sql.identifier(['identifierType'])},
          ${routes.fields.tenantId} as ${sql.identifier(['tenantId'])},
          ${routes.fields.priority},
          ${routes.fields.sourceDomain} as ${sql.identifier(['sourceDomain'])},
          ${tenantIsSuspended} as ${sql.identifier(['isSuspended'])},
          case
            when ${domain ?? null}::text is null then null
            else (
              ${routes.fields.sourceDomain} = ${domain ?? null}
              or exists (
                select 1
                from ${domains.table}
                where ${domains.fields.tenantId} = ${routes.fields.tenantId}
                  and ${domains.fields.domain} = ${domain ?? null}
                  and ${domains.fields.status} = ${DomainStatus.Active}
              )
            )
          end as ${sql.identifier(['domainMatch'])}
        from ${routes.table}
        join ${tenantTable}
          on ${tenantId} = ${routes.fields.tenantId}
        where ${routes.fields.identifier} = ${identifier}
        order by
          ${routes.fields.priority} desc,
          ${routes.fields.tenantId} asc,
          ${routes.fields.sourceDomain} asc nulls last
      `)
    );
  };

  return { findTenantRouteCandidates };
};
