# Back-ups en herstel

Twee lagen, en je hebt ze allebei nodig.

| | Dekt | Verlies bij een storing |
|---|---|---|
| **Volledige dump** (`backup.mjs`) | de hele database, dagelijks | tot 24 uur |
| **WAL-archief** (`archive-wal.mjs`) | elke transactie sinds de laatste dump | seconden |

Alleen de dump betekent: bij een crash om 23:00 ben je een dag aan facturen en
executies kwijt. Alleen WAL betekent: niets om op terug te vallen. Samen leveren
ze point-in-time recovery — terug naar elk moment, tot op de seconde.

## Het uitgangspunt: de server kan zijn eigen back-ups niet lezen

Elke back-up wordt versleuteld met een verse AES-256-GCM-sleutel, en die sleutel
wordt verpakt met een **publieke** RSA-4096-sleutel. Op de server staat alleen
het publieke deel. Wie de server overneemt, kan dus wel nieuwe back-ups maken,
maar geen enkele bestaande openen — en ook ransomware kan de historie niet eerst
inzien.

De prijs is even hard: **zonder de private sleutel is geen enkele back-up nog te
herstellen.** Bewaar hem op twee fysiek gescheiden plekken, buiten deze server.

## Eenmalig inrichten

### 1. Sleutelpaar maken (niet op de productieserver)

```bash
node infra/backup/keygen.mjs --out ./backup-keys --passphrase "een lange zin"
```

`backup-public.pem` gaat naar de server. `backup-private.pem` gaat naar een
kluis — niet naar de server, niet naar dezelfde cloudopslag als de back-ups.

### 2. PostgreSQL klaarzetten voor WAL-archivering

In `postgresql.conf`:

```conf
wal_level = replica
archive_mode = on
archive_timeout = 300
archive_command = 'node /opt/stroomlijn/infra/backup/archive-wal.mjs "%p" "%f"'
```

`archive_timeout = 300` sluit elk segment na uiterlijk vijf minuten af, ook als
het niet vol is. Zonder die instelling blijft een rustige database uren op
hetzelfde segment zitten en is je herstelpunt in de praktijk veel ouder dan je
denkt.

De omgeving van het PostgreSQL-proces heeft nodig:

```bash
STROOMLIJN_BACKUP_PUBLIC_KEY=/opt/stroomlijn/keys/backup-public.pem
STROOMLIJN_WAL_ARCHIVE_DIR=/var/backups/stroomlijn/wal
```

Herstart PostgreSQL (`archive_mode` vereist een herstart; `archive_command`
alleen een `reload`) en controleer:

```sql
SELECT * FROM pg_stat_archiver;
```

`failed_count` hoort op 0 te blijven staan. Loopt hij op, kijk dan in het
PostgreSQL-log: `archive-wal.mjs` schrijft zijn reden daarheen.

### 3. Dagelijkse dump inplannen

**Linux (cron):**

```cron
17 2 * * * cd /opt/stroomlijn && /usr/bin/node infra/backup/backup.mjs >> /var/log/stroomlijn-backup.log 2>&1
```

**Windows (Taakplanner):**

```powershell
$action  = New-ScheduledTaskAction -Execute 'node' -Argument 'infra\backup\backup.mjs' -WorkingDirectory 'C:\stroomlijn'
$trigger = New-ScheduledTaskTrigger -Daily -At 2:17am
Register-ScheduledTask -TaskName 'Stroomlijn back-up' -Action $action -Trigger $trigger -RunLevel Highest
```

Niet op het hele uur: om 2:00 draait half het internet zijn back-uptaken, en bij
een gedeelde host merk je dat.

## Terugzetten

### Alleen uitpakken (raakt geen database)

```bash
node infra/backup/restore.mjs --file backups/stroomlijn_control-2026-08-08.sql.gz.enc \
     --key ./backup-keys/backup-private.pem --to-file dump.sql
```

Slaagt dit, dan is meteen bewezen dat het bestand ongewijzigd is: de
GCM-authenticatietag dekt zowel de inhoud als de kop.

### Volledig terugzetten

```bash
node infra/backup/restore.mjs --file <back-up> --key <private.pem> \
     --database postgresql://stroomlijn:...@host:5433/stroomlijn_control --yes
npm run db:prepare
```

`db:prepare` erna is nodig: de dump bevat bewust geen eigenaars en rechten, dus
de rolscheiding waar de tenant-isolatie op leunt moet opnieuw gezet worden.

### Point-in-time recovery

Terug naar een moment vlak vóór een fout — bijvoorbeeld een verkeerd uitgevoerde
migratie of een `DELETE` zonder `WHERE`.

1. Stop PostgreSQL en zet de datamap opzij (niet weggooien).
2. Zet een basisback-up terug (`pg_basebackup`-kopie, of de dump uit stap "Volledig terugzetten").
3. Pak de benodigde WAL-segmenten uit naar een map:

   ```bash
   for f in /var/backups/stroomlijn/wal/*.gz.enc; do
     node infra/backup/restore.mjs --file "$f" --key private.pem --to-file "/tmp/wal/$(basename "$f" .gz.enc)"
   done
   ```

4. In `postgresql.conf`:

   ```conf
   restore_command = 'cp /tmp/wal/%f "%p"'
   recovery_target_time = '2026-08-08 14:32:00+02'
   recovery_target_action = 'promote'
   ```

5. Maak een leeg bestand `recovery.signal` in de datamap en start PostgreSQL.
6. Controleer de data vóór je hem weer aan het Control Plane hangt.

## Wat er misgaat als je dit niet test

Een back-up die nooit is teruggezet, is een aanname. Plan **elk kwartaal** een
oefening: pak de nieuwste back-up uit naar een wegwerpdatabase, draai
`npm run db:prepare`, en controleer dat `SELECT count(*) FROM tenants` klopt.
Zet in dezelfde oefening ook één WAL-segment terug — dat is het stuk dat het
vaakst stilletjes kapot staat, omdat niemand ernaar kijkt zolang er niets fout
gaat.

Noteer bij elke oefening hoe lang het duurde. Dat getal is je werkelijke
hersteltijd, en het is meestal een factor twee hoger dan wat je zou schatten.
