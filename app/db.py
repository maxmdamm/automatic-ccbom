"""SQLite storage for the CCBOM app."""
import json
import os
import sqlite3
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
APP_DB = os.environ.get("CCBOM_DB", os.path.join(DATA, "ccbom.sqlite"))
FACTOR_DB = os.path.join(DATA, "factors.sqlite")

_lock = threading.RLock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, event TEXT, team_id TEXT,
  snapshot_base TEXT, created_at TEXT, freeze_at TEXT, archived INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS assemblies (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, uid TEXT, system TEXT,
  assembly TEXT, sub_assembly TEXT, assembly_no TEXT, comments TEXT);
CREATE TABLE IF NOT EXISTS parts (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, assembly_id INTEGER NOT NULL,
  uid TEXT, part_no TEXT, part TEXT, part_no_custom TEXT, makebuy TEXT DEFAULT 'b',
  quantity REAL DEFAULT 1, comments TEXT, owner TEXT, status TEXT DEFAULT 'open',
  notes TEXT, pending_delete INTEGER DEFAULT 0, updated_at TEXT, updated_by TEXT);
CREATE TABLE IF NOT EXISTS subparts (
  id INTEGER PRIMARY KEY, part_id INTEGER NOT NULL, uid TEXT, type TEXT, subtype TEXT,
  quantity REAL DEFAULT 1, costs REAL DEFAULT 0, comments TEXT, comments_costs TEXT,
  emissions REAL DEFAULT 0, comments_emissions TEXT, sorting INTEGER DEFAULT 0,
  calc TEXT, pending_delete INTEGER DEFAULT 0, updated_at TEXT);
CREATE TABLE IF NOT EXISTS rates (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name TEXT, kind TEXT,
  params TEXT, cost_per_h REAL, power_kw REAL, notes TEXT);
CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name TEXT, subtype TEXT,
  price_per_kg REAL, factor_source TEXT, factor_id TEXT, factor_name TEXT,
  factor REAL, factor_unit TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS currencies (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, code TEXT, rate_to_eur REAL,
  source TEXT, date TEXT);
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name TEXT, kind TEXT, address TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS overheads (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name TEXT, kind TEXT, unit TEXT,
  params TEXT, cost_per_unit REAL, em_per_unit REAL, notes TEXT);
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, part_id INTEGER, assembly_id INTEGER,
  filename TEXT, stored TEXT, mime TEXT, size INTEGER, caption TEXT, kind TEXT, sorting INTEGER DEFAULT 0,
  created_at TEXT, created_by TEXT);
CREATE TABLE IF NOT EXISTS scenarios (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name TEXT, data TEXT, updated_at TEXT, updated_by TEXT);
CREATE TABLE IF NOT EXISTS chains (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name TEXT, tech TEXT, params TEXT, steps TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS history (
  project_id INTEGER NOT NULL, day TEXT NOT NULL, system TEXT NOT NULL, cost REAL, em REAL, parts INTEGER, complete INTEGER,
  PRIMARY KEY(project_id, day, system));
CREATE TABLE IF NOT EXISTS settings (
  project_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY(project_id, key));
CREATE TABLE IF NOT EXISTS changelog (
  id INTEGER PRIMARY KEY, project_id INTEGER, at TEXT, by TEXT, entity TEXT,
  entity_id INTEGER, part_no TEXT, label TEXT, action TEXT, field TEXT, old TEXT, new TEXT);
CREATE INDEX IF NOT EXISTS ix_parts_asm ON parts(assembly_id);
CREATE INDEX IF NOT EXISTS ix_parts_proj ON parts(project_id);
CREATE INDEX IF NOT EXISTS ix_sub_part ON subparts(part_id);
CREATE INDEX IF NOT EXISTS ix_log_proj ON changelog(project_id, at);
"""


def now():
    t = time.time()
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(t)) + ".%03d" % int((t % 1) * 1000)


def connect():
    os.makedirs(DATA, exist_ok=True)
    con = sqlite3.connect(APP_DB, check_same_thread=False, timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA journal_mode=WAL")
    return con


def init():
    with _lock:
        con = connect()
        con.executescript(SCHEMA)
        # migrations for databases created by earlier versions
        cols = {r[1] for r in con.execute("PRAGMA table_info(parts)")}
        if "mass_kg" not in cols:
            con.execute("ALTER TABLE parts ADD COLUMN mass_kg REAL")
        con.commit()
        con.close()


class Tx:
    """Serialised transaction: `with Tx() as con:`"""

    def __enter__(self):
        _lock.acquire()
        self.con = connect()
        return self.con

    def __exit__(self, et, ev, tb):
        try:
            if et is None:
                self.con.commit()
            else:
                self.con.rollback()
        finally:
            self.con.close()
            _lock.release()


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


def one(cur):
    r = cur.fetchone()
    return dict(r) if r else None


def factors():
    if not os.path.exists(FACTOR_DB):
        return None
    con = sqlite3.connect("file:" + FACTOR_DB + "?mode=ro", uri=True, check_same_thread=False)
    con.row_factory = sqlite3.Row
    return con


def jload(s, default=None):
    if not s:
        return default
    try:
        return json.loads(s)
    except ValueError:
        return default
