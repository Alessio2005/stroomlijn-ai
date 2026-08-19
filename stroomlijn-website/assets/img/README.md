# Beeldmateriaal — vier bronnen, acht slots

De vier JPEG's in deze map zijn de **bron**. Ze staan in versiebeheer. Alles wat
de site laadt staat in `client/public/img/` en wordt daaruit gegenereerd door
`scripts/build-images.mjs`; die map staat bewust *niet* in versiebeheer, want
9,7 MB afgeleide bestanden horen niet in een repository.

```bash
npm run images     # bouwt alleen wat veranderd is (manifest-hash)
```

## De bronnen

| Bestand | Afmeting | Bytes | Opmerking |
|---|---|---:|---|
| `hero.jpg` | 1920×947 | 73.614 | Redelijk schoon |
| `flow.jpg` | 1920×947 | 165.775 | Meeste detail van de vier |
| `beam.jpg` | 1920×947 | 48.280 | **47 kB voor dit formaat** — zichtbare blokvorming in de donkere verlopen |
| `texture-curve.jpg` | 1920×947 | 73.533 | Zachte verlopen, gevoelig voor banding |
| `favicon.svg` | — | 651 | Origineel van versie A; het favicon in gebruik staat in `client/public/` |

## Het recept

Per slot, in deze volgorde — herstellen vóór vergroten, want andersom vergroot je
de artefacten die je wilde wegwerken:

1. **Uitsnede** per slot, zodat geen twee pagina's hetzelfde beeld tonen.
2. **Mediaanfilter** (radius 1) tegen de JPEG-blokken in de donkere helft.
3. **Zwartpunt optillen** (`lift`) en **gamma** omhoog: de middentonen dragen het
   beeld in plaats van de gradient-overlay. Dit is §7.2 stap 3 en de reden dat de
   overlay in de CSS veel dunner kon.
4. **Korrel** (gaussisch, via soft-light) — verbergt banding beter dan meer blur.
5. **Schalen** naar 3840 breed met Lanczos3, één keer verscherpen, daarna
   terugschalen naar elke breedte.
6. **Exporteren** als AVIF + WebP + JPEG op 640, 960, 1280, 1920, 2560, 3840.

De pijplijn faalt hard wanneer een AVIF boven budget komt (120 kB op 1920w,
260 kB op 3840w). Dat is een fout, geen waarschuwing: de oplossing is krapper
snijden, niet de kwaliteit verlagen.

> **Eerlijk over het opschalen.** §7.2 vraagt om een model-based upscaler. Die is
> hier niet gebruikt: er is er geen beschikbaar in deze omgeving, en een
> AI-upscaler zou bovendien detail *verzinnen* dat in een 47 kB-bron niet zit.
> Wat er staat is Lanczos3 met herstel vooraf en één verscherping achteraf. De
> varianten tot en met 1920 dragen echt brondetail; 2560 en 3840 zijn
> interpolatie en bestaan alleen om op HiDPI-schermen niet zacht te ogen. Zie het
> merge-rapport.

## De mapping

| Slot | Bron | Gebruikt op | 3840-formaat | AVIF 640 | AVIF 1920 | AVIF 3840 | WebP 1920 | JPEG 1920 |
|---|---|---|---|---:|---:|---:|---:|---:|
| `home-hero` | `hero.jpg` | `/` — hero | 3840×2015 | 2.526 | 7.007 | 19.301 | 35.694 | 70.799 |
| `home-model` | `flow.jpg` | `/` — sectie Het model | 3840×2367 | 10.807 | 32.722 | 68.001 | 104.616 | 157.481 |
| `home-exception` | `beam.jpg` | `/` — sectie Uitzonderingen | 3840×2368 | 1.878 | 9.753 | 52.611 | 73.068 | 111.901 |
| `home-cta` | `texture-curve.jpg` | `/` — afsluitende CTA | 3840×2184 | 2.781 | 9.235 | 24.617 | 33.996 | 70.527 |
| `hero-hoe-het-werkt` | `flow.jpg` | `/hoe-het-werkt` — hero | 3840×2166 | 9.838 | 30.541 | 62.636 | 95.890 | 142.209 |
| `hero-uitzonderingen` | `beam.jpg` | `/uitzonderingen` — hero | 3840×2565 | 1.979 | 21.312 | 72.661 | 99.514 | 139.440 |
| `hero-integraties` | `texture-curve.jpg` | `/integraties` — hero | 3840×2870 | 1.714 | 6.614 | 28.811 | 48.336 | 102.135 |
| `hero-beveiliging` | `hero.jpg` | `/beveiliging` — hero | 3840×2806 | 1.286 | 5.089 | 20.813 | 37.372 | 89.347 |

Elke bron draagt twee slots, met een andere uitsnede en een andere gradatie.
`flow.jpg` is het zwaarst omdat het het meeste detail heeft; `beam.jpg` schaalt
het slechtst omdat de bron het dunst is.

Grootste AVIF op 1920w: **32.722 B** tegen een budget van 122.880 B.
Grootste AVIF op 3840w: **72.661 B** tegen een budget van 266.240 B.

Daarnaast genereert de pijplijn:

| Bestand | Formaat | Bytes | Waarvoor |
|---|---|---:|---|
| `og-image.jpg` | 1200×630 | 30.633 | Deelkaart, uit de gegradeerde hero met het woordmerk erop |
| `apple-touch-icon.png` | 180×180 | 2.110 | Startscherm op iOS |

Totaal gegenereerd: **9,65 MB** over 146 bestanden.

## Pagina's zonder beeld

`/prijzen`, `/over-ons`, `/contact` en de drie juridische pagina's hebben een
lichte hero zonder foto. Dat is een keuze uit §5.3: een donker vlak moet een
beeld of een verlicht productpaneel bevatten, nooit vlakke kleur. Waar geen beeld
past, wordt het vlak licht.

## Wat níet gebeurd is

Geen nieuwe fotografie, geen stockbeeld, geen AI-generatie (besluit D-B). Wat
hier staat is wat er al was.
