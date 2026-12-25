# Hearing about new upstream versions

`upstream-watch.yml` compares upstream's main with the version your site serves once a day, and opens an issue when they
differ. It deploys nothing and needs no secret. Put it in the `.github/workflows/` of a repository of your own and replace
`riffle.example.com`; [docs/DEPLOY.md](../../docs/DEPLOY.md) has the upgrade.
