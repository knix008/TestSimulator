"""A small order service, written the way it should not be."""
import hashlib
import os
import pickle
import sqlite3

import requests
import yaml
from flask import Flask, redirect, request

app = Flask(__name__)


@app.route("/orders")
def orders():
    db = sqlite3.connect("shop.db")
    # The customer's text becomes part of the command.
    rows = db.execute("SELECT * FROM orders WHERE customer = '" + request.args["customer"] + "'")
    return {"orders": rows.fetchall()}


@app.route("/invoice")
def invoice():
    os.system("print-invoice " + request.args["number"])
    return "printed"


@app.route("/cart", methods=["POST"])
def cart():
    return str(pickle.loads(request.data))


@app.route("/settings", methods=["POST"])
def settings():
    return yaml.load(request.data)


@app.route("/rates")
def rates():
    return requests.get("https://rates.example/today", verify=False).text


@app.route("/after-login")
def after_login():
    return redirect(request.args["next"])


def password_hash(password):
    return hashlib.md5(password.encode()).hexdigest()


if __name__ == "__main__":
    app.run(host="0.0.0.0", debug=True)
