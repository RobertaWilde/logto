/** Cross-tenant sign-in identifier routing directory read through the shared pool by the resolver. */
create table tenant_routes (
  id varchar(21) not null,
  tenant_id varchar(64) not null
    references tenants (id) on update cascade on delete cascade,
  /** Case-folded sign-in identifier. Never written directly by route consumers. */
  identifier varchar(384) not null,
  /** The identifier namespace: `email`, `phone`, or `username`. */
  identifier_type varchar(16) not null,
  /** Higher values are presented first in explanations but priority never overrides ambiguity. */
  priority integer not null default 0,
  /** Exact source domain for this entry, while `null` relies on tenant custom-domain discovery. */
  source_domain varchar(256),
  /** Set for the automatically maintained route of a user identifier. */
  user_id varchar(128),
  created_at timestamptz not null default(now()),
  updated_at timestamptz not null default(now()),
  primary key (id),
  constraint tenant_routes__identifier_type
    check (identifier_type in ('email', 'phone', 'username'))
);

/** Required lookup structure: identifier -> tenant -> priority -> source domain. */
create index tenant_routes__identifier_tenant_id_priority_source_domain
  on tenant_routes (identifier, tenant_id, priority, source_domain);

/* Keep one automatically maintained route row per user identifier namespace. */
create unique index tenant_routes__user_id_identifier_type
  on tenant_routes (user_id, identifier_type)
  where user_id is not null;

/* Source-domain exact lookups and tenant cleanup helpers. */
create index tenant_routes__source_domain
  on tenant_routes (source_domain)
  where source_domain is not null;

create index tenant_routes__tenant_id
  on tenant_routes (tenant_id);

create trigger set_updated_at
  before update on tenant_routes
  for each row
  execute procedure set_updated_at();

/** Normalize the index keys on write so lookups can compare plain columns. */
create function tenant_routes__normalize_keys() returns trigger as
$$ begin
  new.identifier = lower(trim(new.identifier));

  if new.source_domain is not null then
    new.source_domain = lower(trim(new.source_domain));
  end if;

  return new;
end; $$ language plpgsql;

create trigger tenant_routes__normalize_keys
  before insert or update of identifier, source_domain
    on tenant_routes
  for each row execute procedure tenant_routes__normalize_keys();

/** Maintain routing rows inferred from a user while manual overrides remain `user_id is null`. */
create function tenant_routes__sync_user_routes() returns trigger as
$$ begin
  if new.tenant_id = 'admin' then
    return new;
  end if;

  delete from tenant_routes
  where tenant_id = new.tenant_id
    and user_id = new.id;

  if new.primary_email is not null then
    insert into tenant_routes
      (id, tenant_id, identifier, identifier_type, user_id)
    values (
      substring(replace(gen_random_uuid()::text, '-', '') from 1 for 21),
      new.tenant_id,
      lower(trim(new.primary_email)),
      'email',
      new.id
    );
  end if;

  if new.primary_phone is not null then
    insert into tenant_routes
      (id, tenant_id, identifier, identifier_type, user_id)
    values (
      substring(replace(gen_random_uuid()::text, '-', '') from 1 for 21),
      new.tenant_id,
      lower(trim(new.primary_phone)),
      'phone',
      new.id
    );
  end if;

  if new.username is not null then
    insert into tenant_routes
      (id, tenant_id, identifier, identifier_type, user_id)
    values (
      substring(replace(gen_random_uuid()::text, '-', '') from 1 for 21),
      new.tenant_id,
      lower(trim(new.username)),
      'username',
      new.id
    );
  end if;

  return new;
end; $$ language plpgsql;

create trigger tenant_routes__sync_user_routes
  after insert or update of primary_email, primary_phone, username
    on users
  for each row execute procedure tenant_routes__sync_user_routes();

create function tenant_routes__delete_user_routes() returns trigger as
$$ begin
  delete from tenant_routes
  where tenant_id = old.tenant_id
    and user_id = old.id;

  return old;
end; $$ language plpgsql;

create trigger tenant_routes__delete_user_routes
  after delete on users
  for each row execute procedure tenant_routes__delete_user_routes();
