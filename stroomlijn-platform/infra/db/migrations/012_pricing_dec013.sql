-- =============================================================================
--  De prijslijst volgt DEC-013 — €99 / €199 / €399
--
--  WAAROM DEZE MIGRATIE BESTAAT
--
--  Migratie 004 zette de catalogus op €750 / €1.500 / €2.500. Dat was DEC-002,
--  en DEC-002 is op 2026-08-12 opgevolgd door DEC-013 (€99 / €199 / €399).
--  De marketingsite is toen meegegaan; het schema niet. Sindsdien noemde
--  `/prijzen` een ander bedrag dan het pakkettenscherm van het portaal, voor
--  precies hetzelfde pakket — en dat is het soort tegenspraak waar een klant
--  terecht over valt.
--
--  De reden dat 004 destijds bleef staan, staat in decisions.md bij DEC-002:
--  welke prijs echt is, moet de G0-toets uitwijzen, en de zaadwaarde wijzigen
--  zou een tweede ongetoetste gok vastleggen. Die afweging is voorgelegd en de
--  eigenaar heeft gekozen: de catalogus gaat naar de bedragen die de site al
--  noemt, zodat er nog één prijslijst is in plaats van twee.
--
--  WAT HIER BEWUST NIET VERANDERT
--
--  `included_executions` en `overage_price_cents` blijven staan. DEC-013 rekent
--  per **order**, en deze kolom telt **uitvoeringen** — één order kan er
--  meerdere zijn. Elke omrekening die hier zou staan is een getal dat nergens
--  is besloten, en dat is exact de fout die DEC-002 hierboven beschrijft.
--
--  Dat het zo veilig kán blijven staan, is geen toeval maar het gevolg van de
--  richting: de inbegrepen aantallen (2.000 / 10.000 / 40.000) liggen boven de
--  ordergrenzen die de site belooft (1.000 / 5.000 / 20.000). Wie binnen zijn
--  plan blijft zoals de site het omschrijft, komt dus niet aan de meerkosten
--  toe. Andersom — de aantallen nu verlagen naar de ordergrenzen — zou wél
--  schade doen: dan rekent het platform meerkosten voor verbruik dat de site
--  als inbegrepen presenteert.
--
--  Wat er nog wél scheef staat: €0,05 per uitvoering was 13% van een maand
--  Starter en is nu de helft. Dat getal hoort opnieuw bepaald te worden zodra
--  DEC-013 in het schema per order uitgedrukt wordt. Dat is een aparte
--  wijziging met een eigen besluit, en niet iets om hier stil in mee te nemen.
--
--  WAT DIT NIET DOET
--
--  Lopende abonnementen worden niet aangeraakt. `subscriptions` legt het bedrag
--  vast op het moment van afsluiten; dat hoort niet met terugwerkende kracht te
--  veranderen omdat de catalogus verandert. Er zijn op dit moment geen
--  abonnementen, maar dat is een toestand en geen garantie — het gedrag moet
--  ook kloppen als die er wel zijn.
-- =============================================================================

UPDATE plans SET monthly_price_cents =  9900 WHERE code = 'starter';
UPDATE plans SET monthly_price_cents = 19900 WHERE code = 'groei';
UPDATE plans SET monthly_price_cents = 39900 WHERE code = 'schaal';

-- -----------------------------------------------------------------------------
--  Controle: de drie bedragen staan er ook echt zo in.
--
--  Een UPDATE op een code die niet bestaat raakt nul rijen en meldt niets. Dan
--  zou deze migratie slagen terwijl de prijslijst onveranderd blijft — en dat
--  is juist het geval dat niemand opmerkt, want het scherm blijft het oude
--  bedrag tonen alsof er niets gebeurd is.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  afwijkend text;
BEGIN
  SELECT string_agg(format('%s=%s', code, monthly_price_cents), ', ' ORDER BY code)
    INTO afwijkend
    FROM plans
   WHERE (code = 'starter' AND monthly_price_cents <>  9900)
      OR (code = 'groei'   AND monthly_price_cents <> 19900)
      OR (code = 'schaal'  AND monthly_price_cents <> 39900);

  IF afwijkend IS NOT NULL THEN
    RAISE EXCEPTION 'De prijslijst staat niet op DEC-013: %', afwijkend;
  END IF;
END
$$;
