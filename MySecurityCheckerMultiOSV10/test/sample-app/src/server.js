const express = require('express');
const { exec } = require('child_process');
const crypto = require('crypto');

const app = express();
const jwtSecret = 'sample-shop-signing-secret-1';

app.get('/ping', (req, res) => {
  exec('ping -c 1 ' + req.query.host, (error, out) => res.send(out));
});
app.get('/hello', (req, res) => {
  res.send('<h1>Hello ' + req.query.name + '</h1>');
});
app.get('/run', (req, res) => res.send(String(eval(req.query.code))));

const token = () => Math.random().toString(36);
const digest = (text) => crypto.createHash('md5').update(text + jwtSecret).digest('hex');

app.listen(8080, '0.0.0.0');
module.exports = { token, digest };
