import { sql } from '@silverhand/slonik';

import type { AlterationScript } from '../lib/types/alteration.js';

/**
 * Built-in system reserved names, kept in sync with `BUILT_IN_RESERVED_USERNAMES` in
 * `@logto/core-kit` (`src/reserved-username.ts`). The core library overlays that constant on top
 * of table rows, so the seed is the persistent table's initial `system`-source content.
 */
const builtInReservedNames = [
  'admin',
  'administrator',
  'admin_user',
  'admin_tenant',
  'root',
  'root_user',
  'super_admin',
  'sysadmin',
  'system',
  'logto',
  'logto_admin',
  'default',
  'tenant',
  'tenants',
  'organization',
  'organizations',
  'org',
  'user',
  'users',
  'account',
  'accounts',
  'me',
  'profile',
  'profiles',
  'login',
  'signin',
  'sign_in',
  'signup',
  'sign_up',
  'register',
  'registration',
  'logout',
  'signout',
  'sign_out',
  'auth',
  'authentication',
  'oauth',
  'oauth2',
  'oidc',
  'openid',
  'token',
  'tokens',
  'session',
  'sessions',
  'callback',
  'callbacks',
  'redirect',
  'api',
  'apis',
  'v1',
  'v2',
  'console',
  'dashboard',
  'settings',
  'experience',
  'application',
  'applications',
  'client',
  'clients',
  'webhook',
  'webhooks',
  'health',
  'healthz',
  'ready',
  'metrics',
  'graphql',
  'rest',
  'public',
  'private',
  'internal',
  'static',
  'assets',
  'files',
  'upload',
  'downloads',
  'docs',
  'documentation',
  'status',
  'about',
  'home',
  'index',
  'main',
  'www',
  'mail',
  'email',
  'smtp',
  'support',
  'help',
  'info',
  'contact',
  'security',
  'abuse',
  'noreply',
  'no_reply',
  'postmaster',
  'webmaster',
  'hostmaster',
  'test',
  'testing',
  'demo',
  'example',
  'sample',
  'guest',
  'anonymous',
  'anon',
  'null',
  'undefined',
  'none',
  'official',
  'verified',
  'staff',
  'team',
  'service',
  'services',
  'bot',
  'robots',
  'sitemap',
  'feed',
  'rss',
  'atom',
  'manifest',
  'favicon',
  'logo',
] as const;

const createReservedUsernamesTable = sql`
  create table reserved_usernames (
    tenant_id varchar(64) not null
      references tenants (id) on update cascade on delete cascade,
    id varchar(21) not null,
    name varchar(128) not null,
    source varchar(32) not null default 'system',
    domain varchar(256) not null default '*',
    created_at timestamptz not null default(now()),
    updated_at timestamptz not null default(now()),
    primary key (id),
    constraint reserved_usernames__source check (source in ('system', 'custom')),
    constraint reserved_usernames__tenant_name_domain unique (tenant_id, name, domain)
  );

  create index reserved_usernames__tenant_name
    on reserved_usernames (tenant_id, name);

  create index reserved_usernames__tenant_domain
    on reserved_usernames (tenant_id, domain);

  create trigger set_updated_at
    before update on reserved_usernames
    for each row
    execute procedure set_updated_at();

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

  alter table reserved_usernames enable row level security;

  create policy reserved_usernames_tenant_id on reserved_usernames
    as restrictive
    using (tenant_id = (select id from tenants where db_user = current_user));

  create policy reserved_usernames_modification on reserved_usernames
    using (true);

  create trigger set_tenant_id
    before insert on reserved_usernames
    for each row execute procedure set_tenant_id();

  do $$
  begin
    execute format(
      'grant select, insert, update, delete on table reserved_usernames to %I',
      'logto_tenant_' || current_database()
    );
  end
  $$;
`;

const seedBuiltInReservedNames = sql`
  insert into reserved_usernames (id, tenant_id, name, source, domain)
  select
    substring(replace(gen_random_uuid()::text, '-', '') from 1 for 21),
    tenants.id,
    reserved_name.name,
    'system',
    '*'
  from tenants
  cross join unnest(${sql.array([...builtInReservedNames], 'varchar')}) as reserved_name(name)
  on conflict (tenant_id, name, domain) do nothing;
`;

const alteration: AlterationScript = {
  up: async (connection) => {
    await connection.query(createReservedUsernamesTable);
    await connection.query(seedBuiltInReservedNames);
  },
  down: async (connection) => {
    await connection.query(sql`
      drop trigger if exists reserved_usernames__normalize_keys on reserved_usernames;
      drop function if exists reserved_usernames__normalize_keys;
      drop table if exists reserved_usernames;
    `);
  },
};

export default alteration;
