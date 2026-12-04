import { z } from 'zod';

import { EnvSet } from '#src/env-set/index.js';
import RequestError from '#src/errors/RequestError/index.js';
import { createTenantRoutingLibrary } from '#src/libraries/tenant-routing.js';
import koaGuard from '#src/middleware/koa-guard.js';
import { createTenantRoutingQueries } from '#src/queries/tenant-routing.js';

import type { AnonymousRouter, RouterInitArgs } from './types.js';

const identifierGuard = z.string().trim().min(1).max(384);
const sourceDomainGuard = z.string().trim().min(1).max(256);

const routeCandidateGuard = z.object({
  tenantId: z.string(),
  priority: z.number().int(),
  sourceDomain: z.string().nullable(),
  identifierType: z.string(),
  isSuspended: z.boolean(),
  matchedBy: z.enum([
    'route_source_domain',
    'tenant_custom_domain',
    'tenant_default_domain',
    'identifier',
  ]),
});

const baseResolution = {
  identifier: z.string(),
  sourceDomain: z.string().nullable(),
  candidates: routeCandidateGuard.array(),
};

const resolvedRouteGuard = z.object({
  decision: z.literal('routed'),
  reason: z.enum(['unique_identifier', 'source_domain_match', 'tenant_domain_match']),
  ...baseResolution,
  tenantId: z.string(),
  tenantEndpoint: z.string().url(),
  matchedBy: routeCandidateGuard.shape.matchedBy,
});

/**
 * Resolve a sign-in identifier to a tenant by looking across the routing directory through the
 * shared pool. This cannot be a tenant-scoped query: the whole point is discovering candidates
 * that live in different tenants.
 */
const resolveTenantRoute = async (identifier: string, sourceDomain?: string) => {
  const pool = await EnvSet.sharedPool;
  const { resolveTenantRoute: resolve } = createTenantRoutingLibrary(
    createTenantRoutingQueries(pool)
  );

  return resolve(identifier, sourceDomain);
};

export default function tenantRoutingRoutes<T extends AnonymousRouter>(
  ...[router]: RouterInitArgs<T>
) {
  // Tenant routing is an in-development API surface. Keep the whole route out of the public
  // surface until the tenant routing feature is ready to ship.
  if (!EnvSet.values.isDevFeaturesEnabled) {
    return;
  }

  router.post(
    '/tenant-routing/resolve',
    koaGuard({
      body: z.object({
        identifier: identifierGuard,
        sourceDomain: sourceDomainGuard.optional(),
      }),
      response: resolvedRouteGuard,
      status: [200, 403, 404, 409],
    }),
    async (ctx, next) => {
      const { identifier, sourceDomain } = ctx.guard.body;
      const resolution = await resolveTenantRoute(identifier, sourceDomain);

      ctx.set('Cache-Control', 'no-store');

      if (resolution.decision === 'routed') {
        ctx.status = 200;
        ctx.body = resolution;

        return next();
      }

      if (resolution.decision === 'ambiguous') {
        throw new RequestError(
          {
            code: 'request.invalid_input',
            status: 409,
            details:
              'Multiple active tenants match this identifier. Add a source domain that uniquely selects one tenant.',
          },
          resolution
        );
      }

      if (resolution.decision === 'suspended') {
        throw new RequestError({ code: 'subscription.tenant_suspended', status: 403 }, resolution);
      }

      throw new RequestError({ code: 'entity.not_found', status: 404 }, resolution);
    }
  );
}
