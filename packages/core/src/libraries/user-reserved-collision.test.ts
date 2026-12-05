import { defaultTenantId } from '@logto/schemas';

import { MockQueries } from '#src/test-utils/tenant.js';

import { createUserLibrary } from './user.js';

const { jest } = import.meta;

describe('checkIdentifierCollision reserved-name wiring', () => {
  it('rejects a reserved case variant through the shared registration collision check', async () => {
    const queries = new MockQueries();
    const userLibrary = createUserLibrary(defaultTenantId, queries);

    await expect(userLibrary.checkIdentifierCollision({ username: 'Admin' })).rejects.toMatchObject(
      { code: 'user.username_reserved', status: 422 }
    );
  });

  it('runs the existing uniqueness check for a non-reserved username', async () => {
    const hasUser = jest.fn(async () => false);
    const queries = new MockQueries({ users: { hasUser } });
    const userLibrary = createUserLibrary(defaultTenantId, queries);

    await expect(
      userLibrary.checkIdentifierCollision({ username: 'a_normal_user_123' })
    ).resolves.toBeUndefined();

    // Reserved check passes (built-in index, table empty on the mock pool); the existing
    // uniqueness predicate then runs with the tenant case-sensitivity flag.
    expect(hasUser).toHaveBeenCalledWith('a_normal_user_123', true, undefined);
  });
});
