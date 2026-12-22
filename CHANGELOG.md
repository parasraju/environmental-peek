# Changelog

All notable changes to this project will be documented in this file.

## [1.0.2] - 2026-12-22

### Fixed
- Use `npx environmental-peek` in the README and CLI help so npm resolves the correct package. The installed `envpeek` command alias is unchanged.
- Build the CLI before running publish-time tests, so publishing works from a clean checkout.

## [1.0.1] - 2026-12-18

### Changed
- Docs: add "What's New in 1.0" section to README and fix `package-lock.json` version to match package release

## [1.0.0] - 2026-12-18

### Added
- `envpeek scan [dir]` — recursively discover `.env*` files, aggregate keys, and detect cross-file conflicts (`--recursive`, `--depth`, `--json`)
- `envpeek schema [file]` — generate a JSON Schema (draft-07) with type inference (port, boolean, integer, number, URI, e-mail); sensitive values never emitted (`--strict`, `-o`)
- `envpeek git diff [file]` — compare local env file against committed `HEAD`
- `envpeek git history [file]` — show git log history for an env file (`--limit`)
- `envpeek git pre-commit` — pre-commit checks: no `.env*` files staged, no secrets in staged `.env.example`, `.env` in `.gitignore`
- `envpeek tui [file]` — interactive terminal UI (arrows/j/k, `/` filter, `Enter` reveal, `s` show all, `?` help, `q` quit)
- `envpeek watch [file]` — live-reload on file changes with debounce (`--interval`, `--command peek|check`)

### Changed
- Version bumped to 1.0.0
- README updated with all 1.0.0 commands, flags, TUI keys, and git hook setup

## [0.5.1] - 2026-11-21

### Added
- README: 'Stop catting your .env file' safe-inspection walkthrough — check .env masked instead of printing secrets.
- SEO: 1 new keyword (`mask-secrets`)

## [0.5.0] - 2026-11-16

### Added
- Format validation in `check`: duplicate keys, and bad quoting (unclosed quotes, mismatched quotes, trailing characters after a closing quote)
- SEO: 2 new keywords (`dotenv-validation`, `env-validation`) and a README validation section

## [0.4.0] - 2026-11-13

### Added
- JSON output for `example` (`envpeek example .env --json`, including `-o` file output and `--style` support)
- SEO: 2 new keywords (`json`, `json-output`) and a README JSON section

## [0.3.0] - 2026-11-11

### Added
- `--example` flag alias for the `example` subcommand (`envpeek --example [file]`)
- `-o, --output <path>` file output for `example` with a default no-clobber guard and `--force` to overwrite existing files

### Changed
- SEO and documentation: updated `package.json` description, added 8 search keywords (`.env`, `variables`, `config`, `secret-management`, `env-example`, `dotenv-example`, `env-file`, `env-vars`), and structured `README.md` headings and comparison table

## [0.2.1] - 2026-11-03

### Changed
- Docs: add trust-first README with real masked sample output, verified commands, and local-only security guarantee
- Packaging: add repository, homepage, bugs, and keywords metadata to package.json

## [0.2.0] - 2026-10-22

### Added
- Environment drift diffing engine (`envpeek diff <base> [target]`)
- Template generator (`envpeek example [file]`) to produce clean `.env.example` files
- Environment validator and linter (`envpeek check [file]` and `--strict`)
- Key search and filtering (`--filter <query>`, `-k, --key <name>`)
- Value-level secret detection (AWS, GitHub, Stripe, Slack, OpenAI, JWT, Private Keys) and Shannon entropy calculation

## [0.1.1] - 2026-09-17

### Changed
- Docs: remove legacy alias note from README install

## [0.1.0] - 2026-09-17

### Added
- Initial release of `environmental-peek` (alias `envpeek`)
- Safe `.env` parsing with custom parser (quotes, comments, whitespace, multiline)
- Heuristic secret detection (case-insensitive, 20+ patterns)
- Masking system with prefix preservation and full mask for short/multiline secrets
- Terminal table formatter with color, icons, summary
- JSON output (`--json`) with masked secrets by default
- `--show` / `--raw` to reveal values with warning
- `--file` / `-f` and positional file argument
- `--no-color`, `NO_COLOR` and `FORCE_COLOR` support
- `--quiet`, `--sort` flags
- `--help`, `--version`
- STDIN support via `envpeek -` / `cat .env | envpeek -`
- Programmatic API: `parseEnv`, `maskValue`, `detectSecret`, `formatTable`, `formatJson`
- Cross-platform path handling
- 82 tests, strict TypeScript, tsup build
- Renamed from `envpeek` to `environmental-peek` for npm availability (GitHub: `parasraju/environmental-peek`)
