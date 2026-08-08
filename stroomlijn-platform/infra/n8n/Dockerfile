# =============================================================================
#  Stroomlijn AI - eigen n8n-image
#
#  Laag bovenop het officiele image van exact dezelfde versie als de gepinde
#  source in vendor/n8n (git tag n8n@2.33.4). Zo blijft de runtime traceerbaar
#  naar een commit, terwijl we onze eigen nodes en defaults meebakken.
#
#  Bouwen:  docker build -t stroomlijn/n8n:2.33.4 .
# =============================================================================
ARG N8N_VERSION=2.33.4
FROM n8nio/n8n:${N8N_VERSION}

USER root

# Eigen nodes/overrides van Stroomlijn. De map bestaat altijd, ook als hij
# (nog) leeg is - anders faalt COPY.
RUN mkdir -p /opt/stroomlijn/custom
COPY --chown=node:node custom/ /opt/stroomlijn/custom/

USER node

ENV N8N_CUSTOM_EXTENSIONS=/opt/stroomlijn/custom \
    N8N_DIAGNOSTICS_ENABLED=false \
    N8N_VERSION_NOTIFICATIONS_ENABLED=false \
    N8N_HIRING_BANNER_ENABLED=false \
    GENERIC_TIMEZONE=Europe/Amsterdam \
    TZ=Europe/Amsterdam

LABEL org.opencontainers.image.title="Stroomlijn n8n" \
      org.opencontainers.image.vendor="Stroomlijn AI" \
      org.opencontainers.image.version="${N8N_VERSION}" \
      org.opencontainers.image.source="https://github.com/n8n-io/n8n" \
      org.opencontainers.image.licenses="Sustainable Use License"
