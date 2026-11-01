FROM node:24-alpine

COPY . /app

WORKDIR /app

RUN npm ci --omit=dev
RUN mkdir /torrents /downloads

# qBittorrent API of the qbittorrent watcher
EXPOSE 8080

ENV PATH /app/node_modules/.bin:$PATH

CMD ["npm", "start"]