# The image tag must match the Playwright version in package.json.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p data reports && chown -R pwuser:pwuser data reports
USER pwuser
CMD ["npm", "start"]
