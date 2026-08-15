-- =============================================================================
--  De scheduler moet kunnen zien wíe er gesynchroniseerd wil worden
--
--  Migratie 009 gaf de worker een expliciete bevoegdheid om de wachtrij
--  tenant-overstijgend te lezen. Dezelfde fout zat een laag dieper en werd pas
--  zichtbaar toen de scheduler daadwerkelijk tegen een echte database draaide:
--
--    "welke tenants hebben synchronisatie aanstaan" is óók een
--    tenant-overstijgende vraag.
--
--  `reconciliation_settings` heeft `FORCE ROW LEVEL SECURITY` met alleen een
--  tenant-policy. De scheduler draait zonder tenant-context, kreeg dus nul
--  rijen, en plande consequent niets in — zonder één foutmelding. Precies
--  hetzelfde faalpatroon als bij `job_queue`, op een andere tabel.
--
--  DE OPLOSSING IS SMALLER DAN BIJ 009
--
--  Bij `job_queue` moet de worker kunnen schrijven: claimen, afronden, laten
--  mislukken. Hier hoeft de scheduler alleen te *lezen* welke tenants aan de
--  beurt zijn. De policy is daarom `FOR SELECT`.
--
--  Dat verschil is de moeite waard. Met een schrijfrechtpolicy zou een fout in
--  de scheduler de boekingsinstellingen van een klant kunnen aanpassen — het
--  dagboek, de tegenrekening. Nu kan dat niet, ongeacht wat de code doet.
--  De instellingen blijven uitsluitend te wijzigen binnen `withTenant`, dus
--  door een ingelogde gebruiker van die tenant.
-- =============================================================================

CREATE POLICY queue_worker_read ON reconciliation_settings
  FOR SELECT
  USING (app_is_queue_worker());

COMMENT ON POLICY queue_worker_read ON reconciliation_settings IS
  'Alleen lezen, en alleen voor de scheduler: hij moet weten welke tenants synchronisatie aan hebben staan. Schrijven blijft voorbehouden aan de tenant zelf.';
