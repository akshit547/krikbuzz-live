# Stage 1: Build React (Vite) production bundle
FROM node:22-alpine AS client-build
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2: Production Node.js API + WebSocket Hub serving built client
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY server/package*.json ./server/
RUN cd server && npm ci --omit=dev
COPY server/src ./server/src
COPY --from=client-build /app/client/dist ./client/dist

EXPOSE 4000
CMD ["node", "server/src/index.js"]
