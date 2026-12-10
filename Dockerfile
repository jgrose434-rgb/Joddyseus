# The site is one Node process with no npm packages.
# Node 24 is the first long-term release with the built-in SQLite that src/db.ts uses.
FROM node:24-slim

WORKDIR /app

# PORT is only a default: a host that sets PORT wins (Render sets 10000).
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/var/data/app.db

COPY package.json ./
COPY profile.json ./
COPY src ./src
COPY public ./public

EXPOSE 3000

# The host checks this path to know the app is up.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.ts"]
