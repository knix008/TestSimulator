# AppImage runtimes

The program at the front of every AppImage: it mounts the image behind it and starts `AppRun`.
These are the published binaries of https://github.com/AppImage/type2-runtime, release `20251108`,
packed with `xz -9e`. SHA-256 of each one unpacked (checked by `core/tests/appimage.rs`):

| File | SHA-256 |
|---|---|
| runtime-x86_64 | 2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d |
| runtime-aarch64 | 00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444 |
| runtime-armhf | e9060d37577b8a29914ec12d8740add24e19ff29012fb1fa0f60daf62db0688d |
| runtime-i686 | e72ea0b140a0a16e680713238a6f30aad278b62c4ca17919c554864124515498 |

MIT; the libraries linked into them are named in `LICENSE`.
