// A customer page and its API, written the way it should not be.
const { exec } = require('child_process');
const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const cors = require('cors');

const app = express();
app.use(cors({ origin: '*' }));

app.get('/customers', (req, res) => {
  db.query(`SELECT * FROM customers WHERE name = '${req.query.name}'`, (err, rows) => res.json(rows));
});

app.get('/ping', (req, res) => {
  exec('ping -n 1 ' + req.query.host, (err, out) => res.send(out));
});

app.get('/calc', (req, res) => {
  res.send(String(eval(req.query.formula)));
});

app.get('/me', (req, res) => {
  const user = jwt.decode(req.headers.authorization);
  res.json(user);
});

function resetCode() {
  const token = Math.random().toString(36).slice(2);
  return token;
}

function fingerprint(password) {
  return crypto.createHash('md5').update(password).digest('hex');
}

app.listen(3000);
