# Security policy

## Reporting a vulnerability

Please report security problems privately. Do not open a public issue, discussion or pull request
for them.

- **Preferred:** a private report through GitHub:
  [Report a vulnerability](https://github.com/Slatebox/slatebox-viewer/security/advisories/new).
  Only the maintainers see it, and we can work on the fix with you in a private fork.
- **Or:** the contact form at https://slatebox.com/contact, starting the message with "Security".

Say what you found, how to reproduce it, and what it lets someone do. This covers the Slatebox
mobile app for iOS and Android in this repository: sign-in (OAuth 2.1 with PKCE, the redirect and
the callback checks), how tokens are stored and revoked, the offline cache, links that open the app,
photo upload, and the read-only canvas. A problem in the server side (the token endpoint, the
`/api/v1/viewer` actions, the relay) goes to
[Slatebox/slatebox](https://github.com/Slatebox/slatebox/security/advisories/new); if you are not
sure which, report it here.

## What happens next

- We aim to acknowledge a report within 3 business days and to tell you within 10 business days
  whether we can reproduce it and how we plan to fix it.
- We keep you posted while we fix it, and agree on a disclosure date with you. We ask for up to 90
  days before details are made public.
- Fixes ship as a new store release. We publish a GitHub security advisory, request a CVE where one
  applies, and credit you unless you would rather we didn't.

## Supported versions

| Version | Supported |
| --- | --- |
| The newest release in the App Store and Google Play (1.0.x today) | Yes |
| Older versions | No: update the app from the store |

## Testing rules

Only test against your own account and slates, or a Slatebox you run yourself. Do not read or
change other people's data, and do not degrade the service for others (no denial-of-service tests,
no spam, no social engineering of staff or users). Research done in good faith within these rules
is welcome, and we will not pursue it.
