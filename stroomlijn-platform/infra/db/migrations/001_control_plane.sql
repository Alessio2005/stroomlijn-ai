-- =============================================================================
--  Stroomlijn Control Plane — basisschema met tenant-isolatie
--
--  Isolatiemodel
--  -------------
--  Elke rij met klantgegevens draagt een `tenant_id`. Row Level Security dwingt
--  af dat alleen rijen van de actieve tenant zichtbaar zijn. De actieve tenant
--  staat in de sessievariabele `app.tenant_id`, die per transactie met
--  `SET LOCAL` wordt gezet — nooit op de verbinding zelf, want die komt uit een
--  gedeelde pool.
--
--  Staat `app.tenant_id` niet, dan levert `current_setting(..., true)` NULL op
--  en is de policy-expressie NULL. Dat is niet waar, dus een vergeten
--  tenant-context levert nul rijen op in plaats van andermans data.
--
--  De applicatie verbindt als `stroomlijn_cp`. Die rol bezit de tabellen niet
--  en kan RLS dus niet omzeilen. Alleen de eigenaar (`stroomlijn`) draait
--  migraties en de twee bewust platform-brede queries (inloggen op e-mailadres
--  en het aanmaken van een tenant).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
--  Tenant-context
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

COMMENT ON FUNCTION app_current_tenant() IS
  'Actieve tenant uit SET LOCAL app.tenant_id; NULL wanneer er geen context is.';

-- -----------------------------------------------------------------------------
--  Tenants en gebruikers
-- -----------------------------------------------------------------------------
CREATE TABLE tenants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name         text NOT NULL,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  settings     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email          text NOT NULL,
  password_hash  text NOT NULL,
  display_name   text NOT NULL DEFAULT '',
  role           text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  failed_logins  integer NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Platform-breed uniek: inloggen gebeurt op e-mailadres, zonder dat de klant
-- eerst zijn tenant hoeft te kiezen.
CREATE UNIQUE INDEX users_email_key ON users (lower(email));
CREATE INDEX users_tenant_idx ON users (tenant_id);

-- -----------------------------------------------------------------------------
--  Sessies (refresh-tokens) en API-sleutels
-- -----------------------------------------------------------------------------
CREATE TABLE sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash  text NOT NULL UNIQUE,
  user_agent          text NOT NULL DEFAULT '',
  ip_address          inet,
  issued_at           timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,
  last_used_at        timestamptz,
  revoked_at          timestamptz,
  -- Bij rotatie wijst de oude sessie naar zijn opvolger; hergebruik van een
  -- ingeleverde refresh-token is daardoor detecteerbaar.
  rotated_to          uuid REFERENCES sessions(id) ON DELETE SET NULL
);

CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE api_keys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          text NOT NULL,
  -- Zichtbaar voorvoegsel (`slk_ab12cd34`) zodat een sleutel herkenbaar is in
  -- logs en in de UI zonder dat het geheim zelf ergens ligt.
  prefix        text NOT NULL UNIQUE,
  key_hash      text NOT NULL,
  scopes        text[] NOT NULL DEFAULT ARRAY['workflows:read', 'executions:read'],
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  expires_at    timestamptz,
  revoked_at    timestamptz
);

CREATE INDEX api_keys_tenant_idx ON api_keys (tenant_id) WHERE revoked_at IS NULL;

-- -----------------------------------------------------------------------------
--  Workflows en executies — de projectie van n8n richting de klant
-- -----------------------------------------------------------------------------
CREATE TABLE workflows (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- De koppeling met de interne motor. Uniek over het hele platform: één
  -- n8n-workflow hoort bij precies één tenant.
  n8n_workflow_id           text NOT NULL UNIQUE,
  name                      text NOT NULL,
  description               text NOT NULL DEFAULT '',
  active                    boolean NOT NULL DEFAULT false,
  archived                  boolean NOT NULL DEFAULT false,
  -- ROI-parameters: hoeveel handwerk bespaart één succesvolle run?
  minutes_saved_per_run     numeric(8, 2) NOT NULL DEFAULT 0 CHECK (minutes_saved_per_run >= 0),
  hourly_rate_eur           numeric(8, 2) NOT NULL DEFAULT 0 CHECK (hourly_rate_eur >= 0),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workflows_tenant_idx ON workflows (tenant_id);

CREATE TABLE executions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id        uuid REFERENCES workflows(id) ON DELETE SET NULL,
  n8n_execution_id   text,
  status             text NOT NULL DEFAULT 'accepted'
                       CHECK (status IN ('accepted', 'queued', 'running', 'success', 'error', 'canceled', 'waiting', 'rejected')),
  mode               text NOT NULL DEFAULT 'webhook'
                       CHECK (mode IN ('webhook', 'manual', 'trigger', 'schedule', 'retry')),
  source             text NOT NULL DEFAULT 'control-plane',
  error_message      text,
  started_at         timestamptz NOT NULL DEFAULT now(),
  finished_at        timestamptz,
  duration_ms        integer,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX executions_tenant_started_idx ON executions (tenant_id, started_at DESC);
CREATE INDEX executions_workflow_idx ON executions (workflow_id, started_at DESC);
CREATE UNIQUE INDEX executions_n8n_id_key ON executions (n8n_execution_id) WHERE n8n_execution_id IS NOT NULL;

-- -----------------------------------------------------------------------------
--  Webhooks: ingress-registratie en gebeurtenissenlog
-- -----------------------------------------------------------------------------
CREATE TABLE webhook_endpoints (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Publiek pad: /api/webhooks/{slug}. Bewust ondoorzichtig en per tenant.
  slug                 text NOT NULL UNIQUE CHECK (slug ~ '^[a-zA-Z0-9_-]{8,128}$'),
  source               text NOT NULL CHECK (source IN ('mollie', 'moneybird', 'stripe', 'exactonline', 'generic')),
  -- Doelpad bij n8n, bijvoorbeeld `webhook/factuur-betaald`.
  n8n_webhook_path     text NOT NULL,
  workflow_id          uuid REFERENCES workflows(id) ON DELETE SET NULL,
  -- AES-256-GCM-doos met het gedeelde geheim of het HMAC-secret.
  signing_secret_box   text,
  -- Handtekening verplicht? Uit staat alleen aan bij bronnen zonder ondertekening.
  require_signature    boolean NOT NULL DEFAULT true,
  active               boolean NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX webhook_endpoints_tenant_idx ON webhook_endpoints (tenant_id);

CREATE TABLE webhook_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  endpoint_id         uuid REFERENCES webhook_endpoints(id) ON DELETE SET NULL,
  execution_id        uuid REFERENCES executions(id) ON DELETE SET NULL,
  source              text NOT NULL,
  http_method         text NOT NULL,
  signature_status    text NOT NULL CHECK (signature_status IN ('valid', 'invalid', 'absent', 'not_required')),
  signature_reason    text,
  idempotency_key     text,
  body_sha256         text NOT NULL,
  body_bytes          integer NOT NULL,
  -- Headers worden bewaard voor diagnose; Authorization en cookies zijn er
  -- vóór opslag uit gefilterd (zie redactHeaders in de Control Plane).
  headers             jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at         timestamptz NOT NULL DEFAULT now(),
  forwarded_at        timestamptz,
  forward_status      integer,
  forward_error       text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX webhook_events_tenant_received_idx ON webhook_events (tenant_id, received_at DESC);
-- Dezelfde idempotency-key van dezelfde bron mag maar één keer verwerkt worden.
CREATE UNIQUE INDEX webhook_events_idempotency_key
  ON webhook_events (tenant_id, source, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- -----------------------------------------------------------------------------
--  Geheimen: losse credentials en OAuth2-koppelingen
-- -----------------------------------------------------------------------------
CREATE TABLE credentials (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name           text NOT NULL,
  kind           text NOT NULL DEFAULT 'secret' CHECK (kind IN ('secret', 'api_key', 'webhook_secret')),
  -- AES-256-GCM, opslagformaat iv.tag.ciphertext (base64 per deel).
  secret_box     text NOT NULL,
  description    text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE oauth_connections (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider              text NOT NULL,
  label                 text NOT NULL DEFAULT '',
  -- Identificatie bij de leverancier: administratie-id (Moneybird) of
  -- divisienummer (Exact Online).
  external_account_id   text,
  scopes                text[] NOT NULL DEFAULT '{}',
  access_token_box      text NOT NULL,
  refresh_token_box     text,
  token_type            text NOT NULL DEFAULT 'Bearer',
  expires_at            timestamptz,
  status                text NOT NULL DEFAULT 'connected'
                          CHECK (status IN ('connected', 'expired', 'revoked', 'error')),
  last_error            text,
  last_refreshed_at     timestamptz,
  -- Het credential-id in n8n waar dit token in geïnjecteerd wordt.
  n8n_credential_id     text,
  created_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider, label)
);

CREATE INDEX oauth_connections_tenant_idx ON oauth_connections (tenant_id, provider);

CREATE TABLE oauth_states (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider      text NOT NULL,
  -- Alleen de hash; de state zelf staat in de URL van de klant.
  state_hash    text NOT NULL UNIQUE,
  redirect_uri  text NOT NULL,
  label         text NOT NULL DEFAULT '',
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz
);

-- -----------------------------------------------------------------------------
--  Goedkeuringen (human-in-the-loop) en ROI
-- -----------------------------------------------------------------------------
CREATE TABLE approvals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id    uuid REFERENCES workflows(id) ON DELETE SET NULL,
  execution_id   uuid REFERENCES executions(id) ON DELETE SET NULL,
  title          text NOT NULL,
  description    text NOT NULL DEFAULT '',
  payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  -- n8n's resume-URL van een wachtende Wait-node.
  resume_url     text,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz,
  decided_at     timestamptz,
  decided_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  decision_note  text
);

CREATE INDEX approvals_tenant_status_idx ON approvals (tenant_id, status, requested_at DESC);

-- -----------------------------------------------------------------------------
--  Idempotentie van uitgaande connector-calls
-- -----------------------------------------------------------------------------
CREATE TABLE connector_idempotency (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  scope         text NOT NULL,
  key           text NOT NULL,
  result        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, scope, key)
);

-- -----------------------------------------------------------------------------
--  Audit
-- -----------------------------------------------------------------------------
CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_type   text NOT NULL CHECK (actor_type IN ('user', 'api_key', 'system', 'webhook')),
  actor_id     text,
  action       text NOT NULL,
  subject      text,
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address   inet,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_tenant_idx ON audit_log (tenant_id, created_at DESC);

-- -----------------------------------------------------------------------------
--  Row Level Security
-- -----------------------------------------------------------------------------
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants
  USING (id = app_current_tenant())
  WITH CHECK (id = app_current_tenant());

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'sessions', 'api_keys', 'workflows', 'executions',
    'webhook_endpoints', 'webhook_events', 'credentials',
    'oauth_connections', 'oauth_states', 'approvals',
    'connector_idempotency', 'audit_log'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
      t
    );
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
--  Rechten voor de applicatierol
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stroomlijn_cp') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO stroomlijn_cp';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO stroomlijn_cp';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO stroomlijn_cp';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_current_tenant() TO stroomlijn_cp';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO stroomlijn_cp';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO stroomlijn_cp';
  END IF;
END
$$;
