FROM node:20-alpine

WORKDIR /app

COPY apps/trigger-service/package.json ./package.json

RUN npm install --omit=dev

COPY apps/trigger-service/ .

EXPOSE 3000

CMD ["npm", "start"]
