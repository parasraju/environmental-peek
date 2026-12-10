# environmental-peek

<p align="center">
  <img src="assets/banner.svg" alt="environmental-peek" width="720">
</p>

<p align="center">Safely inspect <code>.env</code> files without leaking secrets.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/environmental-peek"><img alt="npm version" src="https://img.shields.io/npm/v/environmental-peek"></a>
  &nbsp;
  <a href="https://www.npmjs.com/package/environmental-peek"><img alt="npm downloads per month" src="https://img.shields.io/npm/dm/environmental-peek"></a>
  &nbsp;
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/npm/l/environmental-peek"></a>
  &nbsp;
  <a href="https://github.com/parasraju/environmental-peek"><img alt="GitHub top language" src="https://img.shields.io/github/languages/top/parasraju/environmental-peek"></a>
</p>

## Why

`envpeek` prints the keys in a `.env` file and masks secret values. You can check the file, diff it against `.env.example`, or generate `.env.example`.

Secret values stay masked unless you pass `--show`.

## Screenshot

<p align="center">
  <img src="assets/screenshot.png" alt="envpeek output with secret values masked" width="432">
</p>

This is `environmental-peek` 0.5.1 reading a local `.env`.

## Install

Install the package to get the `envpeek` and `environmental-peek` commands.

```bash
npm install -g environmental-peek
```

Run it without a global install.

```bash
npx envpeek
```

## Usage

```bash
envpeek                              # Inspect .env in the current directory
envpeek .env.local                   # Inspect one file
envpeek -f ./config/.env             # Pass the path with --file
cat .env | envpeek -                 # Read from stdin
envpeek example .env -o .env.example # Write .env.example
envpeek example .env --style dummy   # bracket (default), dummy, or empty
envpeek example .env --json          # JSON placeholders, not secret values
envpeek check .env                   # Duplicates, quotes, types, URLs, ports
envpeek check .env --strict          # Also fail on placeholder values
envpeek diff .env.example .env       # Compare the base file to the target file
```

`-o` leaves an existing file unchanged unless you pass `--force`. `check` exits 1 when it finds errors. `diff` exits 1 when the files differ. `example` does not print secret values, including when you pass `--show`.

| Flag | Description |
|------|-------------|
| `-f, --file <path>` | Env file. Default is `.env`. |
| `--example` | Same as the `example` subcommand. |
| `-o, --output <path>` | Write `example` output to a file. |
| `--force` | Allow `-o` to overwrite that file. |
| `--filter <query>` | Keep keys or values that contain the text. |
| `-k, --key <name>` | Show one key. |
| `--show`, `--raw` | Print secret values, and print a warning. |
| `--json` | Print JSON. Secrets stay masked by default. |
| `--no-color` | Turn off color. `NO_COLOR` does the same. |
| `--quiet` | Print warnings and errors only. |
| `--sort` | Sort keys alphabetically. |
| `--strict` | Make `check` fail on placeholder values. |
| `--style <name>` | `bracket`, `dummy`, or `empty`. |
| `-h, --help` | Show help. |
| `-v, --version` | Show the version. |

A line `export KEY=value` is read as `KEY`.

## Features

- Masks secret-like keys, values that look like credentials, and multiline values. Other values, such as `PORT`, are printed as written.
- Builds `.env.example` from `.env` and keeps comments, blank lines, and non-secret defaults.
- Checks duplicate keys, unclosed quotes, types, URLs, ports, and leftover placeholders.
- Diffs two env files. The first path is the base.
- Prints one JSON document from `example --json`, with placeholders for sensitive keys.
- Has no runtime dependencies.

## License

[MIT](LICENSE)
