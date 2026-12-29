# Security Policy

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, use GitHub's **Private Vulnerability Reporting** feature on the repository's **Security** tab (`https://github.com/outnote-app/outnote/security/advisories/new`).

Please include:
- A clear description of the vulnerability and potential impact
- Steps to reproduce (or a minimal proof of concept)
- The affected OutNote version and operating system

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Security Design Notes

- **Credentials:** API tokens and SSO session cookies are stored in the native OS keyring (Windows Credential Manager / macOS Keychain), with a `0600` fallback file on targets without a keyring.
- **Origin isolation:** Outline auth headers and cookies are stripped on any cross-origin redirect or presigned cloud storage upload URL.
- **Releases & supply chain:** All releases are built via GitHub Actions and published only after human review.
