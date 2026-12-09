# Contributing

Thanks for your interest in Relody Studio. Bug reports, ideas and pull requests are welcome.

## Before you start

- For larger changes, open an issue first so we can agree on the approach.
- Security problems: follow [SECURITY.md](SECURITY.md), not the public tracker.
- Be kind: this project follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Development

```powershell
npm run setup
npm start
npm test
```

Keep changes focused, add or update tests in `tests/` where it makes sense, and make sure
`npm test` passes. New interface text goes into both `src/locales/en.js` and `src/locales/tr.js`.

## Licensing of contributions

By submitting a contribution you confirm that you wrote it or otherwise have the right to
submit it, and you agree that it is licensed under the project's [MIT License](LICENSE)
(or, for files that carry a different license header, under that license).

Do not add code, models, samples or other material that you are not allowed to share, and
do not attach copyrighted recordings to issues. Short, self-made test clips are fine.
New third-party dependencies or models must have a license compatible with MIT and be
listed in `resources/licenses/THIRD_PARTY_NOTICES.txt` (`npm run notices`).
