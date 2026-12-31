# archsmith

Turn plain-text descriptions into clean draw.io architecture diagrams that follow your style and learn from your edits.

archsmith takes a small YAML **diagram spec** (groups, services and the flows between them) and produces a laid-out `.drawio` file using the vendor icons that ship with draw.io. It's built for cloud deployment diagrams, data platforms and AI reference architectures, including ones that mix AWS, Azure and GCP.

> Status: early. This is the deterministic core (`spec -> layout -> .drawio`) with `archsmith studio`, a local page where you change a spec by chatting with Claude while the draw.io preview redraws. You can rate diagrams and chat replies, and lessons you accept from that feedback guide the chat. A library of starting diagrams, importing existing drawings and conventions are planned. See `openspec/`.

## Install

Requires Node.js 20 or newer to run, and [Bun](https://bun.sh) to install and build.

```sh
git clone <this repository> && cd archsmith
bun install
bun run build
bun link        # puts `archsmith` on your PATH
```

## Quick start

Write a spec, `checkout.arch.yaml`:

```yaml
title: Checkout AI assistant
direction: left-to-right

groups:
  gateway: { label: AI Gateway }
  compute: { label: Compute }
  storage: { label: Storage }

nodes:
  apim:    { service: azure-apim, group: gateway }
  api:     { service: aws-lambda, group: compute, label: Checkout API }
  llm:     { service: azure-openai, group: compute }
  docs:    { service: aws-s3, group: storage, label: Product docs }
  vectors: { service: azure-ai-search, group: storage }

flows:
  - { from: apim, to: api, step: 1 }
  - { from: api, to: llm, step: 2, label: prompt }
  - { from: api, to: vectors, step: 3, label: retrieve }
  - { from: docs, to: vectors, label: index nightly }
```

Render it:

```sh
archsmith render checkout.arch.yaml          # writes checkout.drawio
```

Then open `checkout.drawio` in [draw.io](https://www.drawio.com) (desktop, web or the VS Code extension).

## Studio

To see the drawing while you write the spec:

```sh
archsmith studio checkout.arch.yaml
```

This opens a page at `http://127.0.0.1:4321/` with a draw.io preview of the spec and a chat with Claude. Describe a change ("add a queue between the API and the database") and Claude edits the spec while the preview redraws. The YAML editor opens with **Spec**. Changes stay unsaved until you press Ctrl+S (Cmd+S on macOS). Rate the diagram or a reply with the thumbs, and turn your ratings into lessons for the chat from **Feedback**. Stop the studio with Ctrl+C.

The chat needs Claude credentials: run `ant auth login`, set `ANTHROPIC_API_KEY`, or set `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) to use a Claude subscription. The rest of the studio works without them. The studio needs internet access for the preview and the chat. See [the studio guide](docs/studio.md).

## Commands

```sh
archsmith render <spec-file> [--output <path> | -o -] [--catalog <file>]...
archsmith studio <spec-file|dir> [--port <number>] [--no-open] [--catalog <file>]... [--feedback-dir <dir>]
                 [--host <address>] [--allowed-host <name>]...
archsmith catalog list [--vendor <vendor>] [--role <role>] [--kind node|group] [--all] [--json] [--catalog <file>]...
archsmith catalog search <words...> [--vendor <vendor>] [--kind node|group] [--limit <n>] [--json] [--catalog <file>]...
archsmith --help | --version
```

- `render` validates the spec and writes the drawing next to it (`<name>.drawio`), to `--output`, or to standard output with `-o -`. If anything is wrong, it lists every problem with its line and column, exits with code 1 and leaves any existing drawing untouched.
- `studio` serves a local page with a live draw.io preview of the spec, a chat with Claude that edits it, and a YAML editor. It saves the spec back to its file, and keeps your ratings and lessons in `.archsmith/` next to it or in `--feedback-dir`. Given a directory, it serves every `*.arch.yaml` diagram in it, with a menu to open, create and delete them. `--host` and `--allowed-host` (or `ARCHSMITH_ALLOWED_HOSTS`) let it run behind a proxy, and `ARCHSMITH_USERNAME` with `ARCHSMITH_PASSWORD` make it ask for a sign-in.
- `catalog list` shows the built-in services and group types, and yours, with their vendor and role. `--all` adds the vendor icon packs: about 2,200 draw.io icons for AWS, Azure, GCP, Kubernetes, Alibaba Cloud, Cloudflare and Salesforce.
- `catalog search` finds entries by words across everything, for example `archsmith catalog search redis cache --vendor aws`.
- `--catalog <file>` adds your own services, logos or restyles built-in ones. Repeat it for several files; later files win.

## Docs

- [Diagram spec format](docs/spec-format.md)
- [Service catalog and your own catalog files](docs/catalog.md)
- [Studio](docs/studio.md)

## Library

The core runs in Node and in browsers:

```ts
import { render } from "archsmith";

const drawio = await render(specText, { catalogs: [myCatalogYaml] });
```

`render` throws an `ArchsmithError` carrying every diagnostic. Use `renderSpec` to get a result object instead.

## Development

```sh
bun run test                # builds, then runs all tests
bun run test:update-golden  # re-render the example drawings after an intended change
```

## License

Apache-2.0
