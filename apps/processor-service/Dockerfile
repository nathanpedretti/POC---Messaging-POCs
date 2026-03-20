FROM node:20-alpine

WORKDIR /app

COPY apps/processor-service/package.json ./package.json

RUN npm install --omit=dev

COPY apps/processor-service/ .

EXPOSE 4000

CMD ["npm", "start"]
