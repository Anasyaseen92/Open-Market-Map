# syntax=docker/dockerfile:1

# Build stage: compile TypeScript to dist/.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Dependencies stage: production packages only.
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Final image: no dev tools, no source, no API keys.
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY ui ./ui
COPY templates ./templates
RUN mkdir -p /app/maps && chown node:node /app/maps
USER node
VOLUME /app/maps
EXPOSE 4317
# The server listens on 127.0.0.1 by default, which cannot be reached from outside a container.
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["ui", "--host", "0.0.0.0", "--out", "/app/maps"]
