# Changelog

Changes to the Slatebox mobile app that people will notice. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow the store version in
`app.config.js`. Each store submission is tagged `vX.Y.Z` and gets a GitHub release with these notes.

## [Unreleased]

The first store release, 1.0.0, is being prepared.

### Added

- Your team's slates on iOS and Android: a native slate list with search, Mine/Team, pull to
  refresh, sections by age, and a long press to share.
- Sign-in through the system browser with OAuth 2.1 and PKCE, against Slatebox Cloud or your own
  self-hosted Slatebox; each server keeps its own sign-in, and signing out revokes it.
- The slate canvas, read-only, drawn by the SlateboxJS engine, with pan and pinch.
- Present plays the slate's deck, the same one the web plays, with its camera frames and title cards.
- Live updates: an open slate redraws when someone edits it on the web.
- Offline: the last list and the 25 slates you opened most recently stay on the phone.
- Photos: take or choose a photo and add it to a slate you can edit. The server removes its
  metadata, the location included.
- Account: help and support, the privacy policy, and deleting your account.
- On a tablet, the welcome screen, the slate list and the account sheet keep a readable width
  in the middle of the screen.
- Join by phone: a clearer scanner (a frame to aim at, a light, one buzz when it reads a code),
  Recent rooms to open a room again with one tap, and a buzz when a question opens or results come in.
- Room notifications: after you join, choose to be told when a new question opens or your host
  reveals the results. Off in classroom rooms; turn them off any time from the room.
