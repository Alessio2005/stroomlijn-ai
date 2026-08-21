# syntax=docker/dockerfile:1
#
# De marketingsite.
#
# Bewust géén nginx zoals bij het dashboard. De site heeft twee dingen nodig die
# een kale bestandserver niet vanzelf doet, en die staan al in `server/index.js`:
#
#   - een onbekend adres geeft **404** met de Nederlandse foutpagina. Versie B
#     gaf daar `index.html` met status 200, waardoor elke typefout een
#     indexeerbare pagina werd (W-14). Er is een CI-stap die dit bewaakt.
#   - de oude adressen van versie A geven een 301 naar hun opvolger.
#
# Dat opnieuw uitdrukken in nginx-regels zou dezelfde logica op een tweede plek
# zetten, in een taal waarin de CI-stap hem niet kan toetsen. Node staat er toch
# al voor de build; hem laten staan kost ~50 MB image en nul denkwerk.
#
# De site is statisch en anoniem: geen database, geen sessie, geen geheimen.
# Daarom staat er ook geen env_file bij in docker-compose.yml — op één na, en
# die is een build-argument.

FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Het adres van het portaal wordt hier in de bundel gebakken (Vite bakt élke
# VITE_-variabele in de uitvoer, zie client/src/portal.ts). Leeg laten betekent
# dat de site niet naar een portaal linkt — precies wat W-05 verlangt zolang
# `app.stroomlijn.ai` nog geen A/AAAA-record heeft. Dit is de schakelaar uit
# stap 2 van de procedure in docs/08_operations/implementation.md.
ARG VITE_STROOMLIJN_APP_URL=""
ENV VITE_STROOMLIJN_APP_URL=$VITE_STROOMLIJN_APP_URL

RUN npm run build

# -----------------------------------------------------------------------------

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

# Alleen de uitvoer en de server. Geen node_modules: `server/index.js` gebruikt
# uitsluitend de standaardbibliotheek — dat was bij het schrijven een keuze en
# hier is het de opbrengst.
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
