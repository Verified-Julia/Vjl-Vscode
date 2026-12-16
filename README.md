# VJL for VS Code

Support for Julia programs with [VJL](https://github.com/Verified-Julia/Vjl) contracts and for
their Lean proof files. The extension is a client of VJL's language server, `vjl-lsp`, which
is part of the VJL checkout. What the server offers (diagnostics, hovers, evaluation, goals)
is described under *Editor support* in VJL's README.

## Installation

1. Clone [VJL](https://github.com/Verified-Julia/Vjl) and run
   `scripts/install.sh --with-lsp --bin-dir ~/.local/bin` in it. With `--with-julia-ls`
   instead of `--with-lsp` it also installs LanguageServer.jl.
2. Run `npm install` in this directory.
3. Run **Developer: Install Extension from Location...** in VS Code and choose this directory.

Turn off the editor's own Julia and Lean extensions, or set `vjl.juliaLanguageServer` or
`vjl.leanServer` to `false` to keep one of them. Without VJL's Lean server there are no goals.

## Finding the server

The extension runs `vjl.server.path` if it is set. Otherwise it runs `bin/vjl-lsp` from the
open folder or the nearest folder above it that contains one, and otherwise `vjl-lsp` from
`PATH`. When it finds a checkout that lacks Lean's packages, it asks once whether to install
them and, if you agree, runs `scripts/install.sh --with-lsp` (or `--with-julia-ls`) in a
terminal and restarts the server when it succeeds. **VJL: Set up** runs the installation with
`--with-lsp` at any time. Both need the checkout's path, from the open folder or from
`vjl.server.path`; a `vjl-lsp` found on `PATH` is not enough.

| Setting | Default |
| --- | --- |
| `vjl.server.path` | empty: search as above |
| `vjl.juliaLanguageServer` | `null`: LanguageServer.jl from the checkout when installed; a command, or `false` for none |
| `vjl.leanServer` | `null`: `lake serve` in the checkout; a command, or `false` for none |
| `vjl.typeHints` | `true`: show the inferred types of local variables |

## Status bar

The VJL item spins while the server starts (the first start installs and precompiles VJL,
which takes minutes), then shows which servers run; clicking it lists the VJL actions. Work in
progress, such as verifying or evaluating `#>` lines, shows beside it. Opening a file with
contracts shows each stage of its analysis there and in the code lens of each function, from
starting the Julia worker through translating the contracts to Lean; the inferred types appear
as inlay hints before the translation ends. After `verify` or `check` a second item shows the
verdict, and a rejection opens the full report beside the editor. The server's log goes to the
output channel *VJL Language Server*, which never opens by itself.

## Evaluation box

The evaluation box is a web view that VS Code places between the lines of code through its
proposed `editorInsets` API. VS Code offers proposed APIs only to extensions that a user
allows on the command line or in `argv.json`; the extension enables the proposal for itself
when it starts, which the VS Code versions it was tested on (up to 1.150) accept. Should a
later version refuse, the first box asks whether to add `"enable-proposed-api": ["vjl.vjl"]`
to `~/.vscode/argv.json`, which takes effect after VS Code restarts. For the same reason the
extension cannot be published on the Marketplace.
