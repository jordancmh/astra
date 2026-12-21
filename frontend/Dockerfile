# Stage 1: Angular V20 Production Build
FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Local src/environments/environment.ts is excluded via .dockerignore; provide stub target for Angular fileReplacements
RUN cp src/environments/environment.prod.ts src/environments/environment.ts \
    && npm run build -- --configuration=production

# Stage 2: Nginx Alpine SPA & API Reverse Proxy
FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/astra-frontend/browser /usr/share/nginx/html

RUN cat <<'EOF' > /docker-entrypoint.d/40-inject-mapbox-token.sh
#!/bin/sh
set -eu
ESCAPED_TOKEN=$(printf '%s' "${MAPBOX_ACCESS_TOKEN:-}" | sed 's/\\/\\\\/g; s/"/\\"/g')
printf 'window.__ASTRA_ENV__ = { MAPBOX_ACCESS_TOKEN: "%s" };\n' "$ESCAPED_TOKEN" > /usr/share/nginx/html/env.js
chmod 644 /usr/share/nginx/html/env.js
EOF
RUN chmod +x /docker-entrypoint.d/40-inject-mapbox-token.sh

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:80/ || exit 1
