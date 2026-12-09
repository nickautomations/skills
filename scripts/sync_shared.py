#!/usr/bin/env python3
"""Copy the shared playbook runtime into each playbook skill, or check the copies.

    python3 scripts/sync_shared.py           # write the copies
    python3 scripts/sync_shared.py --check   # exit 1 when a copy differs (CI)

Source of truth is shared/ at the repo root. A playbook skill is any skill
that has scripts/lib/playbook.js. Skills are installed one folder at a time,
so each one carries its own copy of the runtime, plus a copy of the kit when
its scripts require it.
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# shared file -> path inside each playbook skill
COPIES = {
    "shared/apify.js": "scripts/lib/apify.js",
    "shared/apify-runtime.md": "references/apify-runtime.md",
}

# shared file -> path inside each playbook skill whose scripts require it
OPTIONAL = {
    "shared/kit.js": "scripts/lib/kit.js",
}


def playbook_skills():
    return sorted(p.parent.parent.parent for p in (ROOT / "skills").glob("*/scripts/lib/playbook.js"))


def copies_for(skill):
    wanted = dict(COPIES)
    scripts = "".join(p.read_text(encoding="utf-8") for p in sorted((skill / "scripts").glob("*.js")))
    for source, target in OPTIONAL.items():
        if f'require("./lib/{Path(target).name}")' in scripts:
            wanted[source] = target
    return wanted


def main():
    check = "--check" in sys.argv[1:]
    skills = playbook_skills()
    drift = []
    for skill in skills:
        for source, target in copies_for(skill).items():
            wanted = (ROOT / source).read_bytes()
            dest = skill / target
            if dest.exists() and dest.read_bytes() == wanted:
                continue
            drift.append(dest.relative_to(ROOT))
            if not check:
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(wanted)

    names = ", ".join(s.name for s in skills) or "none"
    if check and drift:
        for path in drift:
            print(f"OUT OF SYNC: {path}")
        print("Edit the file under shared/, then run: python3 scripts/sync_shared.py")
        return 1
    if drift:
        for path in drift:
            print(f"synced {path}")
    print(f"Shared runtime in sync for {len(skills)} playbook skill(s): {names}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
