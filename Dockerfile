FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY web/package*.json web/
RUN npm ci --prefix web
COPY web web
RUN npm run build --prefix web

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY server/package*.json server/
RUN npm ci --omit=dev --prefix server
COPY server server
COPY --from=build /app/web/dist web/dist
VOLUME /app/server/data
EXPOSE 8080
CMD ["node", "server/src/index.js"]
