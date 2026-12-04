import { createMockUtils, pickDefault } from '@logto/shared/esm';

import { resetDevFeaturesEnabled, setDevFeaturesEnabled } from '#src/test-utils/dev-features.js';
import { createRequester } from '#src/utils/test-utils.js';

const { jest } = import.meta;
const { mockEsm } = createMockUtils(jest);

const resolveTenantRoute = jest.fn();

mockEsm('#src/libraries/tenant-routing.js', () => ({
  createTenantRoutingLibrary: jest.fn(() => ({ resolveTenantRoute })),
}));

const tenantRoutingRoutes = await pickDefault(import('./tenant-routing.js'));

const requester = createRequester({ anonymousRoutes: tenantRoutingRoutes });

const resolvedRoute = {
  decision: 'routed',
  reason: 'source_domain_match',
  identifier: 'user@example.com',
  sourceDomain: 'auth.example.com',
  tenantId: 'tenant-a',
  tenantEndpoint: 'https://tenant-a.example.com',
  matchedBy: 'route_source_domain',
  candidates: [
    {
      tenantId: 'tenant-a',
      priority: 10,
      sourceDomain: 'auth.example.com',
      identifierType: 'email',
      isSuspended: false,
      matchedBy: 'route_source_domain',
    },
  ],
};

describe('tenant routing routes', () => {
  afterEach(() => {
    jest.clearAllMocks();
    resetDevFeaturesEnabled();
  });

  it('returns an explainable route result', async () => {
    resolveTenantRoute.mockResolvedValueOnce(resolvedRoute);

    const response = await requester
      .post('/tenant-routing/resolve')
      .send({ identifier: 'USER@EXAMPLE.COM', sourceDomain: 'auth.example.com' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject(resolvedRoute);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(resolveTenantRoute).toHaveBeenCalledWith('USER@EXAMPLE.COM', 'auth.example.com');
  });

  it.each([
    ['ambiguous', 409],
    ['suspended', 403],
    ['not_found', 404],
  ] as const)('maps a %s decision to %i', async (decision, status) => {
    resolveTenantRoute.mockResolvedValueOnce({
      decision,
      reason: decision === 'ambiguous' ? 'ambiguous_identifier' : decision,
      identifier: 'user@example.com',
      sourceDomain: null,
      candidates: [],
    });

    const response = await requester
      .post('/tenant-routing/resolve')
      .send({ identifier: 'user@example.com' });

    expect(response.status).toBe(status);
  });

  it('validates the identifier and source-domain input', async () => {
    const response = await requester.post('/tenant-routing/resolve').send({ identifier: '  ' });

    expect(response.status).toBe(400);
    expect(resolveTenantRoute).not.toHaveBeenCalled();
  });

  it('is absent when dev features are disabled', async () => {
    setDevFeaturesEnabled(false);
    const disabledRequester = createRequester({ anonymousRoutes: tenantRoutingRoutes });
    const response = await disabledRequester
      .post('/tenant-routing/resolve')
      .send({ identifier: 'user@example.com' });

    expect(response.status).toBe(404);
  });
});
