FROM node:22-slim
WORKDIR /app
COPY package.json server.js index.html sw.js manifest.webmanifest icon-192.png icon-512.png ./
ENV DADOS=/dados PORT=3000
VOLUME /dados
EXPOSE 3000
CMD ["node","server.js"]
