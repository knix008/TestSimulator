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
| `POST devices/virtual` | a | a virtual terminal; with `osdp` a controller with virtual readers |
| `PUT devices/{sn}`, `DELETE devices/{sn}` | a | rename; remove |
| `POST devices/{sn}/approve`, `…/sync`, `…/reboot` | a | |
| `POST tap` | o | somebody stands before a virtual terminal: `sn`, `pin`, `door`, `floor` |
| `GET events?…` | v | the latest 500 that match, and how many there are |
| `POST devices/{sn}/happen` | o | something happens at a virtual terminal: `what` (`forced`, `held`, `closed`, `tamper`, `duress`, `exit`, `input`, `input-off`), `door` |
| `GET devices/{sn}/readers` | v | OSDP readers of a virtual controller |
| `GET events/{id}/picture` | v | |
| `GET zones` | v | areas, interlocks, fire alarms, lifts, with the people inside or listed |
| `POST zones`, `PUT zones/{id}`, `DELETE zones/{id}` | a | `name`, `kind` (`area`, `interlock`, `fire`, `lift`), `config` |
| `POST zones/{id}/alarm` | o | `on`, `drill`; answers `away`: doors that did not hear it |
| `POST zones/{id}/forgive`, `PUT muster/{id}` | o | count `pin` as not inside; mark somebody as `safe` |
| `GET visitors` | v | |
| `POST visitors`, `PUT`, `DELETE visitors/{id}`, `POST visitors/{id}/arrive`, `…/leave`, `…/cancel`, `GET …/phone` | o | |
| `GET attendance/report?from=&to=&department=&person=` | v | every day and the sums, at most 93 days |
| `GET attendance?…` | v | first and last entry of each person and day, without rules |
| `GET shifts` | v | shifts, holidays, leave |
| `POST shifts`, `PUT`, `DELETE shifts/{id}`, `PUT holidays` | a | |
| `POST leaves`, `DELETE leaves/{id}`, `POST stamps` | o | leave; an entry added by hand, with `reason` |
| `PUT cameras/{id}/record` | a | `record`: `event`, `always` or empty |
| `GET recordings?camera=&day=&event=`, `GET recordings/{id}/frames?from=&most=`, `GET recordings/{id}/avi?from=` | o | the list; pictures; the film in pieces |
| `DELETE recordings/{id}` | a | |
| `GET certificate`, `PUT certificate` | a | HTTPS: `on`, `only`, `make`, or `certificate` and `key` (PEM) |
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
                        [--tls folder | --certificate file --key file] [--server-certificate file]
myofficestation-controller  --server http://server:8718 --reader host:port[/address[/key]] …
                        [--sn serial] [--data folder] [--certificate file.pem]
myofficestation-camera  [--list] [--source name|0|1…|test] [--name N] [--host H] [--port 8719]
                        [--rtsp 8554] [--user admin] [--password P] [--data folder]
MyOfficeStationCamera   [--port 8719] [--rtsp 8554] [--data folder] [--background]
```

`--tls` makes a certificate in that folder the first time and serves HTTPS only. `--server-certificate` names the certificate (PEM) of a server that made its own. Each `--reader` of the controller is a door, in this order.

`--reset-admin` sets the first account back to `admin` / `admin`; stop the server first. `myofficestation-camera` has no window and is always an IP camera; what is not given comes from the settings made in the window of `MyOfficeStationCamera`.

Database addresses hold passwords, and other people on a computer can see command lines: use the variables `STATION_DATABASE` and `STATION_STANDBY`, or the settings page, instead of the options.
