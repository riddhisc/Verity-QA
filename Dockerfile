# The image tag must match the Playwright version in package.json.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
# tini is a tiny init program. It passes shutdown signals on and cleans up leftover browser processes.
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# package-lock.json makes every build install exactly the same versions. Create it once with: npm install --package-lock-only
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else echo "No package-lock.json: installing without it." && npm install --omit=dev; fi
COPY . .
RUN mkdir -p data reports && chown -R pwuser:pwuser data reports
USER pwuser
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["tini", "--"]
CMD ["npm", "start"]
