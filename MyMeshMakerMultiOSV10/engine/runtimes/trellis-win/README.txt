The TRELLIS.2 program for Windows: trellis.cpp v0.9.1 (MIT) with ggml (MIT).

trellis-cli.exe and ggml*.dll are built by `npm run build:trellis` and are not
kept in git (ggml-cuda.dll is over 200 MB). Without them the app still works:
the engine downloads the published v0.8.1 build instead, which cannot give a
finished model a new texture.
