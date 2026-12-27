FROM node:24-slim

WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci --include=dev --quiet
COPY . ./
RUN npm run build:data && npm run build \
    && npm prune --omit=dev --quiet

ENV NODE_ENV=production
EXPOSE 8080
# On Apify (APIFY_IS_AT_HOME set) run the Actor; otherwise run the Streamable HTTP MCP server on $PORT.
CMD ["sh", "-c", "if [ -n \"$APIFY_IS_AT_HOME\" ]; then exec node dist/src/main.js; else exec node dist/src/mcp-server.js --http; fi"]
