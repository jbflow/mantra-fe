FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN git config --global --add url.https://github.com/.insteadOf ssh://git@github.com/ \
    && git config --global --add url.https://github.com/.insteadOf git@github.com: \
    && npm ci

COPY . .

CMD ["sh", "-c", "npm test && npm run build"]
