FROM node:22-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY tsconfig*.json vite.config.ts tailwind.config.js postcss.config.js ./
COPY src ./src
COPY electron ./electron
COPY api ./api
RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-electron ./dist-electron
EXPOSE 47821
CMD ["node", "dist-electron/src/backend/startStandalone.js"]
