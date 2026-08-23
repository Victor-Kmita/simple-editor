FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY --from=build /app/public ./public
COPY server ./server
RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 8787
CMD ["node", "server/index.js"]
