"""store_heal reconstruction (mdo 0.14.29): SQLite store integrity + self-heal.

- integrity_check(path): PRAGMA integrity_check -> ['ok'] or error list.
- heal(path): wal_checkpoint(TRUNCATE); if integrity ok, VACUUM; report outcome.
- Never destroys data: on a corrupt file it reports not-ok and does NOT vacuum.

Verify: python test_store_heal.py
"""
from __future__ import annotations
import sqlite3


def integrity_check(path: str):
    con = sqlite3.connect(path)
    try:
        return [row[0] for row in con.execute("PRAGMA integrity_check")]
    finally:
        con.close()


def heal(path: str) -> dict:
    notes = []
    try:
        con = sqlite3.connect(path)
        try:
            con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            notes.append("checkpoint")
        except sqlite3.DatabaseError as e:  # noqa: BLE001
            notes.append(f"checkpoint failed: {e}")
        integ = [row[0] for row in con.execute("PRAGMA integrity_check")]
        ok = integ == ["ok"]
        vacuumed = False
        if ok:
            try:
                con.execute("VACUUM")
                vacuumed = True
                notes.append("vacuum")
            except sqlite3.DatabaseError as e:  # noqa: BLE001
                notes.append(f"vacuum skipped: {e}")
        con.close()
        return {"ok": ok, "integrity": integ, "vacuumed": vacuumed, "notes": notes}
    except sqlite3.DatabaseError as e:  # noqa: BLE001
        return {"ok": False, "integrity": [f"error: {e}"], "vacuumed": False, "notes": notes + ["open/repair failed"]}
