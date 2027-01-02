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

Roles: **v** `viewer` (in the program: user), **o** `operator` (user who may manage access), **a** `admin` (administrator). Each includes the ones before it. A `custom` account has `rights` instead: 0, 1 (look) or 2 (change) for each of `doors`, `people`, `visitors`, `access`, `zones`, `plans`, `devices`, `cameras`, `recordings`, `events`, `attendance`; what only administrators may is never among them, except laying out what an area with 2 holds.

| Request | Role | |
|---|---|---|
| `GET state` | – | `defaultLogin`: whether the first password is still in use; `version` |
| `POST login` | – | sign in |
| `GET me`, `POST logout` | v | the own account |
| `PUT me` | v | change it: `old`, `name`, `password` (empty keeps it) |
| `GET live?since=&after=` | v | long poll: doors, terminals, new events, counts of today |
| `GET people` | v | everybody, without PIN and picture; `department` is the full way, `photo` and `features` say whether there are any, `face_state` is `none` when no face was found in the photo |
| `POST people/bulk` | o | `text` (CSV or JSON) or `rows`, `mode` (`both`, `add`, `update`), `missing: "stop"`, `dry: true` only reports; answers `total`, `added`, `changed`, `same`, `skipped`, `stopped`, `refused` |
| `POST people/export` | o | `format` (`csv`, `json`), `faces`, `ids` (empty: all) → `name`, `text`, `count` |
| `POST people/send`, `POST people/move` | o | `ids` (empty: all) to the terminals `sns`; `ids` to a `department` |
| `POST faces/check` | o | `photo`, `id` → `faces`, `hint`, `same`: somebody else with this face |
| `GET departments`, `POST`, `PUT /{id}`, `DELETE /{id}` | v, o | `parent`, `name`, `kind`, `code`, `place` |
| `GET people/{id}/photo` | o | face photo as Base64 |
| `POST people`, `PUT people/{id}`, `DELETE people/{id}` | o | |
| `POST people/{id}/pass`, `POST visitors/{id}/pass` | o | a QR pass: `minutes`, and `mail`, `subject`, `body` to send it; answers `text`, `svg`, `until` |
| `GET blocked`, `POST blocked`, `DELETE blocked/{card}` | o | lost cards: `card`, `reason` |
| `GET groups`, `GET schedules` | v | |
| `POST`, `PUT /{id}`, `DELETE /{id}` of `groups`, `schedules` | o | |
| `GET doors` | v | |
| `PUT doors/{id}` | a | `name`, `seconds`, `camera`, and `rule`: `open`, `lock` (schedules), `first`, `ways` (`face`, `card`, `password`, `finger`, `palm`, `qr`), `two`, `second` (group) |
| `POST lockdown` | o | `on`, `doors` (none: every door) |
| `POST doors/hold` | o | keeps doors open: `on`, `doors`, and `minutes` (0: until it is ended) or `from` and `until` (`YYYY-MM-DD HH:MM`); answers `doors`: how many, and `away`: names of doors that could not be reached. With `on` false it ends; without `doors`, for all |
| `GET plans`, `GET plans/{id}/picture` | v | |
| `POST plans`, `PUT plans/{id}`, `DELETE plans/{id}` | a | `name`, `level`, `width` (m), `walls`, `spots` (`kind`: `door`, `device`, `camera`, `zone` or `item`, that is furniture, parts of the building and planned devices; `id` or `sn` and `door`, `x`, `y` in thousandths, `z` in cm, `turn`, `model`, `size` in %), `picture` (Base64; empty removes it) |
| `POST doors/{id}/open`, `POST doors/{id}/quiet` | o | open; silence the alarm |
| `GET devices`, `GET devices/{sn}/commands` | v | |
| `POST devices/virtual` | a | a virtual terminal; with `osdp` a controller with virtual readers |
| `PUT devices/{sn}`, `DELETE devices/{sn}` | a | rename; remove |
| `POST devices/{sn}/approve`, `…/sync`, `…/reboot` | a | `approve` also takes what `people` takes |
| `POST devices/{sn}/people` | a | sends people down and lets them in at its doors: `people` is `groups` with `groups`, or `all` with the `name` of the group to put them in |
| `POST devices/{sn}/collect` | a | bring everybody registered at one of our face terminals here |
| `POST search`, `GET search` | a | search the network (`range`); what was found so far |
| `POST tap` | o | somebody stands before a virtual terminal: `sn`, `door`, `floor`, and `pin` with `way`, or `card`, or `qr` |
| `GET events?…` | v | the latest 500 that match, and how many there are |
| `POST devices/{sn}/happen` | o | something happens at a virtual terminal: `what` (`forced`, `held`, `closed`, `tamper`, `duress`, `exit`, `input`, `input-off`), `door` |
| `GET devices/{sn}/readers` | v | OSDP readers of a virtual controller |
| `GET events/{id}/picture` | v | |
| `GET zones` | v | areas, interlocks, fire alarms, lifts, guards, with the people inside or listed |
| `POST zones`, `PUT zones/{id}`, `DELETE zones/{id}` | a | `name`, `kind` (`area`, `interlock`, `fire`, `lift`, `guard`), `config` |
| `POST zones/{id}/guard` | o | `on` |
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
| `GET operators`, `DELETE operators/{id}` | a | accounts |
| `POST operators/{id}/master` | a | hand over as master; only the master may, and only the master changes administrators |
| `GET audit`, `GET logs` | a | what administrators did; what face terminals wrote down: `from`, `to`, `who`, `what`, `text`, `before`, `most` |
| `GET …/about`, `POST …/export` of `audit`, `logs` | a | how many, and by whom; all that match, the oldest first |
| `GET logfiles`, `PUT logfiles`, `POST logfiles/write` | a | `on`, `minutes`, `megabytes`, `keep`, `folder`, `kinds` (`events`, `audit`, `terminals`); write now |
| `POST operators`, `PUT operators/{id}` | a | `name`, `password` (empty keeps it on `PUT`), `role`, `rights` |
| `GET rules`, `POST rules`, `PUT rules/{id}`, `DELETE rules/{id}` | a | `name`, `active`, `config`: `events`, `classes`, `doors`, `schedule`, `pause`, `does` (`kind`: `mail`, `hook`, `open`, `lock`, `unlock`, `arm`, `disarm`, `fire`; `to`, `door`, `zone`) |
| `GET outbox` | a | mails and calls, and what became of them |
| `GET mail`, `PUT mail`, `POST mail/test` | a | the mail server: `host`, `port`, `how` (`starttls`, `tls`, `none`), `user`, `password`, `from`; a test to `to` |
| `GET directory`, `PUT directory`, `POST directory/test`, `POST directory/sync` | a | LDAP: `url`, `starttls`, `user`, `password`, `base`, `filter`, `pin`, `name`, `department`, `card`, `group`, `off`, `hours` |
| `GET database`, `PUT database`, `POST database/test`, `POST database/switch` | a | |
| `GET genetec`, `PUT genetec`, `GET genetec/entities`, `POST genetec/people` | a | |
| `POST demo` | a | examples, only while there are no people |

Filters of `events` and `attendance`: `from`, `to` (`YYYY-MM-DD`), `hourFrom`, `hourTo` (`HH:MM`), `class` (`granted`, `denied`, `alarm`, `info`), `door`, `person`, `department`, `text`, `picture=1`.

## What a webhook gets

A rule with `hook` sends `POST` with JSON: `rule`, `id`, `at`, `event`, `name`, `class`, `door`, `device`, `pin`, `person`, `note`. Any answer from 200 to 299 is a success; otherwise it is sent again later.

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
