<!--
Thanks for contributing! A few things that help this land quickly (CONTRIBUTING.md has more):
- Rebase on main rather than merging main in.
- Security fixes go through a private advisory first (SECURITY.md), not a public pull request.
- A maintainer takes a first look, usually within a week. CI on a first pull request runs once a
  maintainer approves it.
-->

## What and why

<!-- What changes, for whom, and why. Link the issue: "Fixes #123". -->

## How it was tested

<!-- `npm run check` (typecheck and unit tests), and what you checked by hand: which simulator,
     emulator or device, iOS or Android, against Slatebox Cloud or a self-hosted server.
     Screenshots or a short clip for anything visible. -->

## Checklist

- [ ] `npm run check` passes locally; new behavior in `src/lib/` has a unit test.
- [ ] Anything visible was tried on iOS, Android or both (say which above), with screenshots.
- [ ] The README or `[Unreleased]` in CHANGELOG.md is updated if people will notice the change.
- [ ] No keys, tokens, keystores, signing files, server settings or personal data are included.
- [ ] Every commit is signed off (`git commit -s`) under the [Developer Certificate of Origin](https://developercertificate.org).
