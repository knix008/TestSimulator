The TRELLIS.2 program for Windows: trellis.cpp v0.9.1 (MIT).

trellis-cli.exe is built by `npm run build:trellis` and is not kept in git. Its
libraries (ggml and NVIDIA's, about 700 MB) are downloaded by the engine when
TRELLIS.2 is first used. Without this program the app still works: the engine
then uses the published v0.8.1 build, which cannot give a finished model a new
texture.
