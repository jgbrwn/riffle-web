# Workflows of the reference site

For a repository of your own with your `wrangler.jsonc` and this repository as the submodule `riffle-web`. Put them in
its `.github/workflows/`, replace `riffle.example.com`, and set the secret `CLOUDFLARE_API_TOKEN` (see
[docs/DEPLOY.md](../../docs/DEPLOY.md) for its permissions) and the variable `CLOUDFLARE_ACCOUNT_ID`.

- `deploy.yml` deploys the Worker when your config or the pinned code changes.
- `upstream-deploy.yml` builds new upstream commits, compares them with native Riffle, tests them at `/next`, then
  serves them.
