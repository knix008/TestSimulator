# MyLaTeX server guide

`MyLaTeX-Web-1.0.0.zip`, made by `build-web`, holds the server and the page. One program gives out the page, keeps accounts and documents, typesets, and joins those who write together. No database is needed.

## Start it

1. Unpack the ZIP into a folder
2. Run `mylatex-server`. It prints its address. The first time it also prints a **code** for the administrator's account
3. Open the address in a browser and make the first account with a name, a password and the code. This account is the administrator's

For yourself alone, on your own computer, use `mylatex-server --local`. It has no accounts and accepts no connections from other computers.

## Settings

| Command line | Environment | Meaning | Default |
|---|---|---|---|
| `--port 1580` | `MYLATEX_PORT` | The port | 1580 |
| `--host 0.0.0.0` | `MYLATEX_HOST` | The address it listens on | 127.0.0.1 |
| `--data folder` | `MYLATEX_DATA` | Where accounts and documents are kept | `data` beside the program |
| `--site folder` | `MYLATEX_SITE` | Where the files of the page are | `site` beside the program |
| `--local` | | For one person | |

To **back up**, copy the folder `data`. Deleted documents stay in `data/deleted`.

## Open it to others

The server speaks plain HTTP. Before you open it to a network, put a proxy that speaks HTTPS in front of it, so that passwords and documents do not travel in the clear. An example for nginx:

```nginx
server {
    listen 443 ssl;
    server_name tex.example.org;
    ssl_certificate     /etc/ssl/tex.pem;
    ssl_certificate_key /etc/ssl/tex.key;
    client_max_body_size 64m;

    location / {
        proxy_pass http://127.0.0.1:1580;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 600s;
    }
}
```

Writing together does not work without the `Upgrade` lines.

## Safety

- LaTeX written by others can write only to the folders meant for it. It cannot start other programs
- A document that reads files outside its project gets no result. On Linux the reading itself is stopped, so **Linux** is the best choice for a server that is open to others
- If the system cannot hold it in like this, the server refuses to typeset. On Linux that takes a kernel with Landlock (5.13 or newer)
- Making an account oneself is off at first. It can be switched on in **Tools → Account**
- Only the administrator changes packages

## Fonts

The users work with the fonts installed on the server. NanumMyeongjo and NanumGothic come with it for Korean. For others, install them on the server or put them into a folder `fonts` of the project.
