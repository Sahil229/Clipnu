## Summary

Briefly describe what this pull request does and why it is needed.

## Changes

- List the key changes made in this PR.
- Note which package(s) are affected: Chrome extension (`src/`), website (`website/`), backend (`backend/`), or documentation/CI (`docs/`, `.github/`).

## Testing

- [ ] Backend checks passed (`cd backend && npm run typecheck && npm test`) — or N/A
- [ ] Website checks passed (`cd website && npm run lint && npx next typegen && npx tsc --noEmit && CF_PAGES=1 npm run build`) — or N/A
- [ ] Extension checks passed (`npx tsc --noEmit && npm run build`) — or N/A
- [ ] Relevant test suites verified (include any manual checks performed)

## Risks

Describe any potential risks, edge cases, privacy/permission impacts, or breaking changes.

## Deployment impact

- **Chrome extension:** None / Requires Chrome Web Store submission
- **Website (Cloudflare Pages):** None / Rebuilds static export (`website/out`)
- **Backend Worker (`clipki-api`) & D1:** None / Requires manual deployment or migration
- **Billing / Payments:** None / Describe impact on feature flags or providers
