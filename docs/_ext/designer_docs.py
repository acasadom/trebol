"""Pages written in other repositories, copied in before Sphinx reads the sources.

The designer's pages are written in trebol-designer, next to the designer, and Trebol Desktop's in trebol-desktop.
Before Sphinx reads the sources, docs/designer/ and docs/desktop/ are made a copy of docs/designer/ of a
trebol-designer checkout ($TREBOL_DESIGNER or ../trebol-designer) and of docs/desktop/ of a trebol-desktop checkout
($TREBOL_DESKTOP or ../trebol-desktop), as tools/web.ts finds the designer's app. With no checkout the section
is left out, and the toctree that names it says so as a warning.
"""

import os
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# section folder in docs/ -> (environment variable, default checkout)
SECTIONS = {
    "designer": ("TREBOL_DESIGNER", "trebol-designer"),
    "desktop": ("TREBOL_DESKTOP", "trebol-desktop"),
}


def source(section):
    var, repo = SECTIONS[section]
    checkout = Path(os.environ.get(var) or ROOT.parent / repo)
    if not checkout.is_absolute():
        checkout = ROOT / checkout
    return checkout / "docs" / section


def copy(app, config):
    for section in SECTIONS:
        src = source(section)
        dst = Path(app.srcdir) / section
        shutil.rmtree(dst, ignore_errors=True)
        if src.is_dir():
            shutil.copytree(src, dst)


def setup(app):
    app.connect("config-inited", copy)
    return {"parallel_read_safe": True}
