import { describe, expect, it } from 'vitest';

import { usernameRegEx } from './regex.js';
import {
  BUILT_IN_RESERVED_USERNAMES,
  RESERVED_USERNAME_GLOBAL_DOMAIN,
  ReservedUsernameIndex,
  UsernameCandidateExhaustedError,
  checkReservedUsername,
  createUsernameCandidateSequence,
  generateAvailableUsername,
  generateReservedSafeUsername,
  normalizeReservedUsernameKey,
  sanitizeUsernameStem,
  type ReservedUsernameEntry,
} from './reserved-username.js';

const systemRow = (name: string): ReservedUsernameEntry => ({
  name,
  source: 'system',
  domain: RESERVED_USERNAME_GLOBAL_DOMAIN,
});

describe('reserved-name table shape (name – source – effective domain)', () => {
  it('ships built-in rows with all three table fields and unique folded names', () => {
    const foldedNames = new Set<string>();

    for (const row of BUILT_IN_RESERVED_USERNAMES) {
      expect(row.name.length).toBeGreaterThan(0);
      expect(row.name).toMatch(usernameRegEx);
      expect(row.source).toBeTruthy();
      expect(row.domain).toBe(RESERVED_USERNAME_GLOBAL_DOMAIN);

      const key = normalizeReservedUsernameKey(row.name);
      expect(foldedNames.has(key)).toBe(false);
      foldedNames.add(key);
    }

    // A meaningful system seed covers platform primitives and auth/API routes.
    expect(BUILT_IN_RESERVED_USERNAMES.length).toBeGreaterThan(80);
    expect(foldedNames.has('admin')).toBe(true);
    expect(foldedNames.has('root')).toBe(true);
    expect(foldedNames.has('logto')).toBe(true);
  });

  it('builds a Set-backed index from table rows before generation', () => {
    const index = new ReservedUsernameIndex([
      systemRow('admin'),
      { name: 'Billing', source: 'custom', domain: 'billing.example.com' },
    ]);

    expect(index.size).toBe(2);
    expect([...index]).toHaveLength(2);
    expect(index.findEntry('admin')?.source).toBe('system');
  });
});

describe('reserved conflict detection boundaries', () => {
  it('matches case variants of a reserved name exactly after case folding', () => {
    const index = new ReservedUsernameIndex(BUILT_IN_RESERVED_USERNAMES);

    for (const variant of ['admin', 'Admin', 'ADMIN', 'aDmIn', '  Admin  ']) {
      expect(index.has(variant), `expected ${variant} to collide with reserved admin`).toBe(true);
    }

    for (const variant of ['root', 'Root', 'ROOT', 'RoOt']) {
      expect(index.has(variant), `expected ${variant} to collide with reserved root`).toBe(true);
    }

    const verdict = checkReservedUsername('ADMIN', index);
    expect(verdict.reserved).toBe(true);
    if (verdict.reserved) {
      expect(verdict.key).toBe('admin');
      expect(verdict.entry.name).toBe('admin');
      expect(verdict.entry.source).toBe('system');
      expect(verdict.entry.domain).toBe('*');
    }
  });

  it('does not treat same-prefix but non-reserved names as conflicts (exact set membership)', () => {
    const index = new ReservedUsernameIndex(BUILT_IN_RESERVED_USERNAMES);

    // `admin` / `root` / `logto` are reserved; these only share a prefix or contain the token.
    const nonReserved = [
      'admin1',
      'admin2',
      'admin_2',
      'admins',
      'adminx',
      'admin_user_x',
      'root1',
      'rooted',
      'rootkit',
      'support_team',
      'logto_rocks',
      'apiv2',
      'user123',
      'custom_username',
    ];

    for (const candidate of nonReserved) {
      expect(index.has(candidate), `expected ${candidate} to be clear`).toBe(false);
      const verdict = checkReservedUsername(candidate, index);
      expect(verdict.reserved, `expected verdict clear for ${candidate}`).toBe(false);
    }
  });

  it('scopes domain-restricted rows to their effective domain', () => {
    const index = new ReservedUsernameIndex([
      systemRow('global_name'),
      { name: 'regional_name', source: 'custom', domain: 'eu.example.com' },
    ]);

    expect(index.has('global_name', 'any.example.com')).toBe(true);
    expect(index.has('regional_name', 'eu.example.com')).toBe(true);
    expect(index.has('REGIONAL_NAME', 'eu.example.com')).toBe(true);
    expect(index.has('regional_name', 'us.example.com')).toBe(false);
    // Without a domain context every table row participates.
    expect(index.has('regional_name')).toBe(true);
  });
});

describe('candidate sequence and retry generation', () => {
  it('emits the base then a bounded numeric suffix sequence', () => {
    expect([...createUsernameCandidateSequence({ base: 'user', maxCandidates: 3 })]).toEqual([
      'user',
      'user1',
      'user2',
    ]);
  });

  it('sanitizes the preferred stem into a valid username stem', () => {
    expect(sanitizeUsernameStem('john.doe')).toBe('john_doe');
    expect(sanitizeUsernameStem('a b!c')).toBe('a_b_c');
    expect(sanitizeUsernameStem('123abc')).toBe('user_123abc');
    expect(sanitizeUsernameStem('---')).toBe('user_');
  });

  it('supports explicit suffixes and random suffix candidates', () => {
    const candidates = [
      ...createUsernameCandidateSequence({
        base: 'john.doe',
        suffixes: ['', 7, 'x'],
        randomSuffixes: ['a1b2c3'],
      }),
    ];
    expect(candidates[0]).toBe('john_doe');
    expect(candidates).toContain('john_doe7');
    expect(candidates).toContain('john_doex');
    expect(candidates.at(-1)).toBe('john_doe_a1b2c3');
  });

  it('retries past a reserved case-variant base and returns the first clear candidate', () => {
    const index = new ReservedUsernameIndex(BUILT_IN_RESERVED_USERNAMES);

    // Base `Admin` folds onto reserved `admin`; the retry sequence yields `Admin1`, which is
    // only a same-prefix name and therefore accepted.
    const result = generateReservedSafeUsername({
      base: 'Admin',
      maxCandidates: 4,
      reserved: index,
    });

    expect(result.username).toBe('Admin1');
    expect(result.attempts).toBe(2);
    expect(result.rejections).toHaveLength(1);
    expect(result.rejections[0]?.reason).toBe('reserved');
    expect(result.rejections[0]?.conflict?.entry.name).toBe('admin');
  });

  it('returns a candidate that avoids a custom reserved prefix sequence', async () => {
    const index = new ReservedUsernameIndex([
      { name: 'bot', source: 'custom', domain: '*' },
      { name: 'bot1', source: 'custom', domain: '*' },
    ]);

    const result = await generateAvailableUsername({
      base: 'bot',
      maxCandidates: 4,
      reserved: index,
      isTaken: async (candidate) => candidate === 'bot2',
    });

    expect(result.username).toBe('bot3');
    expect(result.attempts).toBe(4);
    expect(result.rejections.map((rejection) => rejection.reason)).toEqual([
      'reserved',
      'reserved',
      'taken',
    ]);
  });
});

describe('boundary: reserved row deleted concurrently', () => {
  it('observes a deletion made between candidates instead of a stale snapshot', async () => {
    const index = new ReservedUsernameIndex([
      { name: 'user', source: 'custom', domain: '*' },
      { name: 'user1', source: 'custom', domain: '*' },
      { name: 'user2', source: 'custom', domain: '*' },
    ]);

    const result = await generateAvailableUsername({
      base: 'user',
      maxCandidates: 3,
      reserved: index,
      beforeCandidate: async (candidate, attempt) => {
        if (attempt === 2) {
          // Concurrent admin/cleanup deletes the `user1` reservation while retries run.
          expect(index.remove('USER1')).toBe(true);
        }
      },
    });

    expect(result.username).toBe('user1');
    expect(result.attempts).toBe(2);
    expect(index.has('user1')).toBe(false);
  });

  it('supports reloading the index from a table snapshot that no longer contains the row', () => {
    const rows: ReservedUsernameEntry[] = [systemRow('admin'), systemRow('root')];
    const index = new ReservedUsernameIndex(rows);
    expect(index.has('Admin')).toBe(true);

    // A concurrent deletion commits; the next table read returns the remaining rows and the
    // rebuilt set no longer blocks the freed name.
    const afterDelete = rows.filter((row) => row.name !== 'admin');
    index.replace(afterDelete);

    expect(index.has('admin')).toBe(false);
    expect(index.has('ROOT')).toBe(true);
    expect(
      generateReservedSafeUsername({ base: 'Admin', maxCandidates: 1, reserved: index }).username
    ).toBe('Admin');
  });
});

describe('boundary: candidate sequence exhausted', () => {
  it('throws an explainable exhaustion error when every deterministic candidate is reserved', () => {
    const index = new ReservedUsernameIndex([
      { name: 'bot', source: 'custom', domain: '*' },
      { name: 'bot1', source: 'custom', domain: '*' },
      { name: 'bot2', source: 'custom', domain: '*' },
    ]);

    expect(() =>
      generateReservedSafeUsername({ base: 'bot', maxCandidates: 3, reserved: index })
    ).toThrowError(UsernameCandidateExhaustedError);

    try {
      generateReservedSafeUsername({ base: 'bot', maxCandidates: 3, reserved: index });
      throw new Error('expected exhaustion');
    } catch (error) {
      expect(error).toBeInstanceOf(UsernameCandidateExhaustedError);
      const exhausted = error as UsernameCandidateExhaustedError;
      expect(exhausted.code).toBe('username_candidate_sequence_exhausted');
      expect(exhausted.base).toBe('bot');
      expect(exhausted.attempts).toBe(3);
      expect(exhausted.rejections).toHaveLength(3);
      expect(exhausted.rejections.every((rejection) => rejection.reason === 'reserved')).toBe(true);
      expect(exhausted.message).toContain('bot2');
    }
  });

  it('reports exhaustion when all candidates are already taken by existing users', async () => {
    const index = new ReservedUsernameIndex([]);

    await expect(
      generateAvailableUsername({
        base: 'taken',
        maxCandidates: 2,
        reserved: index,
        isTaken: async () => true,
      })
    ).rejects.toMatchObject({
      name: 'UsernameCandidateExhaustedError',
      attempts: 2,
    });
  });
});

describe('performance: 100,000 reserved-set judgments', () => {
  it('completes the 100k judgment loop within 200 ms', () => {
    const syntheticRows: ReservedUsernameEntry[] = Array.from({ length: 2000 }, (_, index) => ({
      name: `reserved_name_${index}`,
      source: 'custom',
      domain: '*',
    }));
    const index = new ReservedUsernameIndex([...BUILT_IN_RESERVED_USERNAMES, ...syntheticRows]);

    const builtInVariants = ['Admin', 'ROOT', 'Support', 'Logto', 'Api'];
    const candidates = Array.from({ length: 100_000 }, (_, candidateIndex) => {
      if (candidateIndex % 5 === 0) {
        // Case variants of built-in reserved names.
        return builtInVariants[Math.floor(candidateIndex / 5) % builtInVariants.length]!;
      }
      if (candidateIndex % 5 === 1) {
        // Case variants of synthetic reserved rows (fold onto a hit).
        return `Reserved_Name_${candidateIndex % 2000}`;
      }
      // Misses: same-prefix-ish generated names that must NOT match.
      return `candidate_user_${candidateIndex}`;
    });

    // Warm up hash paths and JIT.
    checkReservedUsername('warmup', index);

    const startedAt = performance.now();
    const reservedHits = candidates.reduce(
      (hits, candidate) => hits + Number(checkReservedUsername(candidate, index).reserved),
      0
    );
    const elapsedMs = performance.now() - startedAt;

    // Every case-variant / synthetic branch must have hit; the miss branches never do.
    expect(reservedHits).toBeGreaterThan(20_000);
    expect(elapsedMs).toBeLessThan(200);
    // Surface the measured number in test output for the performance gate review.
    console.info(`[reserved-username] 100k judgments took ${elapsedMs.toFixed(2)} ms`);
  });
});
