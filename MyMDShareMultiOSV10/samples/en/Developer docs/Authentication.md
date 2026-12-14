---
tags: [dev, api]
---
# Authentication

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  participant D as DB
  C->>S: POST /login
  S->>D: SELECT user
  D-->>S: row
  S-->>C: 200 token
```

```http
POST /v1/login
Content-Type: application/json

{ "user": "demo", "password": "****" }
```

On failure see [[Error codes]].
