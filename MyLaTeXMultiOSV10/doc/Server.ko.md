# MyLaTeX 서버 안내

`build-web`이 만든 `MyLaTeX-Web-1.0.0.zip`에 서버와 화면이 모두 들어 있습니다. 프로그램 하나가 화면을 내주고, 계정과 문서를 보관하고, 조판하고, 함께 쓰는 사람들을 이어 줍니다. 데이터베이스는 필요 없습니다.

## 켜기

1. ZIP을 풀 폴더에 풉니다
2. `mylatex-server`를 실행합니다. 주소가 창에 나옵니다. 처음에는 관리자 계정을 만들 때 쓸 **코드**도 나옵니다
3. 브라우저에서 그 주소를 열고 이름, 암호, 코드를 넣어 첫 계정을 만듭니다. 이 계정이 관리자입니다

혼자 자기 컴퓨터에서만 쓴다면 `mylatex-server --local`로 켭니다. 계정 없이 바로 쓰며, 다른 컴퓨터에서는 접속할 수 없습니다.

## 설정

| 명령줄 | 환경 변수 | 뜻 | 기본값 |
|---|---|---|---|
| `--port 1580` | `MYLATEX_PORT` | 포트 | 1580 |
| `--host 0.0.0.0` | `MYLATEX_HOST` | 접속을 받을 주소 | 127.0.0.1 |
| `--data 폴더` | `MYLATEX_DATA` | 계정과 문서를 두는 곳 | 실행 파일 옆 `data` |
| `--site 폴더` | `MYLATEX_SITE` | 화면 파일이 있는 곳 | 실행 파일 옆 `site` |
| `--local` | | 혼자 쓰기 | |

**백업**은 `data` 폴더를 복사하면 됩니다. 지운 문서는 `data/deleted`에 남습니다.

## 여러 사람에게 열기

서버는 HTTP로만 말합니다. 바깥에 열 때는 HTTPS를 맡는 프록시를 앞에 두세요. 암호와 문서가 그대로 오가지 않게 하기 위해서입니다. nginx의 예입니다.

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

`Upgrade` 줄은 함께 쓰기에 꼭 필요합니다.

## 안전

- 다른 사람이 쓴 LaTeX는 정해진 폴더에만 쓸 수 있는 상태에서 실행합니다. 외부 프로그램은 실행하지 못합니다
- 프로젝트 밖의 파일을 읽는 문서는 결과를 내주지 않습니다. Linux에서는 읽기 자체를 막으므로, 바깥에 여는 서버는 **Linux**를 권합니다
- 운영체제가 이런 격리를 지원하지 않으면 서버는 조판을 거절합니다. Linux에서는 Landlock이 있는 커널(5.13 이상)이 필요합니다
- 스스로 계정 만들기는 처음에 꺼져 있습니다. **도구 → 계정**에서 켤 수 있습니다
- 패키지는 관리자만 바꿉니다

## 글꼴

사용자는 서버에 설치된 글꼴을 씁니다. 한글 글꼴로 나눔명조와 나눔고딕이 들어 있습니다. 더 필요하면 서버에 설치하거나, 프로젝트의 `fonts` 폴더에 넣으세요.
