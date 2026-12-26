# API

The server answers JSON under `http://127.0.0.1:8717/api/`. The page and the desktop program use nothing else, so other programs can do whatever they can.

## Signing in

```
POST /api/login   {"name": "admin", "password": "admin"}   →  {"token": "…", "defaultPassword": true, …}
```

`admin` / `admin` is the first account. `defaultPassword` is true until its password changes.

Send the token with every other request: `Authorization: Bearer <token>`. It is valid for 12 hours.

An error has a status and a reason: `400` wrong values, `401` sign in, `403` the role does not allow it, `404` missing, `409` conflict, `429` too many tries, `502` another system did not answer.

## Requests

Roles: **v** `viewer` (in the program: user), **o** `operator` (user who may manage access), **a** `admin` (administrator). Each includes the ones before it.

| Request | Role | |
|---|---|---|
| `GET state` | – | `defaultLogin`: whether the first password is still in use; `version` |
| `POST login` | – | sign in |
| `GET me`, `POST logout` | v | the own account |
| `PUT me` | v | change it: `old`, `name`, `password` (empty keeps it) |
| `GET live?since=&after=` | v | long poll: doors, terminals, new events, counts of today |
| `GET people` | v | everybody, without photo and PIN |
| `GET people/{id}/photo` | o | face photo as Base64 |
| `POST people`, `PUT people/{id}`, `DELETE people/{id}` | o | |
| `GET groups`, `GET schedules` | v | |
| `POST`, `PUT /{id}`, `DELETE /{id}` of `groups`, `schedules` | o | |
| `GET doors` | v | |
| `PUT doors/{id}` | a | `name`, `seconds`, `camera` |
| `POST doors/{id}/open`, `POST doors/{id}/quiet` | o | open; silence the alarm |
| `GET devices`, `GET devices/{sn}/commands` | v | |
| `POST devices/virtual` | a | a virtual terminal |
| `PUT devices/{sn}`, `DELETE devices/{sn}` | a | rename; remove |
| `POST devices/{sn}/approve`, `…/sync`, `…/reboot` | a | |
| `POST tap` | o | somebody stands before a virtual terminal: `sn`, `pin`, `door` |
| `GET events?…` | v | the latest 500 that match, and how many there are |
| `GET events/{id}/picture` | v | |
| `GET attendance?…` | v | first and last entry of each person and day |
| `GET cameras`, `GET cameras/discover`, `GET cameras/{id}/frame` | v | list; search the network; a picture |
| `POST cameras`, `PUT cameras/{id}`, `DELETE cameras/{id}` | a | |
| `POST assistant` | v | a question in everyday words |
| `GET settings` | v | |
| `PUT settings`, `PUT ai` | a | retention; AI service |
| `GET operators`, `DELETE operators/{id}`, `GET audit` | a | accounts; what they changed |
| `POST operators`, `PUT operators/{id}` | a | `name`, `password` (empty keeps it on `PUT`), `role` |
| `GET database`, `PUT database`, `POST database/test`, `POST database/switch` | a | |
| `GET genetec`, `PUT genetec`, `GET genetec/entities`, `POST genetec/people` | a | |
| `POST demo` | a | examples, only while there are no people |

Filters of `events` and `attendance`: `from`, `to` (`YYYY-MM-DD`), `hourFrom`, `hourTo` (`HH:MM`), `class` (`granted`, `denied`, `alarm`, `info`), `door`, `person`, `department`, `text`, `picture=1`.

## A terminal that registers people

Terminals speak on port 8718, not here. One of them, the face terminal of the camera program, uses an addition to the Push protocol. With its token it sends

```
POST /iclock/cdata?SN=…&table=tabledata&tablename=user&count=1
user pin=5001<TAB>name=…<TAB>enrolled=1<TAB>consent=1
```

and then the photo as Base64 in the table `biophoto`. The server creates the person without any group. It refuses a pin that belongs to another name.

## Starting the programs

```
myofficestation-server  [--data folder] [--host 127.0.0.1] [--port 8717]
                        [--terminal-host 0.0.0.0] [--terminal-port 8718]
                        [--database address] [--standby address] [--reset-admin]
myofficestation-web     [--host 127.0.0.1] [--port 8716] [--server http://127.0.0.1:8717] [--page folder]
myofficestation-camera  [--list] [--source name|0|1…|test] [--name N] [--host H] [--port 8719]
                        [--rtsp 8554] [--user admin] [--password P] [--data folder]
MyOfficeStationCamera   [--port 8719] [--rtsp 8554] [--data folder] [--background]
```

`--reset-admin` sets the first account back to `admin` / `admin`; stop the server first. `myofficestation-camera` has no window and is always an IP camera; what is not given comes from the settings made in the window of `MyOfficeStationCamera`.

Database addresses hold passwords, and other people on a computer can see command lines: use the variables `STATION_DATABASE` and `STATION_STANDBY`, or the settings page, instead of the options.
