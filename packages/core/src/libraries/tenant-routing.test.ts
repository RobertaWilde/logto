import type { TenantRouteRecord } from '../queries/tenant-routing.js';

import { createTenantRoutingLibrary } from './tenant-routing.js';

const { jest } = import.meta;

const createRoute = (overrides: Partial<TenantRouteRecord> = {}): TenantRouteRecord => ({
  identifier: 'user@example.com',
  identifierType: 'email',
  tenantId: 'tenant-a',
  priority: 0,
  sourceDomain: null,
  isSuspended: false,
  domainMatch: null,
  ...overrides,
});

const createLibrary = (routes: TenantRouteRecord[]) => {
  const findTenantRouteCandidates = jest.fn(async () => routes);

  return {
    findTenantRouteCandidates,
    ...createTenantRoutingLibrary({ findTenantRouteCandidates }),
  };
};

describe('tenant routing', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('rejects an identifier that matches multiple active tenants instead of picking one', async () => {
    const { resolveTenantRoute } = createLibrary([
      createRoute({ tenantId: 'tenant-a', priority: 10 }),
      createRoute({ tenantId: 'tenant-b', priority: 5 }),
      createRoute({ tenantId: 'tenant-c', priority: 1 }),
    ]);

    const result = await resolveTenantRoute('user@example.com');

    expect(result).toMatchObject({
      decision: 'ambiguous',
      reason: 'ambiguous_identifier',
      identifier: 'user@example.com',
      sourceDomain: null,
    });
    expect(result.candidates.map(({ tenantId }) => tenantId)).toEqual([
      'tenant-a',
      'tenant-b',
      'tenant-c',
    ]);
    expect(result).not.toHaveProperty('tenantId');
  });

  it('uses a source domain to narrow multiple tenants to one exact route', async () => {
    const { resolveTenantRoute } = createLibrary([
      createRoute({ tenantId: 'tenant-a', sourceDomain: 'auth.a.example', domainMatch: true }),
      createRoute({ tenantId: 'tenant-b', sourceDomain: 'auth.b.example', domainMatch: false }),
      createRoute({ tenantId: 'tenant-c', sourceDomain: 'auth.c.example', domainMatch: false }),
    ]);

    const result = await resolveTenantRoute('user@example.com', 'https://auth.a.example/login');

    expect(result).toMatchObject({
      decision: 'routed',
      reason: 'source_domain_match',
      tenantId: 'tenant-a',
      matchedBy: 'route_source_domain',
      sourceDomain: 'auth.a.example',
    });
  });

  it('matches an active custom domain owned by the candidate tenant', async () => {
    const { resolveTenantRoute } = createLibrary([
      createRoute({ tenantId: 'tenant-a', domainMatch: true }),
      createRoute({ tenantId: 'tenant-b', domainMatch: false }),
    ]);

    const result = await resolveTenantRoute('user@example.com', 'auth.a.example');

    expect(result).toMatchObject({
      decision: 'routed',
      reason: 'tenant_domain_match',
      tenantId: 'tenant-a',
      matchedBy: 'tenant_custom_domain',
    });
  });

  it('routes a unique identifier when the source domain is missing', async () => {
    const { resolveTenantRoute } = createLibrary([createRoute({ tenantId: 'tenant-a' })]);

    const result = await resolveTenantRoute('user@example.com');

    expect(result).toMatchObject({
      decision: 'routed',
      reason: 'unique_identifier',
      tenantId: 'tenant-a',
      matchedBy: 'identifier',
    });
  });

  it('returns not found when the source domain excludes every candidate', async () => {
    const { resolveTenantRoute } = createLibrary([
      createRoute({ tenantId: 'tenant-a', sourceDomain: 'auth.a.example', domainMatch: false }),
    ]);

    const result = await resolveTenantRoute('user@example.com', 'auth.b.example');

    expect(result).toMatchObject({
      decision: 'not_found',
      reason: 'source_domain_not_found',
      sourceDomain: 'auth.b.example',
      candidates: [],
    });
  });

  it('rejects a route whose only matching tenant is suspended', async () => {
    const { resolveTenantRoute } = createLibrary([
      createRoute({ tenantId: 'tenant-a', isSuspended: true }),
    ]);

    const result = await resolveTenantRoute('user@example.com');

    expect(result).toMatchObject({
      decision: 'suspended',
      reason: 'tenant_suspended',
    });
    expect(result).not.toHaveProperty('tenantId');
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({ tenantId: 'tenant-a', isSuspended: true });
  });

  it('ignores a suspended duplicate when exactly one active tenant remains', async () => {
    const { resolveTenantRoute } = createLibrary([
      createRoute({ tenantId: 'tenant-a' }),
      createRoute({ tenantId: 'tenant-b', isSuspended: true }),
    ]);

    const result = await resolveTenantRoute('user@example.com');

    expect(result).toMatchObject({
      decision: 'routed',
      tenantId: 'tenant-a',
    });
    expect(result.candidates).toHaveLength(2);
  });

  it('normalizes identifier case and source-domain host casing', async () => {
    const { findTenantRouteCandidates, resolveTenantRoute } = createLibrary([
      createRoute({
        tenantId: 'tenant-a',
        sourceDomain: 'auth.example.com',
        domainMatch: true,
      }),
    ]);

    const result = await resolveTenantRoute(
      '  USER@EXAMPLE.COM  ',
      'HTTPS://AUTH.EXAMPLE.COM:8443'
    );

    expect(findTenantRouteCandidates).toHaveBeenCalledWith('user@example.com', 'auth.example.com');
    expect(result).toMatchObject({
      decision: 'routed',
      identifier: 'user@example.com',
      sourceDomain: 'auth.example.com',
    });
  });

  it('does not treat two route rows of the same tenant as two tenants', async () => {
    const { resolveTenantRoute } = createLibrary([
      createRoute({ tenantId: 'tenant-a', priority: 10, sourceDomain: 'auth.example.com' }),
      createRoute({ tenantId: 'tenant-a', priority: 0 }),
    ]);

    const result = await resolveTenantRoute('user@example.com', 'auth.example.com');

    expect(result).toMatchObject({
      decision: 'routed',
      tenantId: 'tenant-a',
      reason: 'source_domain_match',
      matchedBy: 'route_source_domain',
    });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({ priority: 10 });
  });

  it('does not use priority to resolve a multi-tenant ambiguity', async () => {
    const { resolveTenantRoute } = createLibrary([
      createRoute({ tenantId: 'tenant-a', priority: 100 }),
      createRoute({ tenantId: 'tenant-b', priority: 1 }),
    ]);

    const result = await resolveTenantRoute('user@example.com');

    expect(result.decision).toBe('ambiguous');
    expect(result.candidates.map(({ priority }) => priority)).toEqual([100, 1]);
  });
});
