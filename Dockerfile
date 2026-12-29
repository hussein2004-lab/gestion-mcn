# Image utilisée par l'hébergeur. Les données vont sur le disque permanent monté dans /data.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production TZ=Africa/Abidjan
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
EXPOSE 3000
CMD ["node", "server/index.js"]
