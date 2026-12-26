FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY scripts/embed.js scripts/embed.js
RUN node scripts/embed.js /app/mini
COPY . .
RUN mkdir -p /app/data && chown node:node /app/data
ENV DATA_DIR=/app/data EMBED_PATH=/app/mini PORT=8080 NODE_ENV=production
USER node
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=4s --start-period=45s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","start.js"]
