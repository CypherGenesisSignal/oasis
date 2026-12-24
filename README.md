# Oasis

Oasis is a local-first memory pool for people, models, and agents. It keeps memory on the device by default and provides an inspector for searching, curating, and preserving provenance.

## Phase II

Optional private shared pools, authenticated client permissions, a canonical memory API, and an MCP adapter extend the original local core. Nothing uploads automatically. See [the integration guide](docs/phase-ii-integrations.md) for configuration, migration, verified results, and limitations.

## Development

You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS

## License

Oasis is licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) for the full text.

Copyright 2026 Joe Kasper

## Citation and Zenodo metadata

Author: Joe Kasper. Affiliation: ZeroGrey Ops (Independent Researcher).

ORCID: [0009-0002-5200-4807](https://orcid.org/0009-0002-5200-4807).

Use [CITATION.cff](CITATION.cff) to cite Oasis. [.zenodo.json](.zenodo.json) contains the metadata for archiving a software release on Zenodo. When both files are present, Zenodo uses `.zenodo.json` for release archiving; keep the two files consistent. See [Zenodo's metadata documentation](https://help.zenodo.org/docs/vcs/describe-software/).

No DOI, repository URL, or release date is recorded yet. Add the verified values when the repository and Zenodo record exist.
