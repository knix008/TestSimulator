FROM node:latest
ADD . /app
WORKDIR /app
ENV DB_PASSWORD=Winter-Shop-2024!
RUN npm install
EXPOSE 22 8080
CMD ["node", "src/server.js"]
