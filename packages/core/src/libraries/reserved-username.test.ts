import { UsernameCandidateExhaustedError } from '@logto/core-kit';

import type Queries from '#src/tenants/Queries.js';

import { createReservedUsernameLibrary } from './reserved-username.js';

const { jest } = import.meta;

const createMockQueries = (
  overrides: {
    rows?: Array<{ name: string; source: string; domain: string }>;
    taken?: (username: string) => boolean;
    caseSensitive?: boolean;
  } = {}
) => {
  const rows = overrides.rows ?? [{ name: 'bot', source: 'custom', domain: '*' }];
  const findAllReservedUsernames = jest.fn(async () =>
    rows.map((row, index) => ({
      id: `row-${index}`,
      tenantId: 'default',
      createdAt: 0,
      updatedAt: 0,
      ...row,
    }))
  );
  const insertReservedUsername = jest.fn(async (data: Record<string, unknown>) => ({
    id: 'new-id',
    ...data,
  }));
  const deleteReservedUsernameByName = jest.fn(async () => true);
  const hasUser = jest.fn(async (username: string) => overrides.taken?.(username) ?? false);
  const getUsernameCaseSensitive = jest.fn(async () => overrides.caseSensitive ?? true);

  const queries = {
    reservedUsernames: {
      findAllReservedUsernames,
      insertReservedUsername,
      deleteReservedUsernameByName,
    },
    users: { hasUser },
    signInExperiences: { getUsernameCaseSensitive },
  } as unknown as Queries;

  return {
    queries,
    mocks: {
      findAllReservedUsernames,
      insertReservedUsername,
      deleteReservedUsernameByName,
      hasUser,
      getUsernameCaseSensitive,
    },
  };
};

describe('reservedUsernameLibrary', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('builds the Set index from table rows and overlays the built-in system seed', async () => {
    const { queries } = createMockQueries({ rows: [] });
    const library = createReservedUsernameLibrary(queries);

    const index = await library.loadReservedUsernameIndex();

    // Built-in reserved names are present even when the table is empty.
    expect(index.has('Admin')).toBe(true);
    expect(index.has('ROOT')).toBe(true);
    expect(index.size).toBeGreaterThan(100);
  });

  it('rejects a case variant of a reserved name with an explainable RequestError', async () => {
    const { queries } = createMockQueries();
    const library = createReservedUsernameLibrary(queries);

    await expect(library.assertUsernameNotReserved('ADMIN')).rejects.toMatchObject({
      code: 'user.username_reserved',
      status: 422,
    });

    try {
      await library.assertUsernameNotReserved('Admin');
      throw new Error('expected rejection');
    } catch (error) {
      expect(error).toMatchObject({ code: 'user.username_reserved', status: 422 });
      // The attached verdict carries the matched table row for the clear reason.
      expect(
        (error as { data?: { entry?: { name: string; source: string; domain: string } } }).data
      ).toMatchObject({ entry: { name: 'admin', source: 'system', domain: '*' } });
    }
  });

  it('allows same-prefix but non-reserved names', async () => {
    const { queries } = createMockQueries();
    const library = createReservedUsernameLibrary(queries);

    await expect(library.assertUsernameNotReserved('admin1')).resolves.toBeUndefined();
    await expect(library.assertUsernameNotReserved('admin_user_2')).resolves.toBeUndefined();
  });

  it('generates a username by retrying past reserved and taken candidates', async () => {
    const { queries, mocks } = createMockQueries({
      rows: [
        { name: 'bot', source: 'custom', domain: '*' },
        { name: 'bot1', source: 'custom', domain: '*' },
      ],
      taken: (username) => username === 'bot2',
    });
    const library = createReservedUsernameLibrary(queries);

    const result = await library.generateReservedUsername('bot', { maxCandidates: 4 });

    // Bot is reserved, bot1 is reserved, bot2 is already taken, bot3 is free.
    expect(result.username).toBe('bot3');
    expect(result.attempts).toBe(4);
    expect(result.rejections.map((rejection) => rejection.reason)).toEqual([
      'reserved',
      'reserved',
      'taken',
    ]);
    // Reserved candidates short-circuit before the uniqueness predicate; only bot2/bot3 reach it.
    expect(mocks.hasUser).toHaveBeenCalledTimes(2);
    expect(mocks.getUsernameCaseSensitive).toHaveBeenCalledTimes(1);
  });

  it('translates candidate-sequence exhaustion into a 500 RequestError with the cause attached', async () => {
    const { queries } = createMockQueries({
      rows: [
        { name: 'exhaust', source: 'custom', domain: '*' },
        { name: 'exhaust1', source: 'custom', domain: '*' },
        { name: 'exhaust2', source: 'custom', domain: '*' },
      ],
      // The appended random suffix is free of reserved rows but still exists as a user.
      taken: () => true,
    });
    const library = createReservedUsernameLibrary(queries);

    await expect(
      library.generateReservedUsername('exhaust', { maxCandidates: 3 })
    ).rejects.toMatchObject({ code: 'user.username_generation_exhausted', status: 500 });

    try {
      await library.generateReservedUsername('exhaust', { maxCandidates: 3 });
      throw new Error('expected exhaustion');
    } catch (error) {
      const requestError = error as { data?: unknown };
      expect(requestError.data).toBeInstanceOf(UsernameCandidateExhaustedError);
      // Three deterministic candidates plus the one random suffix candidate.
      expect((requestError.data as UsernameCandidateExhaustedError).attempts).toBe(4);
    }
  });

  it('delegates adding and removing reserved rows to the queries', async () => {
    const { queries, mocks } = createMockQueries();
    const library = createReservedUsernameLibrary(queries);

    const inserted = await library.addReservedUsername({ name: 'New_Reserved' });
    expect(mocks.insertReservedUsername).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'New_Reserved', source: 'custom', domain: '*' })
    );
    expect(String(inserted.id)).toHaveLength(21);

    await library.addReservedUsername({ name: 'scoped', source: 'custom', domain: 'example.com' });
    expect(mocks.insertReservedUsername).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: 'custom', domain: 'example.com' })
    );

    await expect(library.removeReservedUsername('ADMIN')).resolves.toBe(true);
    expect(mocks.deleteReservedUsernameByName).toHaveBeenCalledWith('ADMIN');
  });
});
