import json
import os
import sys
from functools import cache
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

import frontmatter
from bs4 import BeautifulSoup, NavigableString
from foliate.comments import strip_comments
from foliate.markdown_utils import render_markdown
from markdown.extensions.toc import slugify

note, root, *vaults = map(Path, sys.argv[1:])
links = []


@cache
def short_names(vault):
    names = {}
    for folder, dirs, files in os.walk(vault):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d != "node_modules"]
        for file in files:
            names[file] = None if file in names else Path(folder, file)
    return names


def resolve_link(url, wiki, image):
    parsed = urlsplit(url)
    vault = root
    name = unquote(parsed.path)
    if parsed.scheme == "obsidian" and parsed.netloc == "open":
        query = parse_qs(parsed.query)
        vault = next((v for v in vaults if [v.name] == query.get("vault")), None)
        if not vault:
            return None
        name = query.get("file", [""])[0]
        wiki = True
    elif parsed.scheme or parsed.netloc:
        return None
    elif wiki:
        name = name.removeprefix("/wiki/").rstrip("/")
    if not name:
        return None
    if wiki and not image and not name.lower().endswith(".md"):
        name += ".md"
    if wiki or name.startswith("/"):
        path = vault / name.lstrip("/")
        if "/" not in name and not path.is_file():
            path = short_names(vault).get(name)
    else:
        path = note.parent / name
    if not path or not path.is_file():
        return None
    path = path.resolve()
    if not path.is_relative_to(vault) or any(
        p.startswith(".") for p in path.relative_to(vault).parts
    ):
        return None
    if image == (path.suffix.lower() == ".md"):
        return None
    links.append([str(vault), str(path)])
    return len(links) - 1


post = frontmatter.loads(note.read_text(encoding="utf-8-sig"))
body, unclosed = strip_comments(post.content)
soup = BeautifulSoup(render_markdown(body), "html.parser")
for tag in soup.find_all(["a", "img"]):
    image = tag.name == "img"
    wiki = ("wikilink-image" if image else "wikilink") in tag.get("class", [])
    url = tag.get("src" if image else "href", "").strip()
    alt = tag.get("alt", "")
    anchor = "header-anchor" in tag.get("class", [])
    tag.attrs.clear()
    if anchor:
        tag.decompose()
        continue
    if image and wiki and isinstance(tag.previous_sibling, NavigableString):
        prev = tag.previous_sibling
        if prev.endswith("!"):
            prev.replace_with(prev[:-1])
    if url.startswith(("https://", "http://", "mailto:")):
        if image:
            tag.name = "a"
            tag.string = alt or "External image"
        tag["href"] = url
        tag["target"] = "_blank"
        tag["rel"] = "noopener noreferrer"
        continue
    file, _, fragment = url.partition("#")
    if fragment:
        fragment = unquote(fragment)
        tag["data-anchor"] = slugify(fragment, "-") if wiki else fragment
    if fragment and file.rstrip("/") in ("", "/wiki"):
        tag["href"] = "#" + tag["data-anchor"]
        continue
    ref = resolve_link(url, wiki, image)
    if ref is not None:
        tag["data-ref"] = str(ref)
        if image:
            tag["alt"] = alt or Path(file).name
    else:
        tag.name = "span"
        tag["class"] = "missing"
        tag["title"] = "Unavailable in this vault: " + file.removeprefix("/wiki/").rstrip(
            "/"
        )
        if image:
            tag.string = alt or Path(file).name

authors = post.get("authors", [])
print(
    json.dumps(
        {
            "title": str(post.get("title") or note.stem),
            "authors": ", ".join(map(str, authors))
            if isinstance(authors, list)
            else str(authors),
            "html": str(soup),
            "links": links,
            "unclosed": unclosed,
        }
    )
)
