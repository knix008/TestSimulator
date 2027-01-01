# Weather note

A small command-line tool that tells you each morning, in one line, what the weather will be and whether to take an umbrella.

## Install

```sh
git clone https://example.com/weather-note.git
cd weather-note
python -m pip install .
```

## Use

```sh
weather-note --city London --at 07:30
```

```text
London  cloudy  12°  high 18°  take an umbrella
```

| Option    | Meaning                | Default  |
| --------- | ---------------------- | :------: |
| `--city`  | name of the city       | required |
| `--at`    | when to tell you       |  07:00   |
| `--quiet` | only when it will rain |   off    |

## Folders

```text
weather-note/
├─ src/        the program
├─ tests/      the tests
└─ README.md   this page
```

## Contributing

If you find something to fix, open an issue first. Please run `python -m pytest` before sending code.

## License

MIT
