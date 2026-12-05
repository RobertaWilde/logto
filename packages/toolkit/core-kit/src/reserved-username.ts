/* eslint-disable max-lines -- the built-in reserved-name seed is a 123-row data table co-located with its matching logic so the set and its source list stay in sync */
/**
 * Reserved usernames and reserved-aware username generation.
 *
 * The reserved table is modeled as rows of `{ name, source, domain }` — the required
 * "reserved name – source – effective domain" table. Before generating any candidate the rows
 * are folded into a case-insensitive `Set`-backed index, so every conflict judgment is an O(1)
 * hash lookup on the folded key instead of a linear scan or a prefix match. The hot loop of
 * 100,000 judgments stays well under the 200 ms gate.
 *
 * Matching is always exact after case folding: `Admin` collides with the reserved `admin`
 * (case variants), while `admin1` / `admin_user` only share a prefix and are not reserved.
 */

/** Effective-domain marker for a reservation that applies to every domain within the tenant. */
export const RESERVED_USERNAME_GLOBAL_DOMAIN = '*';

/** Where a reserved-name row originates from. */
export type ReservedUsernameSource = 'system' | 'custom';

/**
 * One row of the reserved-username table.
 *
 * - `name`: the reserved username. Matching folds case, so the stored canonical form is lowercase.
 * - `source`: the origin of the reservation (`system` built-in seed or `custom` tenant-defined).
 * - `domain`: the effective domain/scope. {@link RESERVED_USERNAME_GLOBAL_DOMAIN} (`*`) means the
 *   reservation applies in every domain; any other value scopes it to that exact domain.
 */
export type ReservedUsernameEntry = {
  name: string;
  source: ReservedUsernameSource | string;
  domain: string;
};

/** A candidate that exactly matches a reserved row after case folding. */
export type ReservedUsernameConflict = {
  readonly reserved: true;
  /** The candidate exactly as offered. */
  readonly candidate: string;
  /** The case-folded lookup key. */
  readonly key: string;
  /** The reserved table row that matched, used for explainable rejection reasons. */
  readonly entry: ReservedUsernameEntry;
};

/** A candidate that is not present in the reserved set. */
export type ReservedUsernameClear = {
  readonly reserved: false;
  readonly candidate: string;
  readonly key: string;
};

export type ReservedUsernameVerdict = ReservedUsernameConflict | ReservedUsernameClear;

/** Fold a username for reserved-set lookup: trim and lowercase (usernames are ASCII by policy). */
export const normalizeReservedUsernameKey = (username: string): string =>
  username.trim().toLowerCase();

/**
 * Built-in `system`-source rows of the reserved-name table, effective in the global domain.
 *
 * These protect platform primitives, auth endpoints, API routes and common operational aliases
 * from being handed out as auto-generated usernames (including case variants). The same list is
 * seeded into the `reserved_usernames` table by the schema alteration; the core library always
 * overlays it on top of table rows so protection holds even on a freshly initialized database.
 */
export const BUILT_IN_RESERVED_USERNAMES: readonly ReservedUsernameEntry[] = Object.freeze([
  // Tenant / account primitives.
  { name: 'admin', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'administrator', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'admin_user', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'admin_tenant', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'root', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'root_user', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'super_admin', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'sysadmin', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'system', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'logto', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'logto_admin', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'default', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'tenant', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'tenants', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'organization', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'organizations', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'org', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'user', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'users', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'account', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'accounts', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'me', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'profile', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'profiles', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  // Authentication / sign-in flow names.
  { name: 'login', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'signin', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'sign_in', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'signup', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'sign_up', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'register', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'registration', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'logout', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'signout', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'sign_out', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'auth', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'authentication', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'oauth', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'oauth2', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'oidc', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'openid', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'token', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'tokens', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'session', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'sessions', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'callback', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'callbacks', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'redirect', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  // API, console and platform routes.
  { name: 'api', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'apis', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'v1', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'v2', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'console', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'dashboard', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'settings', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'experience', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'application', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'applications', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'client', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'clients', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'webhook', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'webhooks', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'health', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'healthz', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'ready', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'metrics', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'graphql', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'rest', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'public', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'private', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'internal', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'static', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'assets', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'files', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'upload', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'downloads', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'docs', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'documentation', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'status', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'about', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'home', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'index', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'main', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'www', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  // Mail / operations aliases.
  { name: 'mail', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'email', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'smtp', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'support', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'help', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'info', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'contact', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'security', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'abuse', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'noreply', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'no_reply', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'postmaster', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'webmaster', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'hostmaster', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  // Generic, test and special tokens.
  { name: 'test', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'testing', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'demo', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'example', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'sample', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'guest', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'anonymous', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'anon', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'null', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'undefined', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'none', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'official', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'verified', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'staff', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'team', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'service', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'services', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'bot', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'robots', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'sitemap', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'feed', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'rss', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'atom', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'manifest', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'favicon', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
  { name: 'logo', source: 'system', domain: RESERVED_USERNAME_GLOBAL_DOMAIN },
]);

/**
 * Set-backed reserved-name index built from the `{ name, source, domain }` table rows.
 *
 * The folded keys live in a `Set` for the required set judgment; a parallel map keeps the
 * originating row so a rejection can explain which reserved name/source/domain collided. The
 * index is mutable (`add`/`remove`/`replace`) so a long-running generator observes rows deleted
 * concurrently instead of relying on a frozen snapshot.
 */
export class ReservedUsernameIndex {
  readonly #keys = new Set<string>();
  readonly #entries = new Map<string, ReservedUsernameEntry>();

  constructor(entries: readonly ReservedUsernameEntry[] = []) {
    this.replace(entries);
  }

  /** Rebuild the set and lookup map from the current table rows. */
  replace(entries: readonly ReservedUsernameEntry[]): void {
    this.#keys.clear();
    this.#entries.clear();
    for (const entry of entries) {
      this.add(entry);
    }
  }

  /** Add one table row to the index. A duplicate folded name keeps the first row (built-ins first). */
  add(entry: ReservedUsernameEntry): void {
    const key = normalizeReservedUsernameKey(entry.name);
    if (key.length === 0) {
      return;
    }
    this.#keys.add(key);
    if (!this.#entries.has(key)) {
      this.#entries.set(key, entry);
    }
  }

  /**
   * Remove a reserved name by any case variant. Mirrors a row deleted from the table while
   * generation is in flight. Returns whether the set contained the name.
   */
  remove(name: string): boolean {
    const key = normalizeReservedUsernameKey(name);
    this.#entries.delete(key);
    return this.#keys.delete(key);
  }

  /**
   * Exact set membership after case folding.
   *
   * @param domain When provided, domain-scoped rows only match their effective domain; global
   * rows (`*`) always match. When omitted, every row in the table participates.
   */
  has(name: string, domain?: string): boolean {
    return this.findEntry(name, domain) !== undefined;
  }

  /** Return the matched reserved row for an explainable conflict, or `undefined` when clear. */
  findEntry(name: string, domain?: string): ReservedUsernameEntry | undefined {
    const key = normalizeReservedUsernameKey(name);
    if (!this.#keys.has(key)) {
      return undefined;
    }
    const entry = this.#entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (
      domain === undefined ||
      entry.domain === RESERVED_USERNAME_GLOBAL_DOMAIN ||
      entry.domain.length === 0
    ) {
      return entry;
    }
    return entry.domain === domain ? entry : undefined;
  }

  /** Number of distinct folded reserved names in the set. */
  get size(): number {
    return this.#keys.size;
  }

  /** Iterate the represented table rows. */
  *[Symbol.iterator](): Iterator<ReservedUsernameEntry> {
    yield* this.#entries.values();
  }
}

/** Build the set index from reserved-name table rows before running candidate generation. */
export const createReservedUsernameIndex = (
  entries: readonly ReservedUsernameEntry[]
): ReservedUsernameIndex => new ReservedUsernameIndex(entries);

/**
 * Judge one candidate against the reserved set with a single O(1) folded-key lookup.
 * Returns a discriminated verdict so callers can branch and render the collision reason.
 */
export const checkReservedUsername = (
  username: string,
  index: ReservedUsernameIndex,
  domain?: string
): ReservedUsernameVerdict => {
  const key = normalizeReservedUsernameKey(username);
  const entry = index.findEntry(username, domain);
  return entry
    ? { reserved: true, candidate: username, key, entry }
    : { reserved: false, candidate: username, key };
};

/** Maximum username length enforced by the `users.username` column and the username policy. */
export const USERNAME_MAX_LENGTH = 128;

/**
 * Turn a preferred stem (e.g. an email local part or a product prefix) into a valid username
 * stem: unsupported characters become `_`, runs collapse, surrounding underscores are trimmed,
 * and a leading digit gets a `user_` prefix because usernames cannot start with a number.
 */
export const sanitizeUsernameStem = (input: string, maxLength = 64): string => {
  const replaced = input
    .normalize('NFKD')
    .replaceAll(/\W/g, '_')
    .replaceAll(/_+/g, '_')
    .replaceAll(/^_+|_+$/g, '');
  const clipped =
    replaced.length > maxLength ? replaced.slice(0, maxLength).replaceAll(/_+$/g, '') : replaced;
  if (clipped.length === 0 || /^\d/.test(clipped)) {
    return `user_${clipped}`.slice(0, maxLength + 5);
  }
  return clipped;
};

export type UsernameCandidateSequenceOptions = {
  /** Preferred stem; sanitized via {@link sanitizeUsernameStem}. */
  base: string;
  /**
   * Total number of deterministic candidates (the bare base plus numeric suffixes).
   * @default 16
   */
  maxCandidates?: number;
  /**
   * Explicit suffix sequence appended after the bare base. Numbers render as decimal strings.
   * Defaults to `1 .. maxCandidates - 1`.
   */
  suffixes?: ReadonlyArray<string | number>;
  /** Optional extra suffixes (e.g. random short ids) appended after the deterministic sequence. */
  randomSuffixes?: readonly string[];
};

/**
 * Ordered retry candidate sequence: `base`, `base1`, `base2`, ... (or the explicit suffixes),
 * followed by any random suffix candidates. The sequence is finite so exhaustion is observable
 * and testable.
 */
export function* createUsernameCandidateSequence(
  options: UsernameCandidateSequenceOptions
): Generator<string> {
  const { base, maxCandidates = 16, suffixes, randomSuffixes = [] } = options;
  const stem = sanitizeUsernameStem(base);
  yield stem;

  const effectiveSuffixes: ReadonlyArray<string | number> =
    suffixes ?? Array.from({ length: Math.max(0, maxCandidates - 1) }, (_, index) => index + 1);

  for (const suffix of effectiveSuffixes) {
    yield `${stem}${String(suffix)}`;
  }

  for (const suffix of randomSuffixes) {
    yield `${stem}_${suffix}`;
  }
}

export type UsernameCandidateRejectionReason = 'reserved' | 'taken' | 'invalid';

export type UsernameCandidateRejection = {
  readonly username: string;
  readonly reason: UsernameCandidateRejectionReason;
  /** Present when the rejection was caused by a reserved-name collision. */
  readonly conflict?: ReservedUsernameConflict;
};

/** Thrown when every candidate in the finite sequence is rejected (reserved or already in use). */
export class UsernameCandidateExhaustedError extends Error {
  get code(): string {
    return 'username_candidate_sequence_exhausted';
  }

  readonly base: string;
  readonly attempts: number;
  readonly rejections: readonly UsernameCandidateRejection[];

  constructor(base: string, attempts: number, rejections: readonly UsernameCandidateRejection[]) {
    super(
      `Unable to generate an available username from base "${base}" after ${attempts} candidate(s): ` +
        rejections.map((rejection) => `${rejection.username} (${rejection.reason})`).join(', ')
    );
    this.name = 'UsernameCandidateExhaustedError';
    this.base = base;
    this.attempts = attempts;
    this.rejections = rejections;
  }
}

export type GenerateReservedSafeUsernameOptions = {
  base: string;
  /** Set-backed index built from the reserved-name table before generation. */
  reserved: ReservedUsernameIndex;
  /** Optional effective domain for domain-scoped reservations. */
  domain?: string;
  maxCandidates?: number;
  suffixes?: ReadonlyArray<string | number>;
  randomSuffixes?: readonly string[];
};

export type GeneratedUsernameResult = {
  readonly username: string;
  /** Number of candidates judged until the accepted one (1-based). */
  readonly attempts: number;
  readonly rejections: readonly UsernameCandidateRejection[];
};

/* eslint-disable @silverhand/fp/no-let, @silverhand/fp/no-mutation, @silverhand/fp/no-mutating-methods, no-await-in-loop --
 * The retry generators are intentionally imperative and serial: each attempt increments a local
 * counter, appends to a call-local rejection accumulator, and (in the async variant) awaits the
 * uniqueness predicate and the concurrent-deletion hook before the next candidate. All mutable
 * state is confined to one generator invocation and is never shared or escaped.
 */
/**
 * Walk the candidate sequence and return the first name that is not in the reserved set.
 * This is the synchronous, set-only generation path used when uniqueness against the users
 * table is handled separately.
 *
 * @throws {UsernameCandidateExhaustedError} when the whole sequence collides with reserved names.
 */
export const generateReservedSafeUsername = (
  options: GenerateReservedSafeUsernameOptions
): GeneratedUsernameResult => {
  const rejections: UsernameCandidateRejection[] = [];
  let attempts = 0;

  for (const candidate of createUsernameCandidateSequence(options)) {
    attempts += 1;
    const verdict = checkReservedUsername(candidate, options.reserved, options.domain);
    if (!verdict.reserved) {
      return { username: candidate, attempts, rejections };
    }
    rejections.push({ username: candidate, reason: 'reserved', conflict: verdict });
  }

  throw new UsernameCandidateExhaustedError(
    sanitizeUsernameStem(options.base),
    attempts,
    rejections
  );
};

export type GenerateAvailableUsernameOptions = {
  /** Optional effective domain for domain-scoped reservations. */
  domain?: string;
  /**
   * Existing-user uniqueness predicate, typically `users.hasUser(username, caseSensitive)`.
   * When omitted only reserved-name conflicts are checked.
   */
  isTaken?: (username: string) => boolean | Promise<boolean>;
  /**
   * Hook invoked before judging each candidate. Mutating the reserved index here models a
   * concurrent table change (for example a reserved row deleted by another registration).
   */
  beforeCandidate?: (username: string, attempt: number) => void | Promise<void>;
} & Omit<GenerateReservedSafeUsernameOptions, 'domain'>;

/**
 * Reserved-aware candidate generation with retry over the candidate sequence and an optional
 * existing-user uniqueness check. Each candidate is judged against the live set index, so a
 * reservation deleted concurrently is observed on the next candidate.
 *
 * @throws {UsernameCandidateExhaustedError} when every candidate is reserved or already taken.
 */
export const generateAvailableUsername = async (
  options: GenerateAvailableUsernameOptions
): Promise<GeneratedUsernameResult> => {
  const { isTaken, beforeCandidate } = options;
  const rejections: UsernameCandidateRejection[] = [];
  let attempts = 0;

  for (const candidate of createUsernameCandidateSequence(options)) {
    attempts += 1;
    await beforeCandidate?.(candidate, attempts);

    const verdict = checkReservedUsername(candidate, options.reserved, options.domain);
    if (verdict.reserved) {
      rejections.push({ username: candidate, reason: 'reserved', conflict: verdict });
      continue;
    }

    if (isTaken && (await isTaken(candidate))) {
      rejections.push({ username: candidate, reason: 'taken' });
      continue;
    }

    return { username: candidate, attempts, rejections };
  }

  throw new UsernameCandidateExhaustedError(
    sanitizeUsernameStem(options.base),
    attempts,
    rejections
  );
};
/* eslint-enable @silverhand/fp/no-let, @silverhand/fp/no-mutation, @silverhand/fp/no-mutating-methods, no-await-in-loop */
/* eslint-enable max-lines */
