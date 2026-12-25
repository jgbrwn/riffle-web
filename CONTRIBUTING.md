# Contributing

- **Riffle itself is upstream**: the solvers, the server code and the page are
  [rwt-9829/riffle](https://github.com/rwt-9829/riffle). This repository is what puts them in a browser.
- **Changes to upstream code** go in `patches/` as small `git format-patch` files, each fit to be offered upstream. The
  build stops when one no longer applies, or when upstream's page gains inline code (the CSP refuses it).
- **Before a pull request**: the commands under *Build and test* in the README. Changes to `engine/`, `patches/` or the
  toolchain need `test/parity.sh`.
- Keep the properties in [SECURITY.md](SECURITY.md): one origin, no inline code, no cookies, no secrets.
- By contributing you agree that your work is licensed GPL-3.0-or-later.
