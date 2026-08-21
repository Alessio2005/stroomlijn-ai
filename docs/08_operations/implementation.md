---
title: Implementation / Deployment Runbook
status: active
owner: engineering
last_updated: 2026-08-20
source_of_truth: true
---

# Implementation — from a bare host to a working `app.stroomlijn.ai`

**Nothing is deployed.** Not a byte of this has been executed against a real
host, because there is no host, no DNS record and no legal entity to sign a
hosting agreement. That is the honest state, and it is why this document is
written the way it is: **every step has a command, an expected output and a way
back.** A runbook you have to think during is a runbook that fails at 23:00.

Steps only the founder can perform are marked **[FOUNDER]** and are cross-listed
in [founder_checklist.md](founder_checklist.md).

> **Read before starting.** The whole sequence assumes you are on the host, in
> the `stroomlijn-platform/` directory of a checkout at a **tag**, never at
> `main`. Deploying an untagged commit removes your rollback target, and step 14
> is the one that needs it.

---

## 0. Prerequisites

| # | What | Who | Verify |
|---|---|---|---|
| 0.1 | A host with a public IPv4/IPv6 address, ≥ 4 GB RAM, ≥ 40 GB disk | **[FOUNDER]** | `free -m` · `df -h /` |
| 0.2 | Docker Engine ≥ 25 with the Compose plugin | **[FOUNDER]** | `docker compose version` |
| 0.3 | Domain control at the registrar | **[FOUNDER]** | you can add a record |
| 0.4 | A password manager with emergency access configured | **[FOUNDER]** | someone else can reach it |
| 0.5 | OAuth client credentials per provider | **[FOUNDER]** | see [exact_online.md](../05_integrations/exact_online.md), [mollie.md](../05_integrations/mollie.md) |
| 0.6 | A Stripe account, **or** the deliberate decision to run without billing | **[FOUNDER]** | [self_hosting.md](self_hosting.md) explains that the platform boots without it |

**Hosting choice — [DEC-010](../00_meta/decisions.md), still OPEN.** Where this
host lives determines who the data processor is, which DPA gets signed, and what
goes into the Article 30 record. That is founder checklist item 2 and it blocks
everything below.

---

## 1. DNS **[FOUNDER]**

```
app.stroomlijn.ai.   A     <host-ip>
stroomlijn.ai.       A     <host-ip>
www.stroomlijn.ai.   CNAME stroomlijn.ai.
```

**Command:**

```bash
dig +short app.stroomlijn.ai A && dig +short stroomlijn.ai A
```

**Expected:** both print the host's IP, twice, with no delay. If either is empty,
stop — Caddy cannot obtain a certificate for a name that does not resolve, and a
failed ACME attempt counts against Let's Encrypt's rate limit.

**Rollback:** remove the records. Nothing downstream has run yet.

---

## 2. Code on the host

```bash
git clone <repo> stroomlijn && cd stroomlijn
git checkout v<tag>
cd stroomlijn-platform
```

**Expected:** `git describe --tags --exact-match` prints the tag and exits 0.

**Rollback:** `git checkout v<previous-tag>`. Keep the previous tag known before
you start; that is the whole reason for deploying a tag.

---

## 3. Fill `.env.production`

```bash
cp apps/server/.env.production.example apps/server/.env.production
```

Every variable in that file is explained in the file itself. Three of them are
secrets and must be **generated, never invented**:

```bash
# 32 bytes, hex. This one encrypts every customer OAuth token.
openssl rand -hex 32     # → STROOMLIJN_MASTER_KEY
openssl rand -hex 32     # → STROOMLIJN_JWT_SECRET
openssl rand -hex 32     # → STROOMLIJN_INTERNAL_TOKEN
```

> **Store `STROOMLIJN_MASTER_KEY` in the password manager and print it, now.**
> Everything encrypted with it is unrecoverable without it — see T14 in
> [disaster_recovery.md](../04_technical/disaster_recovery.md). This is the one
> step in this document with no recovery path.

**Also set, and get it right the first time:**

```
STROOMLIJN_CORS_ORIGINS=https://app.stroomlijn.ai
```

Not `https://stroomlijn.ai`. The dashboard and the API share one origin on
purpose (see the `Caddyfile`), and the site never calls the API. A wrong value
here produces a **403 naming this variable** on every login attempt — it used to
produce a 500 saying "Er ging intern iets mis", which is why the message was
changed on 2026-08-20 and covered by a test in `apps/server/test/auth.test.ts`.

**Command:**

```bash
docker compose config --quiet && echo "compose leest de configuratie"
```

**Expected:** the sentence, and nothing else. Any `?zet …` variable that is still
empty fails here, by design.

**Rollback:** the file is not in version control and nothing has started. Delete
and redo.

---

## 4. Prepare the database

```bash
docker compose run --rm control-plane npm run db:prepare
```

This does three things and stops at the first failure: create the database and
the two roles, run the migrations, and then **verify that row level security
actually applies to the application role**.

**Expected (tail):**

```
✓ database stroomlijn_control
✓ rol stroomlijn_cp (geen owner, geen superuser, geen BYPASSRLS)
✓ migraties 001…012 toegepast
✓ row level security geldt voor stroomlijn_cp
```

If the last line does not appear, **stop**. A platform whose application role can
bypass RLS has no tenant isolation ([DEC-005](../00_meta/decisions.md)), and
every guarantee in [security.md](../04_technical/security.md) is void.

**Rollback:** `docker compose down -v` destroys the volume and with it the
database. Safe only because there is no data yet — after step 8 this is
destructive and the answer is a restore (step 11).

---

## 5. Backup keypair

```bash
npm run backup:keygen
```

**Expected:** a public/private keypair, printed once.

Store the **private** key off the host — a host that holds both the backups and
the key to read them is a host where one compromise is total. Confirm the backup
key is **not** the same value as `STROOMLIJN_MASTER_KEY`.

**Rollback:** regenerate. No backup has been written yet, so nothing becomes
unreadable.

---

## 6. Start the stack

```bash
docker compose up -d
docker compose ps
```

**Expected:** five services — `postgres`, `control-plane`, `dashboard`,
`website`, `proxy` — all `running`, and `postgres` `healthy`.

**Rollback:** `docker compose down` (without `-v`). The data volume survives.

---

## 7. Certificates

Caddy requests them on first request to each hostname.

```bash
docker compose logs proxy | grep -i "certificate obtained"
```

**Expected:** one line per hostname: `app.stroomlijn.ai`, `stroomlijn.ai`,
`www.stroomlijn.ai`.

**If it fails:** almost always DNS (step 1) or port 80 blocked. Let's Encrypt
rate-limits failures — fix the cause before retrying, do not loop.

**Rollback:** none needed; a certificate that was not issued costs nothing.

---

## 8. Health

```bash
curl -fsS https://app.stroomlijn.ai/api/health/deep | jq '{ok, components: [.components[] | select(.required) | {id, ok}]}'
```

**Expected:** `"ok": true`, and every required component `"ok": true`. A 503 with
a named component is the intended answer when something is down — read the
component, do not restart blindly.

```bash
curl -fsS https://app.stroomlijn.ai/api/ready
```

**Expected:** 200. This is the one that says migrations are applied and isolation
holds; it is what a load balancer should watch.

---

## 9. The installable app is actually served

Three headers that only exist in a running proxy, and one of them is the most
expensive line in the whole deployment to get wrong.

```bash
curl -sI https://app.stroomlijn.ai/sw.js | grep -i cache-control
```

**Expected:** `cache-control: no-cache`.

**Why it matters:** a cached service worker is a service worker you cannot
replace. Without this header nginx serves `/sw.js` under `location /`, it
inherits no cache-control at all, and the browser's heuristic decides — which is
exactly the state you cannot recover from remotely. See §"Als de service worker
stuk is" below.

```bash
curl -sI https://app.stroomlijn.ai/manifest.webmanifest | grep -i content-type
```

**Expected:** `content-type: application/manifest+json`. nginx's default mime map
has no entry for `.webmanifest`; without the `default_type` in `nginx.conf` it
goes out as `application/octet-stream` and some browsers refuse to install with
no error the user can see.

```bash
for f in favicon.svg favicon.ico icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png; do
  printf '%-28s %s\n' "$f" "$(curl -s -o /dev/null -w '%{http_code}' "https://app.stroomlijn.ai/$f")"
done
```

**Expected:** `200` six times. A missing icon is not an error the browser
reports; it silently falls back to a grey letter.

**Rollback:** these are all in `infra/deploy/nginx.conf`. Reverting that file and
rebuilding the `dashboard` image restores the previous behaviour, and the app
stays usable throughout — only installability is affected.

---

## 10. Backups, and a rehearsed restore

**This is the step that gets skipped.** Phase 6 recorded the restore as not
automated, and it stayed that way. A backup nobody has restored is a hope with a
filename.

```bash
npm run backup                    # write one now, do not wait for the schedule
```

**Expected:** an encrypted artefact with a size in megabytes, and a printed
checksum.

Then schedule it. Any scheduler is fine; the point is that it is *somewhere*:

```bash
sudo crontab -e
# 0 2 * * *  cd /srv/stroomlijn/stroomlijn-platform && npm run backup >> /var/log/stroomlijn-backup.log 2>&1
```

### The rehearsal

Do not restore over production. Restore into a scratch database and read it.

```bash
docker compose exec postgres createdb -U postgres restore_rehearsal
STROOMLIJN_RESTORE_TARGET=restore_rehearsal npm run backup:restore -- --file <artefact>
docker compose exec postgres psql -U postgres -d restore_rehearsal \
  -c "select count(*) from tenants;" -c "select max(created_at) from audit_log;"
```

**Expected:** the tenant count matches production, and the newest audit-log entry
is no older than the backup you restored. Both numbers, written down, with the
date of the rehearsal.

```bash
docker compose exec postgres dropdb -U postgres restore_rehearsal
```

**Rollback:** the rehearsal touches nothing but the scratch database. If the
restore *fails*, that is the finding — you have a backup that does not restore,
and you found it before you needed it.

---

## 11. Schedule the two maintenance functions

Both exist since migration 007, both are tested, and **neither is scheduled** —
[MED-03 and MED-04](../00_meta/audit.md). An unscheduled purge function purges
nothing.

```bash
docker compose exec postgres psql -U postgres -d stroomlijn_control \
  -c "select purge_expired_audit_log();" \
  -c "select expire_stale_approvals();"
```

**Expected:** each returns a row count. On a fresh install both are `0`; that is
correct and it proves the functions exist and run.

Then schedule them daily, next to the backup:

```
15 2 * * *  docker compose exec -T postgres psql -U postgres -d stroomlijn_control -c "select purge_expired_audit_log();"
20 2 * * *  docker compose exec -T postgres psql -U postgres -d stroomlijn_control -c "select expire_stale_approvals();"
```

**Why it matters legally, not just operationally:** `audit_log` holds actor, IP
and user agent. GDPR requires a defined retention period, and 24 months is what
[retention.md](../07_security_compliance/retention.md) commits to. A function
that never runs makes that commitment false.

---

## 12. Observability

```bash
docker compose exec control-plane sh -c 'curl -fsS -H "authorization: Bearer $STROOMLIJN_METRICS_TOKEN" localhost:4000/metrics | head'
```

**Expected:** Prometheus text, starting with `# HELP`. Without
`STROOMLIJN_METRICS_TOKEN` the endpoint does not exist at all — that is
deliberate, not a misconfiguration.

Import the dashboard and the alert rules from `infra/observability/` into
Grafana/Prometheus. Then **trigger one alert on purpose** and confirm it reaches
you. An alerting pipeline that has never fired is untested.

---

## 13. Finance preflight

```bash
npm run finance:preflight
```

**Expected:** every check green, or a named reason. This is the last gate before
anything touches money, and it is cheap to run again.

---

## 14. Verification before any customer

Every line is a command above, re-run and written down with its output.

- [ ] `https://app.stroomlijn.ai` serves the dashboard over valid TLS (step 7)
- [ ] `https://stroomlijn.ai` serves the site, `www.` redirects to it (step 7)
- [ ] `/api/health/deep` 200 with every required component ok (step 8)
- [ ] `/sw.js` sends `Cache-Control: no-cache` (step 9)
- [ ] `/manifest.webmanifest` sends `application/manifest+json` (step 9)
- [ ] Registration, login and 2FA enrolment all work end to end
- [ ] PostgreSQL is unreachable from the internet — **verify from another host**, do not assume
- [ ] A backup has run **and a restore has been rehearsed**, with both numbers written down (step 10)
- [ ] Both maintenance functions are scheduled and have run once (step 11)
- [ ] An alert has fired and reached a human (step 12)
- [ ] No secret appears in any log: `docker compose logs | grep -iE 'STROOMLIJN_(MASTER_KEY|JWT_SECRET|INTERNAL_TOKEN)=' ` returns nothing
- [ ] RLS tests pass against the production schema

---

## 15. Turning on the portal link from the website

The site deliberately does **not** link to the application. `portal.ts` leaves
`APP_URL` empty in a production build, so `HAS_PORTAL` is false, the *Inloggen*
control does not render, and `/inloggen` and `/aanmelden` 301 to `/contact`.
That is [W-05](../00_meta/website_merge_report.md): version B promised a portal
that did not exist. The mechanism is correct — what was missing until 2026-08-20
was the procedure that throws the switch.

**Do not run steps 2–4 before step 1 is true.** Doing so puts a dead *Inloggen*
button on the public site, which is W-05 again, in the same repository, by the
person who read the fix.

| # | Step | Who | Verify |
|---|---|---|---|
| 1 | `app.stroomlijn.ai` has an A/AAAA record and answers over TLS | **[FOUNDER]** | `curl -fsS -o /dev/null -w '%{http_code}' https://app.stroomlijn.ai/` → `200` |
| 2 | `STROOMLIJN_APP_URL=https://app.stroomlijn.ai` in the `.env` next to `docker-compose.yml`, then `docker compose build website && docker compose up -d website` | build | `docker compose exec website grep -rl 'app.stroomlijn.ai' dist/assets \| head -1` prints a file |
| 3 | Remove the two 301s in `client/src/routes.ts` (`/inloggen`, `/aanmelden` → `/contact`) and point them at the portal | code | `npm run build` in `stroomlijn-website`, then `grep -c inloggen dist/_redirects` → `0` |
| 4 | Verify in a browser | — | *Inloggen* appears in the header, in the mobile menu and in the footer; all three reach a login form; `/inloggen` no longer redirects; `/app` shows the three-step instructions instead of "het portaal staat nog niet online" |

**Rollback:** set `STROOMLIJN_APP_URL` back to empty and rebuild the `website`
service. `HAS_PORTAL` goes false and every portal-facing element disappears
again — that is what the flag is for.

---

## 16. Als de service worker stuk is

Lees dit vóórdat het nodig is, want als het nodig is, is het 23:00.

Een kapotte service worker kan zichzelf blijven serveren. Hij zit tussen de
browser en het netwerk, dus een nieuwe versie uitrollen helpt niet als de oude
weigert plaats te maken. De uitweg is daarom gebouwd vóór de worker zelf, en hij
heeft **geen build, geen image en geen deploy** nodig.

De worker haalt bij elke activatie `/sw-kill` op. Staat daar exact de tekst
`kill`, dan schrijft hij zichzelf uit, wist al zijn caches en herlaadt elke
pagina die hij bedient. Er wordt bewust géén `/sw-kill` meegeleverd.

**Zet de noodrem om:** voeg dit blok toe binnen `{$STROOMLIJN_SITE_HOST}` in
`infra/deploy/Caddyfile`, vóór `handle /api/*`:

```caddy
	handle /sw-kill {
		respond "kill" 200
	}
```

Daarna:

```bash
docker compose exec proxy caddy reload --config /etc/caddy/Caddyfile
curl -s https://app.stroomlijn.ai/sw-kill
```

**Verwacht:** exact `kill`, zonder witregel eromheen.

Elke bezoeker die de applicatie opent, wist dan zijn worker. Zodra de storing
verholpen is: haal het blok weg en herlaad Caddy opnieuw — anders vernietigt elke
nieuwe worker zichzelf meteen weer.

> **Waarom de controle naar de body kijkt en niet naar de statuscode.**
> `nginx.conf` eindigt op `try_files $uri $uri/ /index.html`, dus een afwezige
> `/sw-kill` geeft **200 met de HTML van het dashboard** en geen 404. Een
> controle op de statuscode zou de worker dus bij élke activatie opblazen. Die
> val is echt en hij is uitgetest, niet beredeneerd.

---

## 17. Updates

Tag → CI → staging → smoke test → approve → production → health check → roll back
if unhealthy.

```bash
git fetch --tags && git checkout v<new-tag>
docker compose build && docker compose up -d
curl -fsS https://app.stroomlijn.ai/api/health/deep | jq .ok    # → true
```

**Rollback:** `git checkout v<previous-tag> && docker compose up -d --build`.
This works for code. It does **not** undo a migration: migrations are
forward-compatible by rule (expand → migrate → backfill → switch → contract), and
a migration that cannot be rolled back forward is a migration that should not
have shipped.

Users mid-session are not interrupted: the new service worker installs and
waits, and the page offers one button that applies it
([DEC-023](../00_meta/decisions.md#dec-023)). Nobody is reloaded while approving
a payment.

---

## What this runbook does not cover

Customer onboarding ([customer_onboarding.md](customer_onboarding.md)) · incident
handling ([incident_response.md](../07_security_compliance/incident_response.md)) ·
scaling. None is needed before the first customer, and there is no first customer.
