# Contributing to OutNote

Thanks for helping improve OutNote!

## Development Setup

1. Install **Node.js 22+**, **pnpm**, and **Rust stable** (`rustup`).
2. Clone the repository and run `pnpm install`.
3. Run the core engine test suite (works on headless Linux without WebKit):
   ```bash
   cargo fmt --all -- --check
   cargo clippy -p outnote-core --all-targets -- -D warnings
   cargo test -p outnote-core
   ```
4. Run frontend checks:
   ```bash
   pnpm typecheck
   pnpm test
   pnpm build
   ```
5. To test the UI in a regular browser without Tauri installed, run `pnpm dev`. It automatically boots with an in-memory demo workspace.
6. To test the native desktop shell, run `pnpm tauri dev`.

## Guidelines

- Keep `crates/outnote-core` completely free of GUI/Tauri dependencies so it remains easy to test and reuse.
- Write focused unit tests for new parsing, storage, sync, or provider logic.
- Never forward auth headers (`Authorization` or `Cookie`) across origins during HTTP redirects or presigned uploads.
- Keep commit messages concise using Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- Open pull requests against `main` and ensure all CI checks (`rust-core`, `frontend`, `build-windows`) pass.
