# Thunderbird mail identities reordering (UI + engine)

Feature: reorder the mail identities of each account and have that order
honoured everywhere identities are displayed.

- In the **Manage Identities** dialog of *Account Settings*: four buttons
  (`Move to Top`, `Move Up`, `Move Down`, `Move to Bottom`, same labels and
  style as the message filters dialog), `Alt+Up` / `Alt+Down` shortcuts, and
  drag-and-drop with a drop indicator.
- The configured order is displayed in the **From:** selector of the compose
  window (live refresh while a compose window is open) and in every other
  identity surface, because all of them iterate `account.identities` /
  `MailServices.accounts.allIdentities`, which follow this order.

Design (scenario `S2`): the order **is** the `mail.account.<account key>.identities`
preference. The engine convention is that the first identity of that list is
the account default, so the dialog keeps the default identity pinned in the
first slot (`lowestMovable = 1`) and the user reorders the rest. The flag
`IDENTITY_DEFAULT_PINNED` in `am-identities-list.js` is the reserved switch
for the future option "moving an identity to the first slot makes it the
default" (set it to `false`: the pin is removed and the `Gloda` my-identities
cache is refreshed when the head changes).

## Contents

| Path | Role |
|---|---|
| `patches/0001-*.patch` | `git format-patch` series for a comm-central clone (engine C++/IDL + UI + tests) |
| `overlay/comm/...` | the ten changed files, same layout as the source tree |
| `BASE_COMMIT.txt` | line 1: base Daily commit, line 2: feature commit (of the working clone) |
| `scripts/apply-to-clone.sh` | apply the patch series to a comm-central / thunderbird git clone |
| `scripts/install-overlay.py` | patch the `omni.ja` of an installed Thunderbird Daily (JS/XHTML/CSS/DTD only) |
| `scripts/uninstall-overlay.py` | restore the backed-up `omni.ja` |

## Apply to a source clone (full feature, engine included)

```bash
scripts/apply-to-clone.sh /path/to/thunderbird-checkout
```

Then rebuild with `./mach build`. The engine gains
`nsIMsgAccount.reorderIdentities(orderedKeys)`; tests:
`./mach xpcshell-test comm/mailnews/base/test/unit/test_identity.js` and
`./mach test comm/mail/test/browser/account/browser_identityOrder.js`.

## Overlay an installed Daily (no rebuild)

```powershell
python scripts/install-overlay.py    # patches omni.ja, backup kept next to it (omni.ja.identities-reordering.bak)
# restart Thunderbird Daily
python scripts/uninstall-overlay.py  # restore the backup
```

The overlay edits, inside `omni.ja`:

- `chrome/messenger/content/messenger/am-identities-list.js` (replaced)
- `chrome/messenger/content/messenger/am-identities-list.xhtml` (commands, keys, buttons inserted)
- `chrome/messenger/content/messenger/messengercompose/MsgComposeCommands.js` (observer on `account-identities-reordered`)
- `chrome/classic/skin/classic/messenger/accountManage.css` (drop indicator rules)
- `chrome/<locale>/locale/<locale>/messenger/am-identities-list.dtd` (button labels; the script
  patches every locale that ships the DTD and falls back to English labels)

Without a rebuilt engine the dialog JS falls back to a `removeIdentity` /
`addIdentity` round-trip (`persistIdentityOrder`) that writes the same
preference order, so the overlay-only install still persists reorders.
The compose live-refresh only fires on restart in that mode; opening a new
compose window always shows the stored order.

## Verification status

- static checks (`node --check`, XHTML/DTD well-formedness): `PASS`
- behaviour harness over the real dialog JS (node `vm`): `PASS`
- patched `omni.ja` boots the installed Daily 163.0a1 (build `20261130102950`)
  with no parse errors on stderr: `PASS`
- `mach build`, xpcshell and browser-chrome CI: `SKIP` here (full Gecko build
  not available in this working environment)

## Provenance

Developed on `feature/identities-reordering` over the Daily mirror
(`mozilla-thunderbird/thunderbird`, branch `main`), merge base
`86898fed4da61aa8b935a87a849b8052ebb9c98e`. Plan:
`agent-capacites/plans/thunderbird/PLAN_thunderbird_identities_reordering_FEATURE.md`
in the `~/agents` workspace.
