r"""
Patch the omni.ja of an installed Thunderbird Daily in place, from the overlay
tree shipped next to this script. Keeps a one-time backup
(`omni.ja.identities-reordering.bak`) so uninstall-overlay can restore it.

Only the JS/XHTML/CSS/DTD parts of the feature are rewritten; the engine C++
API is not touched (the dialog JS detects the missing method and falls back to
a removeIdentity/addIdentity round-trip that writes the same order).

Usage:
  python install-overlay.py [--install-dir <path>] [--omni <path to omni.ja>]
Defaults detect the Windows "%LOCALAPPDATA%/Thunderbird Daily/updated" install.
"""

import argparse
import os
import re
import shutil
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OVERLAY = os.path.join(ROOT, "overlay")

MEMBER_JS = "chrome/messenger/content/messenger/am-identities-list.js"
MEMBER_XHTML = "chrome/messenger/content/messenger/am-identities-list.xhtml"
MEMBER_CSS = "chrome/classic/skin/classic/messenger/accountManage.css"
MEMBER_COMPOSE = "chrome/messenger/content/messenger/messengercompose/MsgComposeCommands.js"

# The feature blocks to insert into the *installed* xhtml, which may differ
# from the clone base. Anchors are stable upstream lines.
CMD_BLOCK = """        <command id="cmd_moveTop" oncommand="onMoveTo(&quot;top&quot;)" disabled="" />
        <command
          id="cmd_moveUp"
          oncommand="onMoveTo(&quot;up&quot;)"
          disabled=""
        />
        <command
          id="cmd_moveDown"
          oncommand="onMoveTo(&quot;down&quot;)"
          disabled=""
        />
        <command
          id="cmd_moveBottom"
          oncommand="onMoveTo(&quot;bottom&quot;)"
          disabled=""
        />
"""
KEY_BLOCK = (
    '        <key keycode="VK_UP" modifiers="alt" command="cmd_moveUp" />\n'
    '        <key keycode="VK_DOWN" modifiers="alt" command="cmd_moveDown" />\n'
)
BUTTON_BLOCK = """          <separator class="thin" />
          <button
            id="moveTopButton"
            disabled=""
            command="cmd_moveTop"
            label="&identitiesListMoveTop.label;"
            accesskey="&identitiesListMoveTop.accesskey;"
          />
          <button
            id="moveUpButton"
            disabled=""
            command="cmd_moveUp"
            label="&identitiesListMoveUp.label;"
            accesskey="&identitiesListMoveUp.accesskey;"
          />
          <button
            id="moveDownButton"
            disabled=""
            command="cmd_moveDown"
            label="&identitiesListMoveDown.label;"
            accesskey="&identitiesListMoveDown.accesskey;"
          />
          <button
            id="moveBottomButton"
            disabled=""
            command="cmd_moveBottom"
            label="&identitiesListMoveBottom.label;"
            accesskey="&identitiesListMoveBottom.accesskey;"
          />
"""
# Drop-indicator rules appended from the overlay css (only the two new rules,
# so a differing installed base css is not clobbered).
CSS_DROP = """
/* Identity reordering: drop indicator in the Manage Identities list. */
richlistitem.drop-before {
  border-top: 2px solid var(--color-accent-primary, #0060df);
}

richlistitem.drop-after {
  border-bottom: 2px solid var(--color-accent-primary, #0060df);
}
"""
# English DTD entities (installed en-US ships no per-file DTD; fr and other
# locales do. We append to every locale DTD that ships the dialog and is
# missing the entities, using English labels as a safe default.)
DTD_EN = """<!ENTITY identitiesListMoveTop.label "Move to Top">
<!ENTITY identitiesListMoveTop.accesskey "T">
<!ENTITY identitiesListMoveUp.label "Move Up">
<!ENTITY identitiesListMoveUp.accesskey "U">
<!ENTITY identitiesListMoveDown.label "Move Down">
<!ENTITY identitiesListMoveDown.accesskey "W">
<!ENTITY identitiesListMoveBottom.label "Move to Bottom">
<!ENTITY identitiesListMoveBottom.accesskey "B">
"""

COMPOSE_A1 = 'if (topic == "server-color-changed") {'
COMPOSE_A2 = 'Services.obs.addObserver(accountObserver, "server-color-changed");'
COMPOSE_A3 = 'Services.obs.removeObserver(accountObserver, "server-color-changed");'


def default_omni():
    base = os.environ.get("LOCALAPPDATA", "")
    cand = os.path.join(base, "Thunderbird Daily", "updated", "omni.ja")
    if os.path.exists(cand):
        return cand
    cand2 = os.path.join(base, "Thunderbird", "omni.ja")
    if os.path.exists(cand2):
        return cand2
    raise SystemExit(
        "could not locate omni.ja; pass --omni <path>. Looked in %LOCALAPPDATA%."
    )


def patch_xhtml(xhtml):
    if "cmd_moveTop" in xhtml:
        return xhtml, False
    anchor = '<command id="cmd_delete" oncommand="onDelete(event)" disabled="" />\n'
    if xhtml.count(anchor) != 1:
        raise SystemExit("xhtml anchor (cmd_delete) not found; install layout differs")
    xhtml = xhtml.replace(anchor, anchor + CMD_BLOCK)
    if xhtml.count('<key keycode="VK_DELETE" command="cmd_delete" />\n') == 1:
        xhtml = xhtml.replace(
            '<key keycode="VK_DELETE" command="cmd_delete" />\n',
            '<key keycode="VK_DELETE" command="cmd_delete" />\n' + KEY_BLOCK,
        )
    m = re.search(r'[ \t]*<button\n[^>]*id="deleteButton"[\s\S]*?/>\n', xhtml)
    if m is None:
        raise SystemExit("xhtml deleteButton not found; install layout differs")
    xhtml = xhtml[: m.end()] + BUTTON_BLOCK + xhtml[m.end():]
    return xhtml, True


def patch_compose(js):
    if "account-identities-reordered" in js:
        return js, False
    for a in (COMPOSE_A1, COMPOSE_A2, COMPOSE_A3):
        if js.count(a) != 1:
            raise SystemExit(f"compose anchor missing: {a!r}; install layout differs")
    js = js.replace(
        COMPOSE_A1,
        'if (\n      topic == "server-color-changed" ||\n'
        '      topic == "account-identities-reordered"\n    ) {',
    )
    js = js.replace(
        COMPOSE_A2,
        COMPOSE_A2
        + '\n    Services.obs.addObserver(accountObserver, "account-identities-reordered");',
    )
    js = js.replace(
        COMPOSE_A3,
        COMPOSE_A3
        + '\n  Services.obs.removeObserver(\n    accountObserver,\n    "account-identities-reordered"\n  );',
    )
    return js, True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--install-dir")
    ap.add_argument("--omni")
    args = ap.parse_args()
    if args.omni:
        omni = args.omni
    elif args.install_dir:
        omni = os.path.join(args.install_dir, "omni.ja")
    else:
        omni = default_omni()
    if not os.path.exists(omni):
        raise SystemExit(f"omni.ja not found: {omni}")

    backup = omni + ".identities-reordering.bak"
    feature_js = open(os.path.join(OVERLAY, "comm/mailnews/base/prefs/content/am-identities-list.js"), "rb").read()

    src = zipfile.ZipFile(omni)
    names = src.namelist()
    for m in (MEMBER_JS, MEMBER_XHTML, MEMBER_CSS, MEMBER_COMPOSE):
        if m not in names:
            raise SystemExit(f"entry missing from omni.ja: {m} (unexpected Daily layout)")

    xhtml, _ = patch_xhtml(src.read(MEMBER_XHTML).decode("utf-8"))
    compose, _ = patch_compose(src.read(MEMBER_COMPOSE).decode("utf-8"))
    css = src.read(MEMBER_CSS).decode("utf-8")
    if "drop-before" not in css:
        css = css + CSS_DROP

    dtd_members = [n for n in names if n.endswith("messenger/am-identities-list.dtd")]

    replacements = {
        MEMBER_JS: feature_js,
        MEMBER_XHTML: xhtml.encode("utf-8"),
        MEMBER_CSS: css.encode("utf-8"),
        MEMBER_COMPOSE: compose.encode("utf-8"),
    }
    for d in dtd_members:
        txt = src.read(d).decode("utf-8")
        if "identitiesListMoveTop" not in txt:
            if not txt.endswith("\n"):
                txt += "\n"
            replacements[d] = (txt + DTD_EN).encode("utf-8")

    tmp = omni + ".new"
    dst = zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED)
    for info in src.infolist():
        data = replacements.get(info.filename)
        if data is None:
            data = src.read(info.filename)
        zi = zipfile.ZipInfo(info.filename, date_time=info.date_time)
        zi.compress_type = info.compress_type
        zi.external_attr = info.external_attr
        dst.writestr(zi, data)
    dst.close()
    src.close()

    if not os.path.exists(backup):
        shutil.copy2(omni, backup)
    shutil.move(tmp, omni)
    print(f"VERDICT OVERLAY_INSTALLED omni={omni}")
    print(f"  backup={backup}")
    print(f"  patched: {MEMBER_JS.rsplit('/',1)[-1]}, xhtml, css, compose, "
          f"{len([k for k in replacements if k.endswith('.dtd')])} locale DTD(s)")
    print("  restart Thunderbird Daily to load the feature.")


if __name__ == "__main__":
    main()
