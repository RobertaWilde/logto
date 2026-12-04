import type { Nullable } from '@silverhand/essentials';

import { EnvSet, getTenantEndpoint } from '#src/env-set/index.js';

import type { TenantRouteRecord } from '../queries/tenant-routing.js';

type TenantRouteMatch =
  | 'route_source_domain'
  | 'tenant_custom_domain'
  | 'tenant_default_domain'
  | 'identifier';

type TenantRouteCandidate = {
  tenantId: string;
  priority: number;
  sourceDomain: Nullable<string>;
  identifierType: string;
  isSuspended: boolean;
  matchedBy: TenantRouteMatch;
};

type BaseTenantRouteResolution = {
  identifier: string;
  sourceDomain: Nullable<string>;
  candidates: TenantRouteCandidate[];
};

type TenantRouteResolution =
  | (BaseTenantRouteResolution & {
      decision: 'routed';
      reason: 'unique_identifier' | 'source_domain_match' | 'tenant_domain_match';
      tenantId: string;
      tenantEndpoint: string;
      matchedBy: TenantRouteMatch;
    })
  | (BaseTenantRouteResolution & {
      decision: 'ambiguous';
      reason: 'ambiguous_identifier' | 'ambiguous_source_domain';
    })
  | (BaseTenantRouteResolution & {
      decision: 'suspended';
      reason: 'tenant_suspended';
    })
  | (BaseTenantRouteResolution & {
      decision: 'not_found';
      reason: 'identifier_not_found' | 'source_domain_not_found';
    });

type TenantRoutingQuery = {
  findTenantRouteCandidates: (
    identifier: string,
    sourceDomain?: string
  ) => Promise<readonly TenantRouteRecord[]>;
};

const normalizeRoutingIdentifier = (identifier: string) => identifier.trim().toLowerCase();

/**
 * Normalize route input to a bare host name. Accepts either a host name or an absolute URL so
 * callers cannot accidentally make `https://Example.COM:8443` and `example.com` disagree.
 */
const normalizeSourceDomain = (sourceDomain?: string): Nullable<string> => {
  const trimmed = sourceDomain?.trim();

  if (!trimmed) {
    return null;
  }

  try {
    const url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);

    return url.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return trimmed.toLowerCase().replace(/\.$/, '');
  }
};

const getTenantHostname = (tenantId: string) =>
  getTenantEndpoint(tenantId, EnvSet.values).hostname.toLowerCase();

const getMatchedBy = (
  route: TenantRouteRecord,
  sourceDomain: Nullable<string>
): TenantRouteMatch => {
  if (!sourceDomain) {
    return 'identifier';
  }

  if (route.sourceDomain === sourceDomain) {
    return 'route_source_domain';
  }

  if (route.domainMatch) {
    return 'tenant_custom_domain';
  }

  if (getTenantHostname(route.tenantId) === sourceDomain) {
    return 'tenant_default_domain';
  }

  return 'identifier';
};

const isEligibleForSourceDomain = (sourceDomain: Nullable<string>, matchedBy: TenantRouteMatch) => {
  return (
    !sourceDomain ||
    matchedBy === 'route_source_domain' ||
    matchedBy === 'tenant_custom_domain' ||
    matchedBy === 'tenant_default_domain'
  );
};

const toCandidate = (
  route: TenantRouteRecord,
  sourceDomain: Nullable<string>
): TenantRouteCandidate => ({
  tenantId: route.tenantId,
  priority: route.priority,
  sourceDomain: route.sourceDomain,
  identifierType: route.identifierType,
  isSuspended: route.isSuspended,
  matchedBy: getMatchedBy(route, sourceDomain),
});

const candidateRank = (
  candidate: TenantRouteCandidate
): [priority: number, domainSpecific: number, hasSourceDomain: number] => [
  candidate.priority,
  candidate.matchedBy === 'identifier' ? 0 : 1,
  candidate.sourceDomain ? 1 : 0,
];

const isBetterCandidate = (candidate: TenantRouteCandidate, current: TenantRouteCandidate) => {
  const [priority, domainSpecific, hasSourceDomain] = candidateRank(candidate);
  const [currentPriority, currentDomainSpecific, currentHasSourceDomain] = candidateRank(current);

  return (
    priority > currentPriority ||
    (priority === currentPriority && domainSpecific > currentDomainSpecific) ||
    (priority === currentPriority &&
      domainSpecific === currentDomainSpecific &&
      hasSourceDomain > currentHasSourceDomain)
  );
};

const collectCandidates = (
  routes: readonly TenantRouteRecord[],
  sourceDomain: Nullable<string>
) => {
  const candidateByTenant = new Map<string, TenantRouteCandidate>();

  for (const route of routes) {
    const candidate = toCandidate(route, sourceDomain);

    if (!isEligibleForSourceDomain(sourceDomain, candidate.matchedBy)) {
      continue;
    }

    const current = candidateByTenant.get(candidate.tenantId);
    if (!current || isBetterCandidate(candidate, current)) {
      candidateByTenant.set(candidate.tenantId, candidate);
    }
  }

  const candidates = [...candidateByTenant.values()];
  // Sorting a fresh local array cannot mutate caller-owned data.
  // eslint-disable-next-line @silverhand/fp/no-mutating-methods
  candidates.sort((left, right) => {
    if (left.priority !== right.priority) {
      return right.priority - left.priority;
    }

    return left.tenantId.localeCompare(right.tenantId);
  });

  return candidates;
};

const getResolution = (
  candidates: TenantRouteCandidate[],
  identifier: string,
  sourceDomain: Nullable<string>
): TenantRouteResolution => {
  const base = { identifier, sourceDomain, candidates };

  if (candidates.length === 0) {
    return {
      ...base,
      decision: 'not_found',
      reason: sourceDomain ? 'source_domain_not_found' : 'identifier_not_found',
    };
  }

  const activeCandidates = candidates.filter(({ isSuspended }) => !isSuspended);

  if (activeCandidates.length === 0) {
    return {
      ...base,
      decision: 'suspended',
      reason: 'tenant_suspended',
    };
  }

  if (activeCandidates.length > 1) {
    const domainMatchedCandidates = activeCandidates.filter(
      ({ matchedBy }) => matchedBy !== 'identifier'
    );

    return {
      ...base,
      decision: 'ambiguous',
      reason:
        sourceDomain && domainMatchedCandidates.length === activeCandidates.length
          ? 'ambiguous_source_domain'
          : 'ambiguous_identifier',
    };
  }

  const candidate = activeCandidates[0];

  if (!candidate) {
    return {
      ...base,
      decision: 'not_found',
      reason: sourceDomain ? 'source_domain_not_found' : 'identifier_not_found',
    };
  }

  const reason =
    candidate.matchedBy === 'identifier'
      ? 'unique_identifier'
      : candidate.matchedBy === 'route_source_domain'
        ? 'source_domain_match'
        : 'tenant_domain_match';

  return {
    ...base,
    decision: 'routed',
    reason,
    tenantId: candidate.tenantId,
    tenantEndpoint: getTenantEndpoint(candidate.tenantId, EnvSet.values).toString(),
    matchedBy: candidate.matchedBy,
  };
};

/**
 * Discover the tenant for a sign-in identifier.
 *
 * Priority is explanation metadata only. When more than one active tenant remains after domain
 * narrowing, the resolver returns `ambiguous`; it never falls back to priority or row order.
 */
export const createTenantRoutingLibrary = ({ findTenantRouteCandidates }: TenantRoutingQuery) => {
  const resolveTenantRoute = async (
    identifierInput: string,
    sourceDomainInput?: string
  ): Promise<TenantRouteResolution> => {
    const identifier = normalizeRoutingIdentifier(identifierInput);
    const sourceDomain = normalizeSourceDomain(sourceDomainInput);
    const routes = await findTenantRouteCandidates(identifier, sourceDomain ?? undefined);

    return getResolution(collectCandidates(routes, sourceDomain), identifier, sourceDomain);
  };

  return { resolveTenantRoute };
};
