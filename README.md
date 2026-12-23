# OpenCode Plugins

Collection of local plugins for OpenCode. Each plugin lives in its own self-contained folder under
`plugins/` and can be copied into `~/.config/opencode/plugins/` independently.

## Plugins

| Plugin | Command | Folder | Summary |
| ------ | ------- | ------ | ------- |
| `tr` | `/tr`, `/tm`, `/ar` | [`plugins/tr`](plugins/tr/) | Translate the last assistant reply (cached with history) or an installed skill folder to Arabic and open one browser dashboard for all translations. |

## Repository layout

```text
.
├── package.json              # root scripts only; no shared runtime dependencies
├── scripts/
│   └── test-plugins.mjs      # runs npm test for every plugin under plugins/
└── plugins/
    └── tr/                   # self-contained /tr plugin
        ├── package.json      # plugin dependencies and test script
        ├── package-lock.json
        ├── index.js
        ├── lib.js
        ├── skill.js
        ├── tui.tsx
        ├── README.md
        └── test/
```

Each plugin keeps its own `package.json`, `package-lock.json`, source files, README, and tests so it
can be installed without cloning the whole repository.

## Install a plugin

The `tr` plugin is installed by copying its folder into OpenCode's plugin directory and installing
its own dependencies:

```bash
git clone https://github.com/BrahimOubbad/opencode-plugins.git ~/opencode-plugins
mkdir -p ~/.config/opencode/plugins
cp -r ~/opencode-plugins/plugins/tr ~/.config/opencode/plugins/tm
cd ~/.config/opencode/plugins/tm
npm install --omit=dev
```

Then reload OpenCode (`/reload`) or restart the OpenCode client. See
[`plugins/tr/README.md`](plugins/tr/README.md) for `/tr` usage, skill translation, and archive details.

## Add a new plugin

1. Create a self-contained folder under `plugins/<plugin-id>/`.
2. Add its own `package.json` with `"type": "module"`, a `test` script, and its runtime dependencies.
3. Keep plugin entry files self-contained in that folder (`index.js`, `tui.tsx`, helpers, tests).
4. Add a `README.md` with install and usage instructions.
5. Add a row to the Plugins table above.
6. Run the full test suite from the repository root:

```bash
npm test
```

The root test runner automatically discovers every `plugins/*/package.json` with a `test` script.

## Verify this repository

```bash
npm test
```

## Notes

- `node_modules/` is ignored everywhere; plugins do not share runtime dependencies.
- Install each plugin into its own folder under `~/.config/opencode/plugins/`.
