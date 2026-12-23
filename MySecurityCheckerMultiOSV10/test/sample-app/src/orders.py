import hashlib
import os
import pickle
import sqlite3
import subprocess

import requests
import yaml

DB_PASSWORD = "Winter-Shop-2024!"


def find_order(db: sqlite3.Connection, name: str):
    return db.execute("SELECT * FROM orders WHERE name = '" + name + "'").fetchall()


def backup(folder: str):
    subprocess.call("tar czf backup.tgz " + folder, shell=True)
    os.system("scp backup.tgz " + folder)


def load(data: bytes):
    return pickle.loads(data)


def settings(text: str):
    return yaml.load(text)


def password_hash(password: str) -> str:
    return hashlib.md5(password.encode()).hexdigest()


def price(url: str):
    return requests.get(url, verify=False).json()
