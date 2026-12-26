# craft-script, changed

This is the crate `craft-script` 0.73.0 of the project at the address in `solid/Cargo.toml`, under MIT or Apache-2.0 (the licence files are beside this one).

What was changed for MyDraftCAD:

- `Cargo.toml`: the versions stand here, and the JavaScript interpreter is not a dependency. It is written in C, so the engine could not be built for the browser with Rust alone.
- `src/ts/mod.rs`: uses `unavailable.rs`, which refuses to run TypeScript, on every target.
- The tests were left out.
