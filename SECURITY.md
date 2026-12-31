# Security Policy

Thank you for helping keep **Clipki** (formerly known as **Clipnu**) and its users safe.

---

## Reporting a Vulnerability

If you discover a security vulnerability or privacy issue in the Clipki Chrome extension, website, or backend API, **do not open a public GitHub issue**.

Instead, report it privately by emailing:

- **Email:** `sahilbhatia2209@gmail.com`
- **Subject:** `[Security] Clipki — <brief description>`

Please include, where possible:

1. A clear description of the vulnerability and its potential impact.
2. Steps to reproduce (or a minimal proof of concept).
3. The affected component (for example: Chrome extension, website, or API) and version.
4. Any suggested remediation or mitigation, if you have one.

## Responsible Disclosure Guidelines

- **No public disclosure before resolution:** Allow reasonable time to investigate, verify, and deploy a fix before sharing vulnerability details publicly.
- **No unauthorized testing:** Do not access, modify, or exfiltrate user data, payment records, or production/staging accounts that do not belong to you.
- **Minimize impact:** Avoid destructive actions, denial-of-service attempts, or automated scanning against live services.

## Response Expectations

Reports are reviewed on a best-effort basis. Once received, you should expect an acknowledgment and follow-up as investigation progresses.

## Privacy-Conscious Security Architecture

Clipki follows a local-first security and privacy model:

- Video recording, cropping, subtitle rendering, and clip export occur **locally inside the user's browser**. Captured media is not uploaded to developer servers.
- Extension code, styles, and fonts are bundled locally with no remote executable code.
- Sensitive credentials (payment secrets, webhook secrets, API keys) must never be committed to source control or placed in client-side environment variables.

## Supported Versions

Only the latest published extension release (`0.1.1` in `manifest.json`) and active website/API deployments receive security updates.
