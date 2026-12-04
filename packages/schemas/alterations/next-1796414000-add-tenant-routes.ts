import { sql } from '@silverhand/slonik';

import type { AlterationScript } from '../lib/types/alteration.js';

const createTenantRoutes = sql`
  create table tenant_routes (
    id varchar(21) not null,
    tenant_id varchar(64) not null
      references tenants (id) on update cascade on delete cascade,
    identifier varchar(384) not null,
    identifier_type varchar(16) not null,
    priority integer not null default 0,
    source_domain varchar(256),
    user_id varchar(128),
    created_at timestamptz not null default(now()),
    updated_at timestamptz not null default(now()),
    primary key (id),
    constraint tenant_routes__identifier_type
      check (identifier_type in ('email', 'phone', 'username'))
  );

  create index tenant_routes__identifier_tenant_id_priority_source_domain
    on tenant_routes (identifier, tenant_id, priority, source_domain);

  create unique index tenant_routes__user_id_identifier_type
    on tenant_routes (user_id, identifier_type)
    where user_id is not null;

  create index tenant_routes__source_domain
    on tenant_routes (source_domain)
    where source_domain is not null;

  create index tenant_routes__tenant_id
    on tenant_routes (tenant_id);

  create trigger set_updated_at
    before update on tenant_routes
    for each row
    execute procedure set_updated_at();

  alter table tenant_routes enable row level security;

  create policy tenant_routes_tenant_id on tenant_routes
    as restrictive
    using (tenant_id = (select id from tenants where db_user = current_user));

  create policy tenant_routes_modification on tenant_routes
    using (true);

  create trigger set_tenant_id
    before insert on tenant_routes
    for each row execute procedure set_tenant_id();

  do $$
  begin
    execute format(
      'grant select, insert, update, delete on table tenant_routes to %I',
      'logto_tenant_' || current_database()
    );
  end
  $$;
`;

// Function bodies must match `tables/tenant_routes.sql` exactly; keep these definitions
// unindented so the stored body is byte-for-byte identical after a fresh seed and an alteration.
const createNormalizeKeysFunction = sql`
create function tenant_routes__normalize_keys() returns trigger as
$$ begin
  new.identifier = lower(trim(new.identifier));

  if new.source_domain is not null then
    new.source_domain = lower(trim(new.source_domain));
  end if;

  return new;
end; $$ language plpgsql;
`;

const createSyncUserRoutesFunction = sql`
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
`;

const createDeleteUserRoutesFunction = sql`
create function tenant_routes__delete_user_routes() returns trigger as
$$ begin
  delete from tenant_routes
  where tenant_id = old.tenant_id
    and user_id = old.id;

  return old;
end; $$ language plpgsql;
`;

const alteration: AlterationScript = {
  up: async (connection) => {
    await connection.query(createTenantRoutes);
    await connection.query(sql`
      ${createNormalizeKeysFunction}
      create trigger tenant_routes__normalize_keys
        before insert or update of identifier, source_domain
          on tenant_routes
        for each row execute procedure tenant_routes__normalize_keys();
    `);
    await connection.query(sql`
      ${createSyncUserRoutesFunction}
      create trigger tenant_routes__sync_user_routes
        after insert or update of primary_email, primary_phone, username
          on users
        for each row execute procedure tenant_routes__sync_user_routes();
    `);
    await connection.query(sql`
      ${createDeleteUserRoutesFunction}
      create trigger tenant_routes__delete_user_routes
        after delete on users
        for each row execute procedure tenant_routes__delete_user_routes();
    `);
  },
  down: async (connection) => {
    await connection.query(sql`
      drop trigger tenant_routes__delete_user_routes on users;
      drop function tenant_routes__delete_user_routes;
      drop trigger tenant_routes__sync_user_routes on users;
      drop function tenant_routes__sync_user_routes;
      drop trigger tenant_routes__normalize_keys on tenant_routes;
      drop function tenant_routes__normalize_keys;
      drop table tenant_routes;
    `);
  },
};

export default alteration;
