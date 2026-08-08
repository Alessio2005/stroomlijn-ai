-- =============================================================================
--  Accounts: e-mailverificatie, wachtwoordherstel, uitnodigingen en 2FA
--
--  Waarom
--  ------
--  Het platform kende tot nu toe één manier om binnen te komen: registreren met
--  een wachtwoord, of door een beheerder aangemaakt worden mét een wachtwoord
--  dat die beheerder zelf verzint en doorbelt. Dat is voor een SaaS niet vol te
--  houden — een vergeten wachtwoord betekende contact opnemen met Stroomlijn.
--
--  Deze migratie voegt de vier ontbrekende stukken toe:
--
--    * `account_tokens`   — eenmalige links voor herstel en verificatie
--    * `invitations`      — een collega uitnodigen zonder zijn wachtwoord te kennen
--    * `recovery_codes`   — terugvaloptie als de telefoon met de authenticator weg is
--    * `outbound_emails`  — wát er verstuurd is, zodat "ik heb niets gekregen"
--                           beantwoordbaar is
--
--  Alle vier dragen `tenant_id` en vallen onder dezelfde RLS-policy als de rest.
-- =============================================================================

-- -----------------------------------------------------------------------------
--  Gebruikers: verificatiestand en tweefactorauthenticatie
-- -----------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN email_verified_at   timestamptz,
  -- AES-256-GCM-doos met het TOTP-geheim, verzegeld met tenant + gebruiker als
  -- AAD. Het geheim staat dus niet leesbaar in de database, en een gekopieerde
  -- doos uit andermans rij is niet te openen.
  ADD COLUMN totp_secret_box     text,
  -- Pas gevuld nadat de gebruiker één geldige code heeft ingetypt. Zolang dit
  -- NULL is, is 2FA in voorbereiding en blokkeert het het inloggen niet — anders
  -- sluit iemand zichzelf buiten met een half ingestelde authenticator.
  ADD COLUMN totp_confirmed_at   timestamptz,
  -- Hoogste tijdvenster dat al gebruikt is. Een code die binnen zijn geldigheid
  -- opnieuw wordt aangeboden, is een replay en wordt geweigerd.
  ADD COLUMN totp_last_counter   bigint;

COMMENT ON COLUMN users.totp_secret_box IS
  'AES-256-GCM-doos met het TOTP-geheim (AAD: tenant + gebruiker). Nooit als platte tekst opslaan of loggen.';
COMMENT ON COLUMN users.totp_last_counter IS
  'Laatst geaccepteerde TOTP-teller; sluit hergebruik van dezelfde code binnen het venster uit.';

-- Bestaande accounts zijn door Stroomlijn zelf aangemaakt en dus al bekend;
-- die achteraf op "onbevestigd" zetten zou ze onterecht hinderen.
UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;

-- -----------------------------------------------------------------------------
--  Eenmalige tokens: wachtwoordherstel en e-mailverificatie
-- -----------------------------------------------------------------------------
--  Eén tabel voor beide, omdat ze dezelfde vorm en dezelfde levensloop hebben:
--  uitgeven, één keer inwisselen, verlopen. Alleen de `purpose` verschilt.
--
--  Er wordt uitsluitend een hash bewaard. Het token zelf bestaat uit 256 bits
--  echte willekeur en zit alleen in de e-mail; lekt de database, dan liggen er
--  geen bruikbare herstellinks in.
-- -----------------------------------------------------------------------------
CREATE TABLE account_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose      text NOT NULL CHECK (purpose IN ('password_reset', 'email_verification')),
  token_hash   text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  requested_ip inet,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Bij het uitgeven van een nieuw token worden de oude van hetzelfde doel
-- ingetrokken; deze index maakt dat één indexlookup.
CREATE INDEX account_tokens_user_purpose_idx ON account_tokens (user_id, purpose) WHERE used_at IS NULL;
CREATE INDEX account_tokens_expiry_idx ON account_tokens (expires_at) WHERE used_at IS NULL;

-- -----------------------------------------------------------------------------
--  Uitnodigingen
-- -----------------------------------------------------------------------------
--  Een beheerder nodigt een collega uit op e-mailadres en rol. De uitgenodigde
--  kiest zélf zijn wachtwoord bij het accepteren — de beheerder krijgt het dus
--  nooit te zien, en er hoeft geen wachtwoord over een ander kanaal doorgegeven
--  te worden.
-- -----------------------------------------------------------------------------
CREATE TABLE invitations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email             text NOT NULL,
  role              text NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
  token_hash        text NOT NULL UNIQUE,
  invited_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at        timestamptz NOT NULL,
  accepted_at       timestamptz,
  accepted_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  revoked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Eén openstaande uitnodiging per adres per omgeving. Opnieuw uitnodigen mag
-- wel: dan wordt de vorige eerst ingetrokken.
CREATE UNIQUE INDEX invitations_open_email_key
  ON invitations (tenant_id, lower(email))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE INDEX invitations_tenant_idx ON invitations (tenant_id, created_at DESC);

-- -----------------------------------------------------------------------------
--  Herstelcodes voor tweefactorauthenticatie
-- -----------------------------------------------------------------------------
--  Zonder deze codes is een verloren telefoon gelijk aan een verloren account,
--  en dan schakelt niemand 2FA in. Elke code is één keer bruikbaar.
--
--  Gehasht met SHA-256 en niet met scrypt: het zijn geen wachtwoorden maar 100
--  bits echte willekeur, waar een woordenboekaanval niets aan heeft. Tien codes
--  met scrypt hashen zou bovendien seconden duren bij het aanzetten van 2FA.
-- -----------------------------------------------------------------------------
CREATE TABLE recovery_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX recovery_codes_hash_key ON recovery_codes (user_id, code_hash);
CREATE INDEX recovery_codes_open_idx ON recovery_codes (user_id) WHERE used_at IS NULL;

-- -----------------------------------------------------------------------------
--  Verzendlogboek
-- -----------------------------------------------------------------------------
--  Bewust ZONDER de inhoud van de e-mail. Die bevat de herstellink, en een
--  logtabel met werkende herstellinks is een tweede kopie van precies datgene
--  wat we in account_tokens juist alleen gehasht bewaren.
--
--  Wat er wél in staat is genoeg om "ik heb niets ontvangen" te beantwoorden:
--  aan wie, welk sjabloon, wanneer, gelukt of niet, en het bericht-id van
--  Postmark om daar verder te kijken.
-- -----------------------------------------------------------------------------
CREATE TABLE outbound_emails (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  to_email             text NOT NULL,
  template             text NOT NULL,
  subject              text NOT NULL,
  status               text NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  provider_message_id  text,
  error                text,
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX outbound_emails_tenant_idx ON outbound_emails (tenant_id, created_at DESC);

-- -----------------------------------------------------------------------------
--  Row Level Security
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['account_tokens', 'invitations', 'recovery_codes', 'outbound_emails'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
      t
    );
  END LOOP;
END
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stroomlijn_cp') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON account_tokens, invitations, recovery_codes, outbound_emails TO stroomlijn_cp';
  END IF;
END
$$;
