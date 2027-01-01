# live-doc

Preview PDFs and Markdown in your browser as you edit.
Select a passage, add a comment, and copy both into any editor or chat.

## Install

You need Node.js 22.12 or later, npm, and Git.
Run the same command to update.

```sh
npm install -g git+https://github.com/yy-lab/live-doc.git
```

For Markdown, install [uv](https://docs.astral.sh/uv/) too.
It downloads Foliate on first use unless you already have a checkout at `~/git/foliate` or `$FOLIATE_PROJECT`.

## Review

```sh
live-pdf main.pdf supp.pdf
live-md notes.md
```

Keep the command running and use your usual build or editor.
The viewer refreshes when you save the Markdown file or rebuild the PDF.
Add `--no-open` to print local URLs for an IDE browser.

For a live redline, run `live-pdf --diff old.tex new.tex` in your build directory with `latexdiff` and `latexmk` installed.
Use trusted LaTeX sources only.

In a Codex terminal with `CODEX_THREAD_ID` set and `codex queue` available, add `--chat` to send a selection and comment directly to that thread.
The message includes the note path relative to its vault or folder, or the PDF filename and page number.
Without `--chat`, use **Copy**.
