# Deploy your own

You end up with Riffle at your own address, every solve in your visitors' browsers and Cloudflare only serving files.

You need a Cloudflare account with R2 enabled, a domain on it (or a `workers.dev` address), what the README's *Build and
test* lists, and an API token limited to: Account · Workers Scripts: Edit, Workers R2 Storage: Edit; Zone (your domain
only) · Workers Routes: Edit, DNS: Edit.

```sh
git clone https://github.com/jgbrwn/riffle-web && cd riffle-web
(cd worker && npm ci)
export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...
alias wr="npx --prefix $PWD/worker wrangler"

# 1. Your config, outside this repository. Set main and assets.directory to this checkout, add
#    "account_id", and "routes": [{ "pattern": "riffle.example.com", "custom_domain": true }].
#    Optional page counts: "analytics_engine_datasets": [{ "binding": "STATS", "dataset": "riffle_web" }].
mkdir -p ../my-riffle && cp worker/wrangler.jsonc ../my-riffle/

# 2. Files
wr r2 bucket create riffle-web
scripts/build.sh && scripts/upload.sh

# 3. The Worker, then the version to serve
wr deploy --config ../my-riffle/wrangler.jsonc
wr r2 object put riffle-web/next --file build/version --remote       # try it at /next
wr r2 object put riffle-web/current --file build/version --remote    # serve it at /
```

An upgrade is the build, the upload and the last two lines. A rollback is writing an older version's name to `current`.
No deploy either way. The reference site is upgraded by hand; `examples/github-actions/upstream-watch.yml` opens an issue
when upstream has something new.

**Check:** `crossOriginIsolated` is `true` in the console, and `engine/solve.wasm` arrives with `Content-Encoding: br`.
If a Transform Rule or another Worker on the domain removes COOP or COEP, the solver cannot start.
