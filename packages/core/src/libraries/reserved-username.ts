import {
  BUILT_IN_RESERVED_USERNAMES,
  ReservedUsernameIndex,
  UsernameCandidateExhaustedError,
  checkReservedUsername,
  generateAvailableUsername,
  type GeneratedUsernameResult,
  type ReservedUsernameEntry,
} from '@logto/core-kit';
import { generateStandardId, generateStandardShortId } from '@logto/shared';

import { EnvSet } from '#src/env-set/index.js';
import RequestError from '#src/errors/RequestError/index.js';
import type Queries from '#src/tenants/Queries.js';

type CreateReservedUsernameInput = {
  name: string;
  source?: 'system' | 'custom' | string;
  domain?: string;
};

/**
 * Reserved-username library: loads the `reserved_usernames` table (reserved name – source –
 * effective domain), builds the case-folded Set index before generation, and runs the bounded
 * candidate sequence with both reserved-set and existing-user uniqueness checks.
 *
 * The index is rebuilt on every generation/assertion so a reserved row deleted concurrently is
 * observed immediately instead of serving a stale snapshot.
 */
export const createReservedUsernameLibrary = (queries: Queries) => {
  const {
    reservedUsernames: {
      findAllReservedUsernames,
      insertReservedUsername,
      deleteReservedUsernameByName,
    },
    users: { hasUser },
    signInExperiences: { getUsernameCaseSensitive },
  } = queries;

  /**
   * Build the reserved Set index from table rows, always overlaying the built-in system seed so
   * protection holds even if the table seed has not been applied. Built-in rows are added first
   * and win conflict explanation when a folded name appears more than once.
   */
  const loadReservedUsernameIndex = async (): Promise<ReservedUsernameIndex> => {
    const rows = await findAllReservedUsernames();
    const tableEntries: ReservedUsernameEntry[] = rows.map(({ name, source, domain }) => ({
      name,
      source,
      domain,
    }));
    return new ReservedUsernameIndex([...BUILT_IN_RESERVED_USERNAMES, ...tableEntries]);
  };

  /**
   * Assert that a username (explicitly entered during registration or generated) is not reserved.
   *
   * @throws {RequestError} `user.username_reserved` (422) with the matched name/source/domain so
   * the caller and end user can see exactly why registration was rejected.
   */
  const assertUsernameNotReserved = async (username: string, domain?: string): Promise<void> => {
    // Dev feature guard: reserved-name protection for auto-generated and registration
    // usernames (broader feature area: reserved usernames and username generation). Remove this
    // guard together with the reserved_usernames rollout when the feature is released.
    if (!EnvSet.values.isDevFeaturesEnabled) {
      return;
    }

    const index = await loadReservedUsernameIndex();
    const verdict = checkReservedUsername(username, index, domain);
    if (!verdict.reserved) {
      return;
    }

    throw new RequestError(
      {
        code: 'user.username_reserved',
        status: 422,
        name: verdict.entry.name,
        source: verdict.entry.source,
        domain: verdict.entry.domain,
      },
      verdict
    );
  };

  /**
   * Generate a registration-safe username from a preferred stem. Each candidate is judged against
   * the reserved Set and the users table; collisions advance the finite retry sequence
   * (`stem`, `stem1`, ... plus a random suffix).
   *
   * @throws {RequestError} `user.username_generation_exhausted` (500) when the whole sequence is
   * rejected; the typed {@link UsernameCandidateExhaustedError} is attached as error data.
   */
  const generateReservedUsername = async (
    base: string,
    options: { domain?: string; maxCandidates?: number } = {}
  ): Promise<GeneratedUsernameResult> => {
    const index = await loadReservedUsernameIndex();
    const caseSensitive = await getUsernameCaseSensitive();

    try {
      return await generateAvailableUsername({
        base,
        reserved: index,
        domain: options.domain,
        maxCandidates: options.maxCandidates ?? 16,
        // A random suffix after the deterministic numeric sequence makes existing-user collisions
        // practically impossible while keeping the bounded, testable sequence as the first retry.
        randomSuffixes: [generateStandardShortId()],
        isTaken: async (candidate) => hasUser(candidate, caseSensitive),
      });
    } catch (error) {
      if (error instanceof UsernameCandidateExhaustedError) {
        throw new RequestError(
          { code: 'user.username_generation_exhausted', status: 500, base },
          error
        );
      }
      throw error;
    }
  };

  /** Add a tenant-defined reserved name row to the table. */
  const addReservedUsername = async (input: CreateReservedUsernameInput) =>
    insertReservedUsername({
      id: generateStandardId(),
      name: input.name,
      source: input.source ?? 'custom',
      domain: input.domain ?? '*',
    });

  /** Remove a reserved name row (e.g. concurrent deletion by an administrator). */
  const removeReservedUsername = async (name: string): Promise<boolean> =>
    deleteReservedUsernameByName(name);

  return {
    loadReservedUsernameIndex,
    assertUsernameNotReserved,
    generateReservedUsername,
    addReservedUsername,
    removeReservedUsername,
  };
};
