# Contributing to Clipki

Thank you for your interest in **Clipki** (formerly known as **Clipnu**).

Clipki is proprietary software (**All Rights Reserved**; see [LICENSE](LICENSE)). Changes to this repository are limited to authorized contributors and maintainers.

---

## Before You Begin

- Read the repository [README.md](README.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) to understand how the Chrome extension (`src/`), website (`website/`), and Cloudflare Worker backend (`backend/`) fit together.
- Never commit secrets, API keys, service-account credentials, `.env.local` files, or private tokens.
- Keep documentation changes isolated from product source code, deployment configurations, and environment variables unless explicitly planned.

## Development Workflow

1. Create a focused branch from the appropriate base branch agreed upon with the maintainer.
2. Keep pull requests small and scoped to a single concern (for example, documentation, a bug fix, or a specific feature).
3. Do not refactor unrelated identifiers (such as legacy internal `clipnu-*` CSS classes or symbols) inside unrelated changes.
4. Preserve local-first privacy guarantees: captured video and audio must never be sent to developer servers.

> **Note:** No formally documented branch-protection or release automation policy is stored in this repository. Confirm target branch and review requirements with the repository maintainer before merging or releasing.

## Code Quality Expectations

- **TypeScript & strictness:** Keep extension, website, and backend code type-safe with zero `tsc` errors in the package you modify.
- **Documentation accuracy:** Verify commands, routes, environment variable names, and feature availability against the actual codebase—not outdated reports.
- **Consistent branding:** Use **Clipki** in user-facing copy and documentation. Reference **Clipnu** only when explaining repository history or existing internal identifiers.
- **Security & privacy:** Follow the guidelines in [SECURITY.md](SECURITY.md). Do not expose internal infrastructure secrets or private URLs in issues, PRs, or docs.

## Testing Expectations

Run checks relevant to the package(s) you change. See [docs/TESTING.md](docs/TESTING.md) for the exact test suites and commands across:

- Chrome extension (`tests/*.test.mjs`)
- Cloudflare Worker backend (`backend/tests/worker.test.ts`)
- Product website (`website/` lint and TypeScript checks)

Include the exact commands run and their results in your pull request description.

## Pull Request Expectations

When opening a pull request, include:

- **Summary:** What changed and why.
- **Scope:** Which package(s) are affected (`src/`, `website/`, `backend/`, or `docs/`).
- **Verification:** Tests or checks executed (and any checks not run).
- **Screenshots:** Before/after visuals for UI or documentation presentation changes.
- **Risk notes:** Any impact on Chrome Web Store permissions, privacy claims, D1 migrations, or payment flows.

## Questions & Contact

For questions about contributing or access, contact `sahilbhatia2209@gmail.com` or visit [clipki.sahiluxd.com/contact](https://clipki.sahiluxd.com/contact).
