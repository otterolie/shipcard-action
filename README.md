# shipcard action

Checks how your built site will look when someone shares a link to it, and whether search engines and AI assistants can
read it. The results go on the pull request, before the change is live.

It runs [shipcard](https://github.com/otterolie/shipcard) on your build folder and gives you:

- **One comment on the pull request**, updated on every push, with the score and the top fix for each page.
- **Annotations** on the source files that need a change.
- **A page of card previews** for 11 platforms, one click from the comment.
- **A failed check** when you ask for one.

See it on a [sample pull request](https://github.com/otterolie/shipcard-action/pull/1).

## Use it

```yaml
name: Link previews

on: pull_request

permissions:
  contents: read
  pull-requests: write # for the comment

jobs:
  shipcard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - run: npm ci
      - run: npm run build
      - uses: otterolie/shipcard-action@v1
        with:
          target: ./dist
          site-url: https://example.com
          fail-on: fail
```

shipcard needs Node 22 or newer. If you already have a `shipcard.config.json`, leave out `target`, `site-url` and
`fail-on` and the action uses that file.

## Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `target` | from config | Built site folder, `.html` file, live URL or sitemap URL |
| `working-directory` | `.` | Folder to run in, such as `apps/web` |
| `fail-on` | from config, or never | `fail` or `warn` |
| `baseline` | | Saved report. The job then fails only on new issues or score drops |
| `site-url` | | Production origin |
| `offline` | `true` | Check local files only. Ignored when `target` is a URL |
| `args` | | Extra [CLI arguments](https://github.com/otterolie/shipcard#readme), one per line |
| `comment` | `true` | Keep one updating comment. Needs `pull-requests: write` |
| `comment-key` | | A different value per run, when one pull request checks several sites |
| `annotations` | `true` | Show issues on the source files |
| `preview` | `true` | Upload the card previews and link them |
| `sarif` | `false` | Send results to GitHub code scanning. Needs `security-events: write` |
| `version` | `0.12` | shipcard version or npm range |

Outputs: `score` (0 to 100), `passed` (`true` or `false`) and `preview-url`.

## Fail only on new problems

Save a report of the site as it is now, commit it, and later pull requests fail only if they make things worse:

```bash
npx @otterolie/shipcard ./dist --offline --baseline shipcard-baseline.json --update-baseline
```

```yaml
      - uses: otterolie/shipcard-action@v1
        with:
          target: ./dist
          baseline: shipcard-baseline.json
```

## Several sites in one pull request

Give each run its own `comment-key`, or they will overwrite each other's comment and preview:

```yaml
      - uses: otterolie/shipcard-action@v1
        with:
          working-directory: apps/docs
          target: ./dist
          comment-key: docs
```

## Pull requests from forks

GitHub gives these a read-only token, so the action cannot comment. The report is in the job summary instead, and the
annotations, preview and failed check still work.

## License

MIT
