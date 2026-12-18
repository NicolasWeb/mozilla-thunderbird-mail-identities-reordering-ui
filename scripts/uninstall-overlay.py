r"""
Restore the omni.ja backed up by install-overlay.py.

Usage:
  python uninstall-overlay.py [--install-dir <path>] [--omni <path to omni.ja>]
"""

import argparse
import os
import shutil


def default_omni():
    base = os.environ.get("LOCALAPPDATA", "")
    for cand in (
        os.path.join(base, "Thunderbird Daily", "updated", "omni.ja"),
        os.path.join(base, "Thunderbird", "omni.ja"),
    ):
        if os.path.exists(cand):
            return cand
    raise SystemExit("could not locate omni.ja; pass --omni <path>.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--install-dir")
    ap.add_argument("--omni")
    args = ap.parse_args()
    omni = args.omni or (
        os.path.join(args.install_dir, "omni.ja") if args.install_dir else default_omni()
    )
    backup = omni + ".identities-reordering.bak"
    if not os.path.exists(backup):
        raise SystemExit(f"no backup to restore at {backup}")
    shutil.copy2(backup, omni)
    os.remove(backup)
    print(f"VERDICT OVERLAY_REVERTED omni={omni}")
    print("  restart Thunderbird Daily to load the original jar.")


if __name__ == "__main__":
    main()
