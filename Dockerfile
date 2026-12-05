# One image: Factory server + UI, git, and the official claude and codex CLIs.
# The CLIs log in inside the container (their state lives in /data/home); Factory never reads their tokens.

FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npx vite build web && npm prune --omit=dev --ignore-scripts

FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates openssh-client \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g @anthropic-ai/claude-code @openai/codex \
  && git config --system safe.directory '*'
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/web/dist ./web/dist
COPY package.json ./
COPY server ./server
COPY shared ./shared
ENV HOST=0.0.0.0 PORT=4317 FACTORY_DATA_DIR=/data HOME=/data/home NODE_ENV=production
RUN mkdir -p /data/home /repos && chown -R node:node /data /repos
USER node
VOLUME ["/data"]
EXPOSE 4317
CMD ["node", "server/main.ts"]
