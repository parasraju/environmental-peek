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

`envpeek` prints the keys in a `.env` file and masks secret values. You can check the file, diff it against `.env.example`, generate `.env.example`, scan a whole project, emit a JSON Schema, browse interactively, watch for changes, and wire it into git.

Secret values stay masked unless you pass `--show`.

## What's New in 1.0

Version 1.0 adds five big capabilities — still with **zero runtime dependencies**:

| Feature | Command | What it does |
|---------|---------|--------------|
| 🔍 **Project scan** | `envpeek scan [dir]` | Recursively finds every `.env*` file, aggregates keys, and flags the same key set to different values across files. |
| 📐 **JSON Schema** | `envpeek schema [file]` | Generates a JSON Schema (draft-07) with type inference — ports, booleans, numbers, URIs, e-mails. Secrets are never included. |
| 🌿 **Git integration** | `envpeek git diff \| history \| pre-commit` | Compare local `.env` with the committed version, browse its git history, and block secrets from being committed. |
| 🖥️ **Interactive TUI** | `envpeek tui [file]` | Browse env vars with arrow keys, filter with `/`, reveal a value with `Enter`, and toggle secrets with `s`. |
| 👀 **Watch mode** | `envpeek watch [file]` | Re-renders live (table or `check` validation) whenever the env file changes, with debounce. |

```bash
envpeek scan ./my-project            # 4 files • 19 variables • conflicts flagged
envpeek schema .env -o env.schema.json --strict
envpeek git diff .env                # local vs HEAD
envpeek git pre-commit               # safety hook
envpeek tui .env                     # interactive
envpeek watch .env --command check   # live validation (--command peek|check)
```

New flags: `--recursive` / `--no-recursive`, `--depth <n>`, `--limit <n>`, `--interval <ms>`, `--command peek|check`.

## Screenshot

<p align="center">
  <img src="assets/screenshot.png" alt="envpeek output with secret values masked" width="432">
</p>

This is `environmental-peek` reading a local `.env`.

## Install

Install the package to get the `envpeek` and `environmental-peek` commands.

```bash
npm install -g environmental-peek
```

Run it without a global install.

```bash
npx environmental-peek
```

## Usage

```bash
# Inspect
envpeek                              # Inspect .env in the current directory
envpeek .env.local                   # Inspect one file
envpeek -f ./config/.env             # Pass the path with --file
cat .env | envpeek -                 # Read from stdin

# Generate
envpeek example .env -o .env.example # Write .env.example
envpeek example .env --style dummy   # bracket (default), dummy, or empty
envpeek example .env --json          # JSON placeholders, not secret values
envpeek schema .env -o env.schema.json   # Generate JSON Schema (draft-07)
envpeek schema .env --strict         # Mark every key as required

# Validate
envpeek check .env                   # Duplicates, quotes, types, URLs, ports
envpeek check .env --strict          # Also fail on placeholder values
envpeek diff .env.example .env       # Compare the base file to the target file

# Project-wide
envpeek scan                         # Find every .env* file under the current dir
envpeek scan ./my-project            # Scan a specific directory
envpeek scan --json                  # Machine-readable aggregate report
envpeek scan --depth 4               # Limit recursion depth

# Git
envpeek git diff                     # Local .env vs committed HEAD version
envpeek git history .env.production  # Git log for an env file
envpeek git pre-commit               # Pre-commit safety checks

# Interactive
envpeek tui                          # Browse .env with arrow keys
envpeek watch .env                   # Live-reload on file changes
envpeek watch .env --interval 500    # Debounce in milliseconds
```

`-o` leaves an existing file unchanged unless you pass `--force`. `check` exits 1 when it finds errors. `diff` and `git diff` exit 1 when the files differ. `git pre-commit` exits 1 when a check fails. `example` does not print secret values, including when you pass `--show`.

### Commands

| Command | Description |
|---------|-------------|
| *(none)* | Inspect an env file (default `.env`). |
| `diff <base> [target]` | Compare two env files. First path is the base. |
| `example [file]` | Generate `.env.example` with placeholders. Alias: `gen-example`. |
| `check [file]` | Validate types, URLs, ports, placeholders, duplicates, quoting. Alias: `lint`. |
| `scan [dir]` | Recursively find `.env*` files and aggregate them, with cross-file conflict detection. |
| `schema [file]` | Generate a JSON Schema (draft-07) with inferred types. |
| `git diff [file]` | Compare the working-tree env file against the committed `HEAD` version. |
| `git history [file]` | Show `git log` history for an env file. |
| `git pre-commit` | Run pre-commit checks (see below). |
| `tui [file]` | Interactive terminal UI for browsing an env file. |
| `watch [file]` | Watch an env file and re-display on change. |

### Flags

| Flag | Description |
|------|-------------|
| `-f, --file <path>` | Env file. Default is `.env`. |
| `--example` | Same as the `example` subcommand. |
| `-o, --output <path>` | Write `example` or `schema` output to a file. |
| `--force` | Allow `-o` to overwrite that file. |
| `--filter <query>` | Keep keys or values that contain the text. |
| `-k, --key <name>` | Show one key. |
| `--show`, `--raw` | Print secret values, and print a warning. |
| `--json` | Print JSON. Secrets stay masked by default. |
| `--no-color` | Turn off color. `NO_COLOR` does the same. |
| `--quiet` | Print warnings and errors only. |
| `--sort` | Sort keys alphabetically. |
| `--strict` | Make `check` fail on placeholders; make `schema` mark keys required. |
| `--style <name>` | `bracket`, `dummy`, or `empty`. |
| `--recursive` / `--no-recursive` | Scan: recurse into subdirectories (default on). |
| `--depth <n>` | Scan: maximum directory depth (default 10). |
| `--limit <n>` | Git history: maximum commits to show (default 10). |
| `--interval <ms>` | Watch: debounce interval in milliseconds (default 300). |
| `-h, --help` | Show help. |
| `-v, --version` | Show the version. |

A line `export KEY=value` is read as `KEY`.

### Interactive TUI keys

| Key | Action |
|-----|--------|
| `↑` / `↓` or `j` / `k` | Move selection. |
| `Enter` | Toggle reveal for the selected value. |
| `/` | Enter filter mode. |
| `Esc` | Leave filter mode, or quit. |
| `s` | Toggle reveal for all secrets. |
| `?` | Show help overlay. |
| `q` / `Ctrl+C` | Quit. |

### Git pre-commit checks

`envpeek git pre-commit` fails (exit 1) when any of these is true:

1. A `.env*` file other than `.env.example` is staged.
2. A staged `.env.example` contains a value that looks like a real secret.
3. `.env` is not listed in `.gitignore`.

Add it to your hook, for example `.git/hooks/pre-commit`:

```bash
#!/bin/sh
npx environmental-peek git pre-commit || exit 1
```

### JSON Schema

`schema` infers types from values:

- `PORT` and `*_PORT` → `integer` with `minimum: 1, maximum: 65535`
- `true` / `false` → `boolean`
- integers → `integer`, decimals → `number`
- `scheme://…` → `string` with `format: "uri"`
- e-mail addresses → `string` with `format: "email"`
- everything else → `string`

Sensitive keys never include their value as an example; they get a description asking you to provide your own. Non-secret values are included under `examples`.

## Features

- Masks secret-like keys, values that look like credentials, and multiline values. Other values, such as `PORT`, are printed as written.
- Builds `.env.example` from `.env` and keeps comments, blank lines, and non-secret defaults.
- Checks duplicate keys, unclosed quotes, types, URLs, ports, and leftover placeholders.
- Diffs two env files. The first path is the base.
- Scans a project for every `.env*` file, aggregates keys, and flags the same key set to different values across files.
- Generates a JSON Schema (draft-07) with type inference for validation tooling.
- Compares your local env file against the committed `HEAD` version, and checks git history.
- Provides pre-commit checks that keep real `.env` files out of commits.
- interactive TUI and a live watch mode.
- Prints one JSON document from `example --json`, with placeholders for sensitive keys.
- Has no runtime dependencies.

## License

[MIT](LICENSE)
