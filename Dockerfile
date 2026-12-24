FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir /data && chown node /data
COPY src ./src
COPY public ./public
COPY scripts ./scripts
USER node
VOLUME /data
EXPOSE 3000
CMD ["npm", "start"]
