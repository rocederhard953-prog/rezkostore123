FROM node:24-bookworm-slim

WORKDIR /usr/src/rezko-store
COPY package.json server.mjs ./
COPY lib ./lib
COPY public ./public

ENV HOST=0.0.0.0 \
    DB_PATH=/app/data/catalog.sqlite

EXPOSE 3000
CMD ["node", "server.mjs"]
