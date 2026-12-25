Emma Commerce backend: a release for one Linux server (VPS)

Contents
  image.tar.gz   the application image (docker save, gzipped)
  compose.yaml   Postgres, Redis, migrations, API, worker, Caddy (HTTPS) and the nightly database dumps
  Caddyfile      HTTPS certificate and reverse proxy to the API
  emma.sh        the server script: init, deploy, rollback, backup, restore, owner, status, logs
  env.template   what init asks for, as a file for `emma.sh init --answers <file>`
  RELEASE.json   tag, commit, build time (UTC), image id, platform

Deploy it from the backend repository on Windows:
  npm run deploy -- vps <user@host>

Or by hand on the server, with the store in ~/emma:
  mkdir -p ~/emma/releases && tar -xf <this .tar> -C ~/emma/releases
  cd ~/emma && bash releases/<bundle directory>/emma.sh deploy releases/<bundle directory>

Then, on the server: ~/emma/emma.sh status | logs | backup | restore | rollback | owner

Server requirements and every step: docs/runbooks/deploy-vps.md in the backend repository.
