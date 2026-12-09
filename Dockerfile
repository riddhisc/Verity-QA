# The image tag must match the Playwright version in package.json.
# Stage 1 builds the React interface. It needs the build tools, which the final image does not keep.
FROM mcr.microsoft.com/playwright:v1.63.0-noble AS ui
WORKDIR /build
# package-lock.json makes every build install exactly the same versions. Create it once with: npm install --package-lock-only
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else echo "No package-lock.json: installing without it." && npm install; fi
COPY web ./web
COPY public/style.css ./public/style.css
RUN npm run build:ui

# Stage 2 is the running server.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
# tini is a tiny init program. It passes shutdown signals on and cleans up leftover browser processes.
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else echo "No package-lock.json: installing without it." && npm install --omit=dev; fi
COPY . .
COPY --from=ui /build/web-dist ./web-dist
RUN mkdir -p data reports && chown -R pwuser:pwuser data reports
USER pwuser
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["tini", "--"]
CMD ["npm", "start"]
