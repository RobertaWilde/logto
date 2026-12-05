/** Reserved username registry with the required reserved-name, source and effective-domain columns. Core folds the name into a Set index and rejects exact case-insensitive matches before generating candidates. */
create table reserved_usernames (
  tenant_id varchar(64) not null
    references tenants (id) on update cascade on delete cascade,
  id varchar(21) not null,
  /** Reserved username in canonical case-folded form, the normalize trigger keeps it lowercased. */
  name varchar(128) not null,
  /** Origin of the reservation, system for the built-in seed or custom for tenant-defined rows. */
  source varchar(32) not null default 'system',
  /** Effective domain/scope, the asterisk marker means global within the tenant, otherwise an exact domain. */
  domain varchar(256) not null default '*',
  created_at timestamptz not null default(now()),
  updated_at timestamptz not null default(now()),
  primary key (id),
  constraint reserved_usernames__source check (source in ('system', 'custom')),
  constraint reserved_usernames__tenant_name_domain unique (tenant_id, name, domain)
);

/* The small table is loaded into a Set per generation; the plain tenant plus name index backs the single-name management and delete path with no non-leakproof expression on the hot predicate. */
create index reserved_usernames__tenant_name
  on reserved_usernames (tenant_id, name);

create index reserved_usernames__tenant_domain
  on reserved_usernames (tenant_id, domain);

create trigger set_updated_at
  before update on reserved_usernames
  for each row
  execute procedure set_updated_at();

/** Normalize the key columns on write so case variants collapse to one reserved name. */
create function reserved_usernames__normalize_keys() returns trigger as
$$ begin
  new.name = lower(trim(new.name));
  new.domain = lower(trim(new.domain));
  return new;
end; $$ language plpgsql;

create trigger reserved_usernames__normalize_keys
  before insert or update of name, domain
  on reserved_usernames
  for each row execute procedure reserved_usernames__normalize_keys();
