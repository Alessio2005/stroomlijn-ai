# Naar productie

*Een controlelijst, geen script.* De stappen die u zelf moet zetten — DNS,
Stripe, een sandbox-token — kán dit document niet voor u doen, en het doet dan
ook geen poging. Wat er wél staat is de volgorde, waarom die volgorde zo is, en
waaraan u ziet dat een stap gelukt is.

Reken op anderhalf tot twee uur voor een eerste installatie, waarvan het meeste
wachten op DNS.

---

## 0. Wat u nodig heeft

| Wat | Waarvoor | Waar vandaan |
|---|---|---|
| Een server met Docker | Alles hieronder | 2 vCPU en 4 GB is ruim voldoende tot enkele tientallen executies per seconde |
| Beheer over `stroomlijn.ai` bij uw DNS-provider | Stap 1 | — |
| Een Postmark-account | Wachtwoordherstel, uitnodigingen, e-mailbevestiging | postmarkapp.com |
| Een Stripe-account | Facturatie | stripe.com |
| OAuth2-clients voor Moneybird en Exact Online | Boekhoudkoppelingen | de ontwikkelaarsportalen van die twee |
| Een SnelStart-subscription key | De SnelStart-koppeling | het SnelStart-developerportaal |

Zonder Postmark en Stripe draait het platform gewoon; het meldt dan zelf dat
e-mail respectievelijk facturatie niet is ingericht. Zonder de OAuth-clients
staan die koppelingen op "nog niet beschikbaar". Dat is bewust: het is beter dan
een knop die een onbegrijpelijke fout geeft.

---

## 1. DNS — dit moet eerst, en dit kan alleen u

`app.stroomlijn.ai` heeft **nog geen DNS-record**. Zolang dat zo is, kan Caddy
geen certificaat aanvragen (Let's Encrypt controleert of het domein echt naar
deze server wijst) en komt niemand bij het dashboard.

Zet bij uw DNS-provider:

```
app.stroomlijn.ai.   A      <het IPv4-adres van uw server>
app.stroomlijn.ai.   AAAA   <het IPv6-adres, als u dat heeft>
```

Controleer daarna dat het klopt:

```bash
dig +short app.stroomlijn.ai
```

Wacht tot dit uw server-IP teruggeeft voordat u verdergaat. Een certificaat
aanvragen terwijl DNS nog niet klopt, kost u een mislukte poging bij Let's
Encrypt, en die telt mee in hun rate limit (vijf mislukte pogingen per uur).

> De registratieknoppen op de marketingsite wijzen al naar
> `https://app.stroomlijn.ai/register`. Tot dit record staat, lopen die links
> dood — dat is het meest zichtbare gevolg van deze openstaande stap.

---

## 2. De code op de server

```bash
git clone <uw-repository> /opt/stroomlijn
cd /opt/stroomlijn/stroomlijn-platform
```

---

## 3. Geheimen genereren

`apps/server/.env.example` is de sjabloon en beschrijft per waarde waarom hij er
is. Kopieer hem en vul hem:

```bash
cp apps/server/.env.example apps/server/.env
```

Genereer de drie sleutels die niet te verzinnen zijn:

```bash
node -e "console.log('STROOMLIJN_MASTER_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('STROOMLIJN_JWT_SECRET=' + require('crypto').randomBytes(32).toString('base64url'))"
node -e "console.log('STROOMLIJN_INTERNAL_TOKEN=' + require('crypto').randomBytes(32).toString('base64url'))"
```

**De master key is de sleutel tot de kluis.** Alles wat een klant aan tokens en
API-sleutels heeft opgeslagen, is ermee versleuteld. Raakt u hem kwijt, dan is
die inhoud definitief weg — er is geen herstelpad, en dat is opzet. Bewaar hem
in een wachtwoordmanager, niet alleen op de server.

Zet daarnaast in `apps/server/.env`:

```bash
NODE_ENV=production
STROOMLIJN_PUBLIC_BASE_URL=https://app.stroomlijn.ai
STROOMLIJN_DASHBOARD_URL=https://app.stroomlijn.ai
STROOMLIJN_CORS_ORIGINS=https://app.stroomlijn.ai
STROOMLIJN_DATABASE_URL=postgresql://stroomlijn:<eigenaarswachtwoord>@postgres:5432/stroomlijn_control
STROOMLIJN_APP_DATABASE_URL=postgresql://stroomlijn_cp:<appwachtwoord>@postgres:5432/stroomlijn_control
STROOMLIJN_ADMIN_DATABASE_URL=postgresql://postgres:<postgreswachtwoord>@postgres:5432/postgres
STROOMLIJN_DB_APP_PASSWORD=<appwachtwoord>
```

En een `.env` náást `docker-compose.yml` (deze leest Compose zelf, niet de
server):

```bash
POSTGRES_PASSWORD=<postgreswachtwoord>
STROOMLIJN_SITE_HOST=app.stroomlijn.ai
STROOMLIJN_ACME_EMAIL=<uw e-mailadres>
```

> **Let op de twee databaserollen.** De applicatie verbindt als
> `stroomlijn_cp`: een rol zonder `BYPASSRLS` die de tabellen niet bezit. Dat
> is niet netjes-doen-voor-de-vorm — het is de drager van de tenant-isolatie.
> Vul bij `STROOMLIJN_APP_DATABASE_URL` dus nooit de eigenaarsrol in; dan valt
> row level security stil en ziet elke klant elkaars gegevens.

### Twee waarden die verbazing wekken

`STROOMLIJN_N8N_API_KEY` is **verplicht**, ook als u n8n helemaal niet draait.
De configuratiecontrole dateert uit de tijd dat n8n de enige motor was; de
opstelling in `docker-compose.yml` bevat hem niet meer. Zet er een willekeurige
waarde in. Het Control Plane meldt bij het starten "executiemotor nu niet
bereikbaar" en gaat verder — workflows op de eigen motor (`engine =
'stroomlijn'`) draaien hier volledig los van. Zolang er nog klanten op de
afgeschermde motor zitten, hoort er wél een echte sleutel én een bereikbare
n8n te staan.

`STROOMLIJN_ENGINE_HTTP_ALLOWLIST` is leeg, en daarmee doet de node
"HTTP-aanroep" niets. Dat is de veilige stand: de klant stelt zelf de URL in en
de motor draait in úw netwerk, dus zonder allowlist is dat een kant-en-klare
server-side request forgery. Zet er alleen hostnamen op die u kent.

---

## 4. Database klaarzetten

```bash
docker compose run --rm control-plane npm run db:prepare
```

Dit doet drie dingen: de database en de applicatierol aanmaken, de migraties
draaien, en daarna **controleren dat row level security écht geldt** voor die
rol. Die laatste stap is de reden dat dit één commando is: hij faalt als de
rolscheiding ergens is weggevallen.

Verwacht als slotregel: `✓ row level security is actief op de applicatierol`.

---

## 5. Back-upsleutelpaar

Back-ups worden versleuteld met een publieke sleutel. Alleen de **publieke**
helft hoort op de server; met de private erbij is de hele opzet decoratie, want
wie de server overneemt leest dan ook de historie.

```bash
node infra/backup/keygen.mjs
```

Zet `STROOMLIJN_BACKUP_PUBLIC_KEY` in `apps/server/.env` en bewaar de private
sleutel ergens anders — een wachtwoordmanager of een kluis buiten deze machine.
Zie `infra/backup/README.md` voor het terugzetten en voor point-in-time
recovery via het WAL-archief.

---

## 6. Starten

```bash
docker compose up -d --build
docker compose ps
```

Caddy vraagt bij de eerste start het certificaat aan. Volg dat:

```bash
docker compose logs -f proxy
```

Zodra u `certificate obtained successfully` ziet, is `https://app.stroomlijn.ai`
bereikbaar. Controleer:

```bash
curl -fsS https://app.stroomlijn.ai/api/health
```

---

## 7. Stripe — de webhook moet u zelf registreren

Zonder webhook weet het platform niet dat er betaald is: een abonnement blijft
dan op `incomplete` staan terwijl de klant wél heeft afgerekend.

1. Zet in Stripe drie producten met een maandelijkse prijs neer: Starter €750,
   Groei €1.500, Schaal €2.500 (exclusief btw). Wilt u meerverbruik factureren,
   maak dan per pakket ook een metered price.
2. Vul de prijs-id's in de `plans`-tabel:
   ```sql
   UPDATE plans SET stripe_price_id = 'price_…', stripe_metered_price_id = 'price_…'
    WHERE code = 'starter';
   ```
   Zolang `stripe_price_id` leeg is, meldt het dashboard netjes dat er voor dat
   pakket nog geen prijs is ingesteld in plaats van een mislukte checkout.
3. Registreer in het Stripe-dashboard onder **Developers → Webhooks** het adres
   `https://app.stroomlijn.ai/api/billing/webhook` en abonneer op
   `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.paid` en `invoice.payment_failed`.
4. Zet het ondertekeningsgeheim (`whsec_…`) in `STROOMLIJN_STRIPE_WEBHOOK_SECRET`
   en de secret key in `STROOMLIJN_STRIPE_SECRET_KEY`, en herstart:
   `docker compose up -d control-plane`.

Controle: onder **Abonnement** in het dashboard verdwijnt de melding dat
facturatie niet is ingericht, en de pakketknoppen worden actief.

---

## 8. Optioneel, maar aanbevolen

**Sentry.** Zet `STROOMLIJN_SENTRY_DSN`. Geheimen worden geredigeerd voordat er
iets verstuurd wordt (`observability/sentry.ts`); controleer dat patroon voordat
u er velden aan toevoegt.

**Prometheus.** Zet `STROOMLIJN_METRICS_TOKEN` — zonder token bestaat `/metrics`
niet. Dat is opzet: metrics verraden hoeveel klanten er zijn en wanneer het stil
is. `infra/observability/prometheus.yml` en `alerts.yml` staan klaar.

**De scheduler.** `STROOMLIJN_SCHEDULER_ENABLED` staat in productie standaard
aan. Hij bevriest het dagverbruik en meldt het bij Stripe. Zet hem uit op elke
replica behalve één, anders wordt hetzelfde verbruik dubbel geteld.

**De boekhoudkoppelingen.** `STROOMLIJN_SNELSTART_SUBSCRIPTION_KEY` is van
Stroomlijn zelf; zonder die waarde blijft SnelStart op "nog niet beschikbaar"
staan. Voor Belgische administraties:
`STROOMLIJN_EBOEKHOUDEN_BASE_URL=https://api.e-boekhouden.be`. Zie
`docs/CONNECTOREN_ONDERZOEK.md` voor het openstaande punt over de
`Authorization`-headervorm van e-Boekhouden — dat is met één echt token in vijf
minuten vast te stellen.

---

## 9. Bijwerken

```bash
git pull
docker compose run --rm control-plane npm run db:prepare   # migraties zijn idempotent
docker compose up -d --build
```

De volgorde is niet vrijblijvend: eerst migreren, dan de nieuwe code starten.
Andersom praat nieuwe code tegen een oud schema.

---

## Wat dit document níét doet

- **DNS zetten.** Alleen u heeft toegang tot de zone.
- **Stripe-producten aanmaken.** Prijzen zijn een commerciële beslissing en
  horen niet in een script.
- **De private back-upsleutel bewaren.** Als die op deze server staat, heeft de
  versleuteling geen functie.
- **Uw master key ergens veilig zetten.** Zie stap 3: raakt u hem kwijt, dan is
  de inhoud van de kluis definitief weg.
