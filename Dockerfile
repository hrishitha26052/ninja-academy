FROM node:24-alpine
WORKDIR /app
COPY package.json server.mjs characters.js index.html app.js style.css ./
ENV HOST=0.0.0.0
ENV PORT=8000
EXPOSE 8000
USER node
CMD ["npm", "start"]
