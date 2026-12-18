"""CCBOM web app: REST API + static frontend.  Run:  python -m app"""
import io
import json
import os
import re
import time
import zipfile
from typing import List, Optional

from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import auth, calc, csvio, db, live, seed
from .db import Tx, jload, now, one, rows

FRONT = os.path.join(db.ROOT, "frontend")
app = FastAPI(title="Lions Racing Team CCBOM")
db.init()
app.include_router(live.router)


def who(req: Request):
    from urllib.parse import unquote
    if auth.ENABLED:  # identity comes from the login, never from a client header
        return (auth.name_of(req) or "unbekannt")[:60]
    return unquote(req.headers.get("x-user") or "").strip()[:60] or "unbekannt"


def log(con, pid, by, entity, eid, action, field=None, old=None, new=None, part_no=None, label=None):
    con.execute("INSERT INTO changelog(project_id,at,by,entity,entity_id,part_no,label,action,field,old,new) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (pid, now(), by, entity, eid, part_no, label, action, field,
                 None if old is None else str(old), None if new is None else str(new)))


def sub_out(s):
    s = dict(s)
    s["calc"] = jload(s.get("calc"))
    return s


def get_part(con, part_id):
    p = one(con.execute("SELECT * FROM parts WHERE id=?", (part_id,)))
    if not p:
        raise HTTPException(404, "Part nicht gefunden")
    return p


def settings_of(con, pid):
    return {r["key"]: r["value"] for r in con.execute("SELECT key, value FROM settings WHERE project_id=?", (pid,))}


# ---------------------------------------------------------------- projects
@app.get("/api/projects")
def projects():
    with Tx() as con:
        out = rows(con.execute("SELECT * FROM projects ORDER BY archived, id DESC"))
        for p in out:
            p["parts"] = con.execute("SELECT COUNT(*) FROM parts WHERE project_id=? AND pending_delete=0", (p["id"],)).fetchone()[0]
        return out


@app.post("/api/projects")
def create_project(req: Request, body: dict = Body(...)):
    with Tx() as con:
        cur = con.execute("INSERT INTO projects(name,event,team_id,created_at) VALUES (?,?,?,?)",
                          (body.get("name") or "Neues CCBOM", body.get("event") or "", body.get("team_id") or "353", now()))
        pid = cur.lastrowid
        fac = db.factors()
        src = body.get("copy_library_from")
        if src:
            for t, cols in (("rates", "name,kind,params,cost_per_h,power_kw,notes"),
                            ("materials", "name,subtype,price_per_kg,factor_source,factor_id,factor_name,factor,factor_unit,notes"),
                            ("currencies", "code,rate_to_eur,source,date"),
                            ("chains", "name,tech,params,steps,notes"),
                            ("locations", "name,kind,address,notes")):
                con.execute(f"INSERT INTO {t}(project_id,{cols}) SELECT ?,{cols} FROM {t} WHERE project_id=?", (pid, src))
            con.execute("INSERT INTO settings(project_id,key,value) SELECT ?,key,value FROM settings WHERE project_id=?", (pid, src))
        else:
            seed.seed_project(con, pid, fac)
        log(con, pid, who(req), "project", pid, "create", label=body.get("name"))
        return {"id": pid}


@app.patch("/api/projects/{pid}")
def update_project(pid: int, body: dict = Body(...)):
    allowed = {"name", "event", "team_id", "freeze_at", "archived"}
    with Tx() as con:
        for k, v in body.items():
            if k in allowed:
                con.execute(f"UPDATE projects SET {k}=? WHERE id=?", (v, pid))
        return one(con.execute("SELECT * FROM projects WHERE id=?", (pid,)))


@app.delete("/api/projects/{pid}")
def delete_project(pid: int):
    with Tx() as con:
        ids = [r[0] for r in con.execute("SELECT id FROM parts WHERE project_id=?", (pid,))]
        for i in ids:
            con.execute("DELETE FROM subparts WHERE part_id=?", (i,))
        for t in ("parts", "assemblies", "rates", "materials", "currencies", "settings", "changelog", "attachments", "scenarios", "locations", "overheads", "chains"):
            con.execute(f"DELETE FROM {t} WHERE project_id=?", (pid,))
        con.execute("DELETE FROM projects WHERE id=?", (pid,))
        return {"ok": True}


# ---------------------------------------------------------------- tree / summary
def required_systems(con, pid):
    """Systems that must be submitted (S 3.4.6). Per CCBOM, default 2027: LV + FR."""
    r = con.execute("SELECT value FROM settings WHERE project_id=? AND key='required_systems'", (pid,)).fetchone()
    if r is None or r["value"] is None:
        return list(calc.REQUIRED_2027)
    return [c for c in r["value"].split(",") if c]


def load_all(con, pid):
    asms = rows(con.execute("SELECT * FROM assemblies WHERE project_id=? ORDER BY system, assembly, sub_assembly", (pid,)))
    parts = rows(con.execute("SELECT * FROM parts WHERE project_id=? ORDER BY part_no, id", (pid,)))
    subs = rows(con.execute("SELECT s.* FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? ORDER BY s.sorting, s.id", (pid,)))
    by_part = {}
    for s in subs:
        s["calc"] = jload(s.get("calc"))
        by_part.setdefault(s["part_id"], []).append(s)
    with_files = {r[0] for r in con.execute("SELECT DISTINCT part_id FROM attachments WHERE project_id=? AND part_id IS NOT NULL", (pid,)).fetchall()}
    for p in parts:
        p["has_files"] = p["id"] in with_files  # for the drawing check (supporting file)
    return asms, parts, by_part


@app.get("/api/projects/{pid}/tree")
def tree(pid: int):
    with Tx() as con:
        asms, parts, by_part = load_all(con, pid)
        req = required_systems(con, pid)
    amap = {a["id"]: a for a in asms}
    for a in asms:
        a.update(cost=0.0, em=0.0, parts=0, issues=0, done=0, in_scope=a["system"] in req)
    out_parts = []
    for p in parts:
        subs = by_part.get(p["id"], [])
        t = calc.totals(subs, p["quantity"])
        a = amap.get(p["assembly_id"])
        p["in_scope"] = bool(a and a["system"] in req)
        issues = calc.check_part(p, subs, a) if p["in_scope"] else []
        p.update(t)
        p["n_sub"] = len([s for s in subs if not s["pending_delete"]])
        p["types"] = sorted({s["type"] for s in subs if not s["pending_delete"]})
        p["errors"] = sum(1 for i in issues if i["severity"] == "error")
        p["warns"] = sum(1 for i in issues if i["severity"] == "warn")
        out_parts.append(p)
        if a and not p["pending_delete"]:
            a["cost"] += t["cost"]
            a["em"] += t["em"]
            a["parts"] += 1
            a["issues"] += p["errors"]
            a["done"] += 1 if p["status"] in ("done", "reviewed") else 0
    return {"assemblies": asms, "parts": out_parts, "required": req}


@app.get("/api/projects/{pid}/summary")
def summary(pid: int):
    with Tx() as con:
        proj = one(con.execute("SELECT * FROM projects WHERE id=?", (pid,)))
        if not proj:
            raise HTTPException(404, "Projekt nicht gefunden")
        asms, parts, by_part = load_all(con, pid)
        recent = rows(con.execute("SELECT * FROM changelog WHERE project_id=? ORDER BY id DESC LIMIT 12", (pid,)))
        req = required_systems(con, pid)
    amap = {a["id"]: a for a in asms}
    systems = {}
    top = []
    sev = {"error": 0, "warn": 0, "info": 0}
    owners = {}
    status = {}
    by_type = {k: {"cost": 0.0, "em": 0.0} for k in calc.TYPES}
    for p in parts:
        if p["pending_delete"]:
            continue
        a = amap.get(p["assembly_id"]) or {}
        subs = by_part.get(p["id"], [])
        t = calc.totals(subs, p["quantity"])
        code = a.get("system") or "?"
        s = systems.setdefault(code, {"code": code, "name": calc.SYSTEMS.get(code, code), "cost": 0.0, "em": 0.0,
                                      "parts": 0, "made": 0, "bought": 0, "complete": 0, "errors": 0,
                                      "required": code in req})
        issues = calc.check_part(p, subs, a) if code in req else []
        errs = sum(1 for i in issues if i["severity"] == "error")
        for i in issues:
            sev[i["severity"]] += 1
        s["cost"] += t["cost"]
        s["em"] += t["em"]
        s["parts"] += 1
        s["made" if p["makebuy"] == "m" else "bought"] += 1
        s["complete"] += 1 if errs == 0 else 0
        s["errors"] += errs
        for sb in subs:
            if not sb["pending_delete"] and sb["type"] in by_type:
                by_type[sb["type"]]["cost"] += sb["quantity"] * sb["costs"] * (p["quantity"] or 1)
                by_type[sb["type"]]["em"] += sb["quantity"] * sb["emissions"] * (p["quantity"] or 1)
        o = p.get("owner") or "—"
        owners.setdefault(o, {"owner": o, "parts": 0, "open": 0})
        owners[o]["parts"] += 1
        owners[o]["open"] += 0 if p["status"] in ("done", "reviewed") else 1
        status[p["status"] or "open"] = status.get(p["status"] or "open", 0) + 1
        top.append({"id": p["id"], "part_no": p["part_no"], "part": p["part"], "system": code, "makebuy": p["makebuy"],
                    "cost": t["cost"], "em": t["em"]})
    for code in req:
        systems.setdefault(code, {"code": code, "name": calc.SYSTEMS.get(code, code), "cost": 0.0, "em": 0.0, "parts": 0,
                                  "made": 0, "bought": 0, "complete": 0, "errors": 0, "required": True})
    sys_list = sorted(systems.values(), key=lambda s: (not s["required"], s["code"]))
    # one snapshot per day and system: the actual line of the glide path
    day = time.strftime("%Y-%m-%d")
    with Tx() as con:
        for x in sys_list:
            con.execute("INSERT OR REPLACE INTO history(project_id,day,system,cost,em,parts,complete) VALUES (?,?,?,?,?,?,?)",
                        (pid, day, x["code"], x["cost"], x["em"], x["parts"], x["complete"]))
    return {
        "project": proj,
        "systems": sys_list,
        "total": {"cost": sum(s["cost"] for s in sys_list), "em": sum(s["em"] for s in sys_list),
                  "parts": sum(s["parts"] for s in sys_list), "complete": sum(s["complete"] for s in sys_list)},
        "top_cost": sorted(top, key=lambda x: -x["cost"])[:8],
        "top_em": sorted(top, key=lambda x: -x["em"])[:8],
        "severity": sev, "owners": sorted(owners.values(), key=lambda o: -o["open"]), "status": status,
        "by_type": by_type, "recent": recent, "required": req,
    }


@app.get("/api/projects/{pid}/plausibility")
def plausibility(pid: int):
    """Outliers judges look for: cost/kg and CO2e/kg against parts of the same material,
    process time per kg against the same process, made parts without mass, overall CO2e per kg."""
    import math
    import statistics
    with Tx() as con:
        asms, parts, by_part = load_all(con, pid)
        req = required_systems(con, pid)
    amap = {a["id"]: a for a in asms}
    rows_ = []
    no_mass = []
    proc = {}
    for p in parts:
        a = amap.get(p["assembly_id"]) or {}
        if p["pending_delete"] or a.get("system") not in req:
            continue
        subs = [x for x in by_part.get(p["id"], []) if not x["pending_delete"]]
        t = calc.totals(subs, 1)
        mass = calc.f(p.get("mass_kg")) or _part_mass(subs)
        mats = [x for x in subs if x["type"] == "m"]
        # the material that dominates the part (highest cost, then CO2e) defines the comparison group
        main = max(mats, key=lambda x: (calc.f(x["costs"]) * calc.f(x["quantity"], 1), calc.f(x["emissions"]) * calc.f(x["quantity"], 1)), default=None)
        mat = ((main or {}).get("subtype") or "?")
        base = {"part_id": p["id"], "part_no": p["part_no"], "part": p["part"], "system": a.get("system"),
                "assembly": a.get("assembly"), "makebuy": p["makebuy"], "material": mat, "mass": mass,
                "cost": t["cost_unit"], "em": t["em_unit"], "quantity": p["quantity"]}
        if p["makebuy"] == "m":
            if mass <= 0:
                no_mass.append(base)
            else:
                rows_.append(base)
                for x in subs:
                    c = x.get("calc") or {}
                    if x["type"] == "p" and c.get("mode") == "process" and calc.f(c.get("hours")) > 0:
                        proc.setdefault(x["subtype"] or "?", []).append(dict(base, hours=calc.f(c.get("hours")) * calc.f(x["quantity"], 1), process=x["subtype"]))

    def outliers(items, key, label, group_key):
        out = []
        groups = {}
        for it in items:
            groups.setdefault(it[group_key], []).append(it)
        for g, lst in groups.items():
            vals = [(it, math.log(it[key])) for it in lst if it[key] > 0]
            if len(vals) < 4:
                continue
            logs = [v for _, v in vals]
            med = statistics.median(logs)
            mad = statistics.median([abs(v - med) for v in logs]) or 0.15
            for it, v in vals:
                z = (v - med) / (1.4826 * mad)
                if abs(z) >= 3:
                    out.append(dict(it, metric=label, group=g, value=math.exp(v), median=math.exp(med),
                                    factor=math.exp(v - med), direction="hoch" if z > 0 else "niedrig", n=len(vals)))
        return out

    for r in rows_:
        r["cost_per_kg"] = r["cost"] / r["mass"]
        r["em_per_kg"] = r["em"] / r["mass"]
    findings = outliers(rows_, "cost_per_kg", "€/kg", "material") + outliers(rows_, "em_per_kg", "kg CO2e/kg", "material")
    plist = [dict(x, h_per_kg=x["hours"] / x["mass"]) for lst in proc.values() for x in lst]
    findings += outliers(plist, "h_per_kg", "h/kg", "process")
    findings.sort(key=lambda f: -abs(math.log(f["factor"])))
    total_mass = sum(r["mass"] * calc.f(r["quantity"], 1) for r in rows_)
    total_em = sum(r["em"] * calc.f(r["quantity"], 1) for r in rows_)
    total_cost = sum(r["cost"] * calc.f(r["quantity"], 1) for r in rows_)
    return {"findings": findings, "no_mass": no_mass, "made_with_mass": len(rows_),
            "overview": {"mass": total_mass, "em": total_em, "cost": total_cost,
                         "em_per_kg": total_em / total_mass if total_mass else None,
                         "cost_per_kg": total_cost / total_mass if total_mass else None}}


# ---------------------------------------------------------------- series scenarios & trade-offs
@app.get("/api/projects/{pid}/scope-lines")
def scope_lines(pid: int, part_id: Optional[int] = None, assembly_id: Optional[int] = None):
    """Parts with their subparts for a part or an assembly (input of the series model)."""
    with Tx() as con:
        if part_id:
            plist = rows(con.execute("SELECT * FROM parts WHERE id=? AND project_id=?", (part_id, pid)))
        else:
            plist = rows(con.execute("SELECT * FROM parts WHERE assembly_id=? AND project_id=? AND pending_delete=0 ORDER BY part_no, id", (assembly_id, pid)))
        for p in plist:
            p["subparts"] = [sub_out(x) for x in con.execute("SELECT * FROM subparts WHERE part_id=? AND pending_delete=0 ORDER BY sorting, id", (p["id"],))]
            p["mass"] = calc.f(p.get("mass_kg")) or _part_mass(p["subparts"])
    return {"parts": plist}


@app.get("/api/projects/{pid}/scenarios")
def list_scenarios(pid: int):
    with Tx() as con:
        out = rows(con.execute("SELECT * FROM scenarios WHERE project_id=? ORDER BY updated_at DESC", (pid,)))
    for r in out:
        r["data"] = jload(r["data"], {})
    return out


@app.post("/api/projects/{pid}/scenarios")
def add_scenario(pid: int, req: Request, body: dict = Body(...)):
    with Tx() as con:
        cur = con.execute("INSERT INTO scenarios(project_id,name,data,updated_at,updated_by) VALUES (?,?,?,?,?)",
                          (pid, body.get("name") or "Szenario", json.dumps(body.get("data") or {}), now(), who(req)))
        r = one(con.execute("SELECT * FROM scenarios WHERE id=?", (cur.lastrowid,)))
    r["data"] = jload(r["data"], {})
    return r


@app.put("/api/scenarios/{sid}")
def save_scenario(sid: int, req: Request, body: dict = Body(...)):
    with Tx() as con:
        r = one(con.execute("SELECT * FROM scenarios WHERE id=?", (sid,)))
        if not r:
            raise HTTPException(404, "Szenario nicht gefunden")
        con.execute("UPDATE scenarios SET name=?, data=?, updated_at=?, updated_by=? WHERE id=?",
                    (body.get("name") or "Szenario", json.dumps(body.get("data") or {}), now(), who(req), sid))
        r = one(con.execute("SELECT * FROM scenarios WHERE id=?", (sid,)))
    r["data"] = jload(r["data"], {})
    return r


@app.delete("/api/scenarios/{sid}")
def delete_scenario(sid: int):
    with Tx() as con:
        con.execute("DELETE FROM scenarios WHERE id=?", (sid,))
    return {"ok": True}


@app.get("/api/projects/{pid}/analytics")
def analytics(pid: int, scope: str = "required"):
    """Per-part cost and CO2e split by subpart category, for the charts."""
    with Tx() as con:
        asms, parts, by_part = load_all(con, pid)
        req = required_systems(con, pid)
    amap = {a["id"]: a for a in asms}
    out = []
    for p in parts:
        a = amap.get(p["assembly_id"]) or {}
        if p["pending_delete"] or (scope == "required" and a.get("system") not in req):
            continue
        q = calc.f(p["quantity"], 1)
        split = {k: {"cost": 0.0, "em": 0.0} for k in calc.TYPES}
        mass = 0.0  # kg per vehicle, from material calculators (dot size in the make/buy matrix)
        for sb in by_part.get(p["id"], []):
            if sb["pending_delete"] or sb["type"] not in split:
                continue
            if sb["type"] == "m":
                mass += calc.f(sb["quantity"], 1) * calc.f((sb.get("calc") or {}).get("mass")) * q
            split[sb["type"]]["cost"] += calc.f(sb["quantity"], 1) * calc.f(sb["costs"]) * q
            split[sb["type"]]["em"] += calc.f(sb["quantity"], 1) * calc.f(sb["emissions"]) * q
        out.append({"id": p["id"], "part_no": p["part_no"], "part_no_custom": p.get("part_no_custom"), "part": p["part"], "makebuy": p["makebuy"], "quantity": q,
                    "system": a.get("system") or "?", "assembly": a.get("assembly") or "", "sub_assembly": a.get("sub_assembly") or "",
                    "split": split, "mass": round(mass, 4), "cost": sum(v["cost"] for v in split.values()), "em": sum(v["em"] for v in split.values())})
    return {"parts": out, "required": req, "systems": calc.SYSTEMS}


@app.get("/api/projects/{pid}/targets")
def get_targets(pid: int):
    """Cost and CO2e targets per system/assembly (top-down) against the CCBOM (bottom-up), plus history."""
    with Tx() as con:
        t = _setting_json(con, pid, "targets", {"systems": {}, "assemblies": {}})
        hist = rows(con.execute("SELECT * FROM history WHERE project_id=? ORDER BY day", (pid,)))
        asms = rows(con.execute("SELECT id, system, assembly, sub_assembly FROM assemblies WHERE project_id=?", (pid,)))
        req = required_systems(con, pid)
    tree_ = tree(pid)
    actual_a = {a["id"]: {"cost": a["cost"], "em": a["em"]} for a in tree_["assemblies"]}
    return {"targets": t, "history": hist, "required": req, "assemblies": asms, "actual_assemblies": actual_a,
            "freeze_at": (one_project(pid) or {}).get("freeze_at")}


def one_project(pid):
    with Tx() as con:
        return one(con.execute("SELECT * FROM projects WHERE id=?", (pid,)))


@app.put("/api/projects/{pid}/targets")
def put_targets(pid: int, req: Request, body: dict = Body(...)):
    t = {"systems": body.get("systems") or {}, "assemblies": body.get("assemblies") or {}, "note": body.get("note") or ""}
    with Tx() as con:
        con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, "targets", json.dumps(t)))
        log(con, pid, who(req), "project", pid, "Kostenziele geändert")
    return t


@app.get("/api/projects/{pid}/checks")
def checks(pid: int):
    with Tx() as con:
        asms, parts, by_part = load_all(con, pid)
        req = required_systems(con, pid)
    amap = {a["id"]: a for a in asms}
    out = []
    seen_no = {}
    out += calc.check_systems(parts, by_part, amap, req)
    for p in parts:
        if p["pending_delete"] or (amap.get(p["assembly_id"]) or {}).get("system") not in req:
            continue
        out += calc.check_part(p, by_part.get(p["id"], []), amap.get(p["assembly_id"]))
        if p["part_no"]:
            if p["part_no"] in seen_no:
                out.append({"severity": "error", "rule": "Daten", "message": f"Part-Nr. {p['part_no']} doppelt.",
                            "part_id": p["id"], "subpart_id": None, "part_no": p["part_no"], "part": p["part"],
                            "system": (amap.get(p["assembly_id"]) or {}).get("system"), "assembly": None})
            seen_no[p["part_no"]] = p["id"]
    for a in asms:
        if not a["uid"] and a["system"] in req:
            out.append({"severity": "warn", "rule": "Upload", "message": f"Assembly „{a['assembly']}“ gibt es nur lokal. Erst auf der Wettbewerbs-Website anlegen und Snapshot neu importieren, sonst fehlen ihre Parts im Export.",
                        "part_id": None, "subpart_id": None, "part_no": a["assembly_no"], "part": a["assembly"],
                        "system": a["system"], "assembly": a["assembly"]})
    order = {"error": 0, "warn": 1, "info": 2}
    out.sort(key=lambda i: (order[i["severity"]], i["system"] or "", i["part_no"] or ""))
    return out


# ---------------------------------------------------------------- assemblies
@app.post("/api/projects/{pid}/assemblies")
def add_assembly(pid: int, req: Request, body: dict = Body(...)):
    with Tx() as con:
        cur = con.execute("INSERT INTO assemblies(project_id,uid,system,assembly,sub_assembly,assembly_no,comments) VALUES (?,?,?,?,?,?,?)",
                          (pid, body.get("uid") or None, body.get("system") or "", body.get("assembly") or "",
                           body.get("sub_assembly") or "", body.get("assembly_no") or "", body.get("comments") or ""))
        log(con, pid, who(req), "assembly", cur.lastrowid, "create", label=body.get("assembly"))
        return one(con.execute("SELECT * FROM assemblies WHERE id=?", (cur.lastrowid,)))


@app.patch("/api/assemblies/{aid}")
def edit_assembly(aid: int, body: dict = Body(...)):
    allowed = {"uid", "system", "assembly", "sub_assembly", "assembly_no", "comments"}
    with Tx() as con:
        for k, v in body.items():
            if k in allowed:
                con.execute(f"UPDATE assemblies SET {k}=? WHERE id=?", (v, aid))
        return one(con.execute("SELECT * FROM assemblies WHERE id=?", (aid,)))


@app.delete("/api/assemblies/{aid}")
def del_assembly(aid: int):
    with Tx() as con:
        n = con.execute("SELECT COUNT(*) FROM parts WHERE assembly_id=?", (aid,)).fetchone()[0]
        if n:
            raise HTTPException(400, "Assembly enthält noch Parts.")
        con.execute("DELETE FROM assemblies WHERE id=?", (aid,))
        return {"ok": True}


# ---------------------------------------------------------------- parts
PART_FIELDS = {"assembly_id", "part", "part_no_custom", "makebuy", "quantity", "comments", "owner", "status", "notes", "part_no", "mass_kg"}


@app.get("/api/parts/{part_id}")
def part_detail(part_id: int):
    with Tx() as con:
        p = get_part(con, part_id)
        a = one(con.execute("SELECT * FROM assemblies WHERE id=?", (p["assembly_id"],)))
        subs = [sub_out(s) for s in con.execute("SELECT * FROM subparts WHERE part_id=? ORDER BY sorting, id", (part_id,))]
        hist = rows(con.execute("SELECT * FROM changelog WHERE (entity='part' AND entity_id=?) OR (entity='subpart' AND part_no=? AND part_no IS NOT NULL AND part_no!='') ORDER BY id DESC LIMIT 30", (part_id, p["part_no"])))
        req = required_systems(con, p["project_id"])
        p["has_files"] = bool(con.execute("SELECT 1 FROM attachments WHERE part_id=? LIMIT 1", (part_id,)).fetchone())
    p["assembly"] = a
    p["subparts"] = subs
    p.update(calc.totals(subs, p["quantity"]))
    p["in_scope"] = bool(a and a["system"] in req)
    p["issues"] = calc.check_part(p, subs, a) if p["in_scope"] else []
    p["history"] = hist
    with Tx() as con:
        p["attachments"] = rows(con.execute("SELECT * FROM attachments WHERE part_id=? ORDER BY sorting, id", (part_id,)))
    return p


@app.post("/api/projects/{pid}/parts")
def add_part(pid: int, req: Request, body: dict = Body(...)):
    with Tx() as con:
        cur = con.execute("INSERT INTO parts(project_id,assembly_id,part,part_no_custom,makebuy,quantity,comments,owner,status,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                          (pid, body["assembly_id"], body.get("part") or "Neues Part", body.get("part_no_custom") or "",
                           body.get("makebuy") or "b", body.get("quantity") or 1, body.get("comments") or "",
                           body.get("owner") or "", "open", now(), who(req)))
        log(con, pid, who(req), "part", cur.lastrowid, "create", label=body.get("part"))
        return {"id": cur.lastrowid}


@app.patch("/api/parts/{part_id}")
def edit_part(part_id: int, req: Request, body: dict = Body(...)):
    with Tx() as con:
        p = get_part(con, part_id)
        for k, v in body.items():
            if k in PART_FIELDS and str(p.get(k)) != str(v):
                con.execute(f"UPDATE parts SET {k}=?, updated_at=?, updated_by=? WHERE id=?", (v, now(), who(req), part_id))
                if k not in ("notes",):
                    log(con, p["project_id"], who(req), "part", part_id, "update", k, p.get(k), v, p["part_no"], p["part"])
        if "makebuy" in body:
            _recalc_part(con, part_id)
    return part_detail(part_id)


@app.delete("/api/parts/{part_id}")
def del_part(part_id: int, req: Request, undo: int = 0):
    with Tx() as con:
        p = get_part(con, part_id)
        if undo:
            con.execute("UPDATE parts SET pending_delete=0 WHERE id=?", (part_id,))
            log(con, p["project_id"], who(req), "part", part_id, "restore", part_no=p["part_no"], label=p["part"])
            return {"ok": True, "pending": False}
        if p["uid"]:
            con.execute("UPDATE parts SET pending_delete=1 WHERE id=?", (part_id,))
            log(con, p["project_id"], who(req), "part", part_id, "delete (beim Upload)", part_no=p["part_no"], label=p["part"])
            return {"ok": True, "pending": True}
        con.execute("DELETE FROM subparts WHERE part_id=?", (part_id,))
        con.execute("DELETE FROM parts WHERE id=?", (part_id,))
        log(con, p["project_id"], who(req), "part", part_id, "delete", part_no=p["part_no"], label=p["part"])
        return {"ok": True, "pending": False}


@app.post("/api/parts/{part_id}/duplicate")
def dup_part(part_id: int, req: Request):
    with Tx() as con:
        p = get_part(con, part_id)
        cur = con.execute("INSERT INTO parts(project_id,assembly_id,part,part_no_custom,makebuy,quantity,comments,owner,status,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                          (p["project_id"], p["assembly_id"], (p["part"] or "") + " (Kopie)", p["part_no_custom"], p["makebuy"],
                           p["quantity"], p["comments"], p["owner"], "open", now(), who(req)))
        nid = cur.lastrowid
        for s in con.execute("SELECT * FROM subparts WHERE part_id=? AND pending_delete=0", (part_id,)).fetchall():
            con.execute("INSERT INTO subparts(part_id,type,subtype,quantity,costs,comments,comments_costs,emissions,comments_emissions,sorting,calc,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        (nid, s["type"], s["subtype"], s["quantity"], s["costs"], s["comments"], s["comments_costs"],
                         s["emissions"], s["comments_emissions"], s["sorting"], s["calc"], now()))
        log(con, p["project_id"], who(req), "part", nid, "duplicate", label=p["part"])
        return {"id": nid}


# ---------------------------------------------------------------- component BOM import (e.g. PCB)
NAME_MAX, COMMENT_MAX = 25, 40  # longest values the competition website keeps (seen in snapshots)


@app.post("/api/projects/{pid}/bom-import")
def bom_import(pid: int, req: Request, body: dict = Body(...)):
    """Create one bought part per BOM line in an assembly, each with a 'Bought Part' material line.
    Lines whose comment (manufacturer + MPN) already exists in the assembly are updated instead."""
    aid = int(body["assembly_id"])
    items = body.get("items") or []
    update = bool(body.get("update_existing", True))
    source = str(body.get("source") or "Stückliste")[:60]
    by = who(req)
    created = updated = 0
    with Tx() as con:
        a = one(con.execute("SELECT * FROM assemblies WHERE id=? AND project_id=?", (aid, pid)))
        if not a:
            raise HTTPException(404, "Assembly nicht gefunden")
        existing = {}
        for p in con.execute("SELECT * FROM parts WHERE assembly_id=? AND pending_delete=0", (aid,)).fetchall():
            key = (p["comments"] or "").strip().lower()
            if key:
                existing[key] = dict(p)
        for it in items:
            name = str(it.get("part") or "").strip()[:NAME_MAX] or "Bauteil"
            comment = str(it.get("comments") or "").strip()[:COMMENT_MAX]
            qty = calc.f(it.get("quantity"), 1) or 1
            price = round(calc.f(it.get("unit_price")), 6)
            sub_comment = str(it.get("sub_comment") or "").strip()[:COMMENT_MAX]
            cost_comment = str(it.get("cost_comment") or "").strip()[:COMMENT_MAX]
            hit = existing.get(comment.lower()) if (update and comment) else None
            if hit:
                con.execute("UPDATE parts SET quantity=?, updated_at=?, updated_by=? WHERE id=?", (qty, now(), by, hit["id"]))
                sub = one(con.execute("SELECT * FROM subparts WHERE part_id=? AND type='m' AND pending_delete=0 ORDER BY sorting, id LIMIT 1", (hit["id"],)))
                if sub:
                    if price > 0:
                        con.execute("UPDATE subparts SET costs=?, emissions=0, comments_costs=?, updated_at=? WHERE id=?", (price, cost_comment or sub["comments_costs"], now(), sub["id"]))
                else:
                    con.execute("INSERT INTO subparts(part_id,type,subtype,quantity,costs,comments,comments_costs,emissions,sorting,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                                (hit["id"], "m", "Bought Part", 1, price, sub_comment, cost_comment, 0, 1, now()))
                updated += 1
                continue
            cur = con.execute("INSERT INTO parts(project_id,assembly_id,part,makebuy,quantity,comments,owner,status,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)",
                              (pid, aid, name, "b", qty, comment, by, "open", now(), by))
            con.execute("INSERT INTO subparts(part_id,type,subtype,quantity,costs,comments,comments_costs,emissions,sorting,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (cur.lastrowid, "m", "Bought Part", 1, price, sub_comment, cost_comment, 0, 1, now()))
            if comment:
                existing[comment.lower()] = {"id": cur.lastrowid}
            created += 1
        log(con, pid, by, "assembly", aid, f"Stückliste importiert: {created} neu, {updated} aktualisiert", label=f"{a['assembly']}{' / ' + a['sub_assembly'] if a['sub_assembly'] else ''} ({source})")
    return {"created": created, "updated": updated}


# ---------------------------------------------------------------- CAD model for the 3D heatmap
CAD_EXT = {".step": "step", ".stp": "step", ".glb": "glb", ".gltf": "gltf", ".stl": "stl"}


def _setting_json(con, pid, key, default):
    r = con.execute("SELECT value FROM settings WHERE project_id=? AND key=?", (pid, key)).fetchone()
    return jload(r["value"], default) if r else default


@app.post("/api/projects/{pid}/cad")
async def upload_cad(pid: int, req: Request, file: UploadFile = File(...)):
    import shutil
    import uuid
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in CAD_EXT:
        raise HTTPException(400, "Bitte STEP (.stp, .step), GLB/glTF oder STL hochladen.")
    folder = os.path.join(UPLOADS, str(pid))
    os.makedirs(folder, exist_ok=True)
    stored = "cad_" + uuid.uuid4().hex + ext
    path = os.path.join(folder, stored)
    with open(path, "wb") as out:  # stream to disk, whole-car models can be hundreds of MB
        shutil.copyfileobj(file.file, out, 1024 * 1024)
    size = os.path.getsize(path)
    with Tx() as con:
        old = _setting_json(con, pid, "cad_model", None)
        meta = {"stored": stored, "filename": file.filename, "format": CAD_EXT[ext], "size": size, "by": who(req), "at": now()}
        con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, "cad_model", json.dumps(meta)))
        log(con, pid, who(req), "project", pid, "CAD-Modell hochgeladen", label=file.filename)
    if old and old.get("stored") and old["stored"] != stored:
        try:
            os.remove(os.path.join(folder, old["stored"]))
        except OSError:
            pass
    return meta


@app.get("/api/projects/{pid}/cad")
def cad_meta(pid: int):
    with Tx() as con:
        return {"model": _setting_json(con, pid, "cad_model", None), "map": _setting_json(con, pid, "cad_map", {})}


@app.get("/api/projects/{pid}/cad/file")
def cad_file(pid: int):
    with Tx() as con:
        meta = _setting_json(con, pid, "cad_model", None)
    if not meta:
        raise HTTPException(404, "Kein CAD-Modell hochgeladen")
    path = os.path.join(UPLOADS, str(pid), meta["stored"])
    if not os.path.exists(path):
        raise HTTPException(404, "CAD-Datei fehlt")
    return FileResponse(path, media_type="application/octet-stream", filename=meta["filename"])


@app.put("/api/projects/{pid}/cad/map")
def cad_map(pid: int, req: Request, body: dict = Body(...)):
    """Manual assignment of a CAD node (cleaned name) to a CCBOM part; part_id null removes it."""
    key = str(body.get("key") or "")[:200]
    if not key:
        raise HTTPException(400, "Schlüssel fehlt")
    with Tx() as con:
        m = _setting_json(con, pid, "cad_map", {})
        if body.get("part_id"):
            m[key] = int(body["part_id"])
        else:
            m.pop(key, None)
        con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, "cad_map", json.dumps(m)))
    return {"map": m}


@app.delete("/api/projects/{pid}/cad")
def delete_cad(pid: int, req: Request):
    with Tx() as con:
        meta = _setting_json(con, pid, "cad_model", None)
        con.execute("DELETE FROM settings WHERE project_id=? AND key='cad_model'", (pid,))
        log(con, pid, who(req), "project", pid, "CAD-Modell entfernt", label=(meta or {}).get("filename"))
    if meta:
        try:
            os.remove(os.path.join(UPLOADS, str(pid), meta["stored"]))
        except OSError:
            pass
    return {"ok": True}


# ---------------------------------------------------------------- attachments (Supporting Material, S 3.5)
UPLOADS = os.path.join(db.DATA, "uploads")
IMG_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}


@app.post("/api/projects/{pid}/attachments")
async def upload_attachment(pid: int, req: Request, file: UploadFile = File(...), part_id: Optional[int] = Form(None),
                            assembly_id: Optional[int] = Form(None), caption: str = Form(""), kind: str = Form("photo")):
    import uuid
    mime = (file.content_type or "").lower()
    if mime not in IMG_TYPES:
        raise HTTPException(400, "Nur Bilder (JPG, PNG, WebP). Zeichnungen bitte als PNG exportieren.")
    data = await file.read()
    if len(data) > 15 * 1024 * 1024:
        raise HTTPException(400, "Datei ist größer als 15 MB.")
    folder = os.path.join(UPLOADS, str(pid))
    os.makedirs(folder, exist_ok=True)
    stored = uuid.uuid4().hex + IMG_TYPES[mime]
    with open(os.path.join(folder, stored), "wb") as fh:
        fh.write(data)
    with Tx() as con:
        mx = con.execute("SELECT COALESCE(MAX(sorting),0) FROM attachments WHERE project_id=? AND part_id IS ? AND assembly_id IS ?", (pid, part_id, assembly_id)).fetchone()[0]
        cur = con.execute("INSERT INTO attachments(project_id,part_id,assembly_id,filename,stored,mime,size,caption,kind,sorting,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                          (pid, part_id, assembly_id, (file.filename or "")[:120], stored, mime, len(data), caption[:200], kind if kind in ("photo", "drawing") else "photo", mx + 1, now(), who(req)))
        log(con, pid, who(req), "attachment", cur.lastrowid, "upload", label=file.filename)
        return one(con.execute("SELECT * FROM attachments WHERE id=?", (cur.lastrowid,)))


@app.get("/api/attachments/{aid}/file")
def attachment_file(aid: int):
    with Tx() as con:
        a = one(con.execute("SELECT * FROM attachments WHERE id=?", (aid,)))
    if not a:
        raise HTTPException(404, "Datei nicht gefunden")
    path = os.path.join(UPLOADS, str(a["project_id"]), a["stored"])
    if not os.path.exists(path):
        raise HTTPException(404, "Datei nicht gefunden")
    return FileResponse(path, media_type=a["mime"], headers={"Cache-Control": "max-age=86400"})


@app.patch("/api/attachments/{aid}")
def edit_attachment(aid: int, body: dict = Body(...)):
    with Tx() as con:
        for k in ("caption", "kind", "sorting"):
            if k in body:
                con.execute(f"UPDATE attachments SET {k}=? WHERE id=?", (body[k], aid))
        return one(con.execute("SELECT * FROM attachments WHERE id=?", (aid,)))


@app.delete("/api/attachments/{aid}")
def delete_attachment(aid: int, req: Request):
    with Tx() as con:
        a = one(con.execute("SELECT * FROM attachments WHERE id=?", (aid,)))
        if not a:
            raise HTTPException(404, "Datei nicht gefunden")
        con.execute("DELETE FROM attachments WHERE id=?", (aid,))
        log(con, a["project_id"], who(req), "attachment", aid, "delete", label=a["filename"])
    try:
        os.remove(os.path.join(UPLOADS, str(a["project_id"]), a["stored"]))
    except OSError:
        pass
    return {"ok": True}


@app.get("/api/projects/{pid}/attachments")
def list_attachments(pid: int, part_id: Optional[int] = None, assembly_id: Optional[int] = None):
    with Tx() as con:
        if part_id:
            return rows(con.execute("SELECT * FROM attachments WHERE part_id=? ORDER BY sorting, id", (part_id,)))
        if assembly_id:
            return rows(con.execute("SELECT * FROM attachments WHERE assembly_id=? AND part_id IS NULL ORDER BY sorting, id", (assembly_id,)))
        return rows(con.execute("SELECT * FROM attachments WHERE project_id=? ORDER BY sorting, id", (pid,)))


@app.get("/api/projects/{pid}/supporting")
def supporting(pid: int):
    """Structure of the Supporting Material File: required systems -> assemblies -> parts, with images."""
    with Tx() as con:
        proj = one(con.execute("SELECT * FROM projects WHERE id=?", (pid,)))
        asms, parts, by_part = load_all(con, pid)
        req = required_systems(con, pid)
        att = rows(con.execute("SELECT * FROM attachments WHERE project_id=? ORDER BY sorting, id", (pid,)))
    by_p, by_a = {}, {}
    for a in att:
        if a["part_id"]:
            by_p.setdefault(a["part_id"], []).append(a)
        elif a["assembly_id"]:
            by_a.setdefault(a["assembly_id"], []).append(a)
    out = []
    for a in sorted([x for x in asms if x["system"] in req], key=lambda x: (req.index(x["system"]), x["assembly"] or "", x["sub_assembly"] or "")):
        plist = []
        for p in parts:
            if p["assembly_id"] != a["id"] or p["pending_delete"]:
                continue
            subs = [x for x in by_part.get(p["id"], []) if not x["pending_delete"]]
            t = calc.totals(subs, p["quantity"])
            plist.append({"id": p["id"], "part_no": p["part_no"], "part": p["part"], "makebuy": p["makebuy"], "quantity": p["quantity"],
                          "comments": p["comments"], "mass_kg": p.get("mass_kg"), "cost": t["cost"], "em": t["em"],
                          "materials": sorted({x["subtype"] for x in subs if x["type"] == "m" and x["subtype"]}),
                          "processes": [x["subtype"] for x in subs if x["type"] == "p" and x["subtype"]],
                          "images": by_p.get(p["id"], [])})
        out.append({"id": a["id"], "system": a["system"], "assembly": a["assembly"], "sub_assembly": a["sub_assembly"],
                    "assembly_no": a["assembly_no"], "images": by_a.get(a["id"], []), "parts": plist})
    return {"project": proj, "required": req, "assemblies": out}


# ---------------------------------------------------------------- subparts
SUB_FIELDS = {"type", "subtype", "quantity", "costs", "comments", "comments_costs", "emissions", "comments_emissions", "sorting", "calc"}


def _recalc_part(con, part_id):
    p = get_part(con, part_id)
    for s in con.execute("SELECT * FROM subparts WHERE part_id=?", (part_id,)).fetchall():
        s = sub_out(s)
        if s["calc"] and s["calc"].get("mode", "manual") != "manual" or (s["type"] == "m"):
            c, e = calc.apply_calc(s, p)
            con.execute("UPDATE subparts SET costs=?, emissions=? WHERE id=?", (c, e, s["id"]))


def _save_sub(con, sid, part, data, by):
    s = sub_out(one(con.execute("SELECT * FROM subparts WHERE id=?", (sid,))))
    old = dict(s)
    for k, v in data.items():
        if k in SUB_FIELDS:
            s[k] = v
    if s.get("calc") and s["calc"].get("mode", "manual") != "manual":
        s["costs"], s["emissions"] = calc.apply_calc(s, part)
    elif part.get("makebuy") == "b" and s["type"] == "m" or calc.is_bought_material(s):
        s["emissions"] = 0.0
    con.execute("UPDATE subparts SET type=?, subtype=?, quantity=?, costs=?, comments=?, comments_costs=?, emissions=?, comments_emissions=?, sorting=?, calc=?, updated_at=? WHERE id=?",
                (s["type"], s["subtype"], calc.f(s["quantity"], 1), calc.f(s["costs"]), s["comments"], s["comments_costs"],
                 calc.f(s["emissions"]), s["comments_emissions"], int(calc.f(s["sorting"])),
                 json.dumps(s["calc"]) if s.get("calc") else None, now(), sid))
    for k in ("subtype", "quantity", "costs", "emissions", "comments"):
        if str(old.get(k)) != str(s.get(k)):
            log(con, part["project_id"], by, "subpart", sid, "update", k, old.get(k), s.get(k), part["part_no"], part["part"])
    con.execute("UPDATE parts SET updated_at=?, updated_by=? WHERE id=?", (now(), by, part["id"]))
    if (s.get("calc") or {}).get("mode") != "surcharge":
        _refresh_surcharges(con, part["id"])


@app.post("/api/parts/{part_id}/subparts")
def add_sub(part_id: int, req: Request, body: dict = Body(...)):
    with Tx() as con:
        p = get_part(con, part_id)
        mx = con.execute("SELECT COALESCE(MAX(sorting),0) FROM subparts WHERE part_id=?", (part_id,)).fetchone()[0]
        cur = con.execute("INSERT INTO subparts(part_id,type,subtype,quantity,costs,emissions,sorting,updated_at) VALUES (?,?,?,?,?,?,?,?)",
                          (part_id, body.get("type") or "m", body.get("subtype") or "", 1, 0, 0, mx + 1, now()))
        sid = cur.lastrowid
        _save_sub(con, sid, p, body, who(req))
        log(con, p["project_id"], who(req), "subpart", sid, "create", None, None, f"{body.get('type')}: {body.get('subtype')}", p["part_no"], p["part"])
    return part_detail(part_id)


@app.patch("/api/subparts/{sid}")
def edit_sub(sid: int, req: Request, body: dict = Body(...)):
    with Tx() as con:
        s = one(con.execute("SELECT * FROM subparts WHERE id=?", (sid,)))
        if not s:
            raise HTTPException(404, "Subpart nicht gefunden")
        p = get_part(con, s["part_id"])
        seen = body.pop("if_updated_at", None)
        if seen and s["updated_at"] and s["updated_at"] != seen and not body.pop("force", False):
            last = one(con.execute("SELECT by FROM changelog WHERE entity='subpart' AND entity_id=? ORDER BY id DESC LIMIT 1", (sid,)))
            raise HTTPException(409, f"{(last or {}).get('by') or 'Jemand'} hat diese Zeile geändert, während du sie offen hattest.")
        body.pop("force", None)
        _save_sub(con, sid, p, body, who(req))
    return part_detail(s["part_id"])


@app.delete("/api/subparts/{sid}")
def del_sub(sid: int, req: Request, undo: int = 0):
    with Tx() as con:
        s = one(con.execute("SELECT * FROM subparts WHERE id=?", (sid,)))
        if not s:
            raise HTTPException(404, "Subpart nicht gefunden")
        p = get_part(con, s["part_id"])
        if undo:
            con.execute("UPDATE subparts SET pending_delete=0 WHERE id=?", (sid,))
        elif s["uid"]:
            con.execute("UPDATE subparts SET pending_delete=1 WHERE id=?", (sid,))
        else:
            con.execute("DELETE FROM subparts WHERE id=?", (sid,))
        log(con, p["project_id"], who(req), "subpart", sid, "restore" if undo else "delete", None, f"{s['type']}: {s['subtype']}", None, p["part_no"], p["part"])
        _refresh_surcharges(con, p["id"])
    return part_detail(s["part_id"])


@app.post("/api/parts/{part_id}/reorder")
def reorder(part_id: int, body: dict = Body(...)):
    with Tx() as con:
        for i, sid in enumerate(body.get("ids", [])):
            con.execute("UPDATE subparts SET sorting=? WHERE id=? AND part_id=?", (i + 1, sid, part_id))
    return part_detail(part_id)


# ---------------------------------------------------------------- factors
@app.get("/api/factors/meta")
def factor_meta():
    fac = db.factors()
    if fac is None:
        return {"available": False}
    meta = {r["k"]: r["v"] for r in fac.execute("SELECT k, v FROM meta")}
    meta["ecoinvent_count"] = fac.execute("SELECT COUNT(*) FROM ecoinvent").fetchone()[0]
    meta["idemat_count"] = fac.execute("SELECT COUNT(*) FROM idemat").fetchone()[0]
    meta["available"] = True
    return meta


def fts_query(q):
    words = [w for w in re.findall(r"[\w\-\.]+", q.lower()) if w]
    return " ".join(f'"{w}"*' for w in words)


@app.get("/api/factors/search")
def factor_search(q: str = "", source: str = "all", unit: str = "", markets: int = 1, limit: int = 40):
    fac = db.factors()
    if fac is None:
        return {"ecoinvent": [], "idemat": []}
    out = {"ecoinvent": [], "idemat": []}
    fq = fts_query(q)
    if not fq:
        return out
    if source in ("all", "ecoinvent"):
        sql = ("SELECT e.id, e.name, e.location, e.product, e.unit, e.gwp, e.price_eur2005, e.is_market FROM ecoinvent_fts f "
               "JOIN ecoinvent e ON e.id=f.id WHERE ecoinvent_fts MATCH ?")
        args = [fq]
        if markets:
            sql += " AND e.is_market=1"
        if unit:
            sql += " AND e.unit=?"
            args.append(unit)
        sql += " ORDER BY (e.location IN ('DE','RER','Europe without Switzerland','GLO')) DESC, bm25(ecoinvent_fts) LIMIT ?"
        args.append(limit)
        out["ecoinvent"] = [dict(r) for r in fac.execute(sql, args)]
    if source in ("all", "idemat"):
        out["idemat"] = [dict(r) for r in fac.execute(
            "SELECT i.id, i.name, i.grp, i.unit, i.gwp FROM idemat_fts f JOIN idemat i ON i.id=f.id WHERE idemat_fts MATCH ? ORDER BY bm25(idemat_fts) LIMIT ?",
            (fq, limit))]
    return out


@app.get("/api/factors/{source}/{fid:path}")
def factor_get(source: str, fid: str):
    fac = db.factors()
    if fac is None:
        raise HTTPException(404, "Faktor-Datenbank fehlt")
    t = "ecoinvent" if source == "ecoinvent" else "idemat"
    r = fac.execute(f"SELECT * FROM {t} WHERE id=?", (fid,)).fetchone()
    if not r:
        raise HTTPException(404, "Faktor nicht gefunden")
    return dict(r)


# ---------------------------------------------------------------- library
LIB = {
    "rates": ["name", "kind", "params", "cost_per_h", "power_kw", "notes"],
    "materials": ["name", "subtype", "price_per_kg", "factor_source", "factor_id", "factor_name", "factor", "factor_unit", "notes"],
    "currencies": ["code", "rate_to_eur", "source", "date"],
    "locations": ["name", "kind", "address", "notes"],
    "overheads": ["name", "kind", "unit", "params", "cost_per_unit", "em_per_unit", "notes"],
    "chains": ["name", "tech", "params", "steps", "notes"],
}
LIB_ORDER = {"rates": "kind, name", "materials": "name", "currencies": "code", "locations": "kind, name", "overheads": "kind, name", "chains": "id"}
JSON_COLS = {("rates", "params"), ("overheads", "params"), ("chains", "params"), ("chains", "steps")}


def lib_row(table, r):
    r = dict(r)
    if table in ("rates", "overheads"):
        r["params"] = jload(r.get("params"), {})
    if table == "chains":
        r["params"] = jload(r.get("params"), [])
        r["steps"] = jload(r.get("steps"), [])
    return r


@app.get("/api/projects/{pid}/library")
def library(pid: int):
    with Tx() as con:
        # CCBOMs created before process chains existed get the standard chains once
        if not con.execute("SELECT 1 FROM settings WHERE project_id=? AND key='chains_seeded'", (pid,)).fetchone():
            seed.seed_chains(con, pid)
        else:
            seed.upgrade_chains(con, pid)
        seed.upgrade_library(con, pid)
        out = {t: [lib_row(t, r) for r in con.execute(f"SELECT * FROM {t} WHERE project_id=? ORDER BY {LIB_ORDER[t]}", (pid,))] for t in LIB}
        out["settings"] = settings_of(con, pid)
        # usage counts: how many subparts use a rate/material
        use_r, use_m, use_o = {}, {}, {}
        for (c,) in con.execute("SELECT s.calc FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? AND s.calc IS NOT NULL", (pid,)):
            c = jload(c, {})
            if c.get("rate_id"):
                use_r[c["rate_id"]] = use_r.get(c["rate_id"], 0) + 1
            if c.get("material_id"):
                use_m[c["material_id"]] = use_m.get(c["material_id"], 0) + 1
            if c.get("overhead_id"):
                use_o[c["overhead_id"]] = use_o.get(c["overhead_id"], 0) + 1
        for r in out["rates"]:
            r["used"] = use_r.get(r["id"], 0)
        for m in out["materials"]:
            m["used"] = use_m.get(m["id"], 0)
        for o in out["overheads"]:
            o["used"] = use_o.get(o["id"], 0)
        return out


def _lib_vals(table, body, settings=None):
    vals = {}
    for k in LIB[table]:
        if k in body:
            vals[k] = json.dumps(body[k]) if (table, k) in JSON_COLS else body[k]
    if table == "rates" and "params" in body:
        rate, kw = calc.rate_from_params(body.get("kind", "machine"), body["params"])
        vals["cost_per_h"], vals["power_kw"] = rate, kw
    if table == "overheads" and "params" in body:
        cpu, epu, unit = calc.overhead_from_params(body.get("kind", "other"), body["params"], settings or {})
        vals["cost_per_unit"], vals["em_per_unit"], vals["unit"] = cpu, epu, unit
    return vals


@app.post("/api/projects/{pid}/library/{table}")
def lib_add(pid: int, table: str, body: dict = Body(...)):
    if table not in LIB:
        raise HTTPException(404)
    with Tx() as con:
        vals = _lib_vals(table, body, settings_of(con, pid))
        cols = ",".join(["project_id"] + list(vals))
        cur = con.execute(f"INSERT INTO {table}({cols}) VALUES ({','.join('?'*(len(vals)+1))})", [pid] + list(vals.values()))
        return lib_row(table, con.execute(f"SELECT * FROM {table} WHERE id=?", (cur.lastrowid,)).fetchone())


@app.patch("/api/library/{table}/{rid}")
def lib_edit(table: str, rid: int, req: Request, body: dict = Body(...), propagate: int = 1):
    """Edit a rate/material. With propagate=1 every subpart using it is recalculated."""
    if table not in LIB:
        raise HTTPException(404)
    with Tx() as con:
        cur_row = lib_row(table, con.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone())
        if table in ("rates", "overheads") and "params" in body and "kind" not in body:
            body["kind"] = cur_row["kind"]
        vals = _lib_vals(table, body, settings_of(con, cur_row["project_id"]))
        for k, v in vals.items():
            con.execute(f"UPDATE {table} SET {k}=? WHERE id=?", (v, rid))
        row = lib_row(table, con.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone())
        n = 0
        if propagate and table in ("rates", "materials", "overheads"):
            key = {"rates": "rate_id", "materials": "material_id", "overheads": "overhead_id"}[table]
            for s in con.execute("SELECT s.*, p.makebuy, p.project_id, p.part_no, p.part FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? AND s.calc IS NOT NULL", (row["project_id"],)).fetchall():
                c = jload(s["calc"], {})
                if c.get(key) != rid:
                    continue
                if table == "rates":
                    c["rate"], c["power_kw"] = row["cost_per_h"], row["power_kw"]
                elif table == "overheads":
                    c["cost_per_unit"], c["em_per_unit"], c["unit"], c["name"] = row["cost_per_unit"], row["em_per_unit"], row["unit"], row["name"]
                else:
                    c["price"], c["factor"] = row["price_per_kg"], row["factor"]
                    c["factor_source"], c["factor_id"], c["factor_name"] = row["factor_source"], row["factor_id"], row["factor_name"]
                sd = sub_out(s)
                sd["calc"] = c
                costs, em = calc.apply_calc(sd, {"makebuy": s["makebuy"]})
                con.execute("UPDATE subparts SET calc=?, costs=?, emissions=? WHERE id=?", (json.dumps(c), costs, em, s["id"]))
                n += 1
            if n:
                log(con, row["project_id"], who(req), table[:-1], rid, f"update, {n} Subparts neu berechnet", label=row["name"])
        row["recalculated"] = n
        return row


@app.delete("/api/library/{table}/{rid}")
def lib_del(table: str, rid: int):
    if table not in LIB:
        raise HTTPException(404)
    with Tx() as con:
        con.execute(f"DELETE FROM {table} WHERE id=?", (rid,))
        return {"ok": True}


@app.put("/api/projects/{pid}/settings")
def put_settings(pid: int, body: dict = Body(...), propagate: int = 1):
    with Tx() as con:
        for k, v in body.items():
            con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, k, str(v)))
        n = 0
        if propagate and "grid_factor" in body:
            g = calc.f(body["grid_factor"])
            for s in con.execute("SELECT s.*, p.makebuy FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? AND s.calc LIKE '%\"process\"%'", (pid,)).fetchall():
                sd = sub_out(s)
                sd["calc"]["grid"] = g
                costs, em = calc.apply_calc(sd, {"makebuy": s["makebuy"]})
                con.execute("UPDATE subparts SET calc=?, costs=?, emissions=? WHERE id=?", (json.dumps(sd["calc"]), costs, em, s["id"]))
                n += 1
        out = settings_of(con, pid)
        # shared overhead items use the grid and transport factors: refresh them and their lines
        if propagate and any(k in body for k in ("grid_factor", "transport_factor", "van_factor")):
            n += _refresh_overheads(con, pid, out)
        out["_recalculated"] = n
        return out


def _refresh_surcharges(con, part_id):
    """Keep the three overhead surcharge lines of a part in step with its other lines (full absorption costing)."""
    subs = [sub_out(x) for x in con.execute("SELECT * FROM subparts WHERE part_id=? ORDER BY sorting, id", (part_id,))]
    mine = [x for x in subs if (x.get("calc") or {}).get("mode") == "surcharge" and not x["pending_delete"]]
    if not mine:
        return 0
    pid = con.execute("SELECT project_id FROM parts WHERE id=?", (part_id,)).fetchone()[0]
    costs = calc.surcharge_costs(subs, calc.surcharge_pcts(settings_of(con, pid)))
    n = 0
    for x in mine:
        v = costs.get(x["calc"].get("layer"), 0.0)
        if abs(calc.f(x["costs"]) - v) > 1e-9:
            con.execute("UPDATE subparts SET costs=?, updated_at=? WHERE id=?", (v, now(), x["id"]))
            n += 1
    return n


def _refresh_all_surcharges(con, pid):
    n = 0
    for (part_id,) in con.execute("SELECT id FROM parts WHERE project_id=? AND pending_delete=0", (pid,)).fetchall():
        n += _refresh_surcharges(con, part_id)
    return n


@app.post("/api/projects/{pid}/surcharges/apply")
def apply_surcharges(pid: int, req: Request, body: dict = Body(default={})):
    """Add (or update) the three overhead surcharge lines on made parts: material, production, management and distribution."""
    created = updated = 0
    with Tx() as con:
        pcts = calc.surcharge_pcts(settings_of(con, pid))
        sql = "SELECT p.* FROM parts p JOIN assemblies a ON a.id=p.assembly_id WHERE p.project_id=? AND p.pending_delete=0 AND p.makebuy='m'"
        args = [pid]
        if body.get("assembly_id"):
            sql += " AND p.assembly_id=?"
            args.append(int(body["assembly_id"]))
        elif body.get("system"):
            sql += " AND a.system=?"
            args.append(body["system"])
        else:
            rq = required_systems(con, pid) or [""]
            sql += " AND a.system IN (%s)" % ",".join("?" * len(rq))
            args += rq
        for p in rows(con.execute(sql, args)):
            subs = [sub_out(x) for x in con.execute("SELECT * FROM subparts WHERE part_id=? ORDER BY sorting, id", (p["id"],))]
            costs = calc.surcharge_costs(subs, pcts)
            mx = max([x["sorting"] or 0 for x in subs] + [0])
            for layer, label in calc.SURCHARGE_LAYERS:
                c = {"mode": "surcharge", "layer": layer, "pct": pcts[layer]}
                name = f"{label} {pcts[layer]:g} %"[:40]
                hit = next((x for x in subs if (x.get("calc") or {}).get("mode") == "surcharge" and x["calc"].get("layer") == layer and not x["pending_delete"]), None)
                if hit:
                    con.execute("UPDATE subparts SET calc=?, comments=?, costs=?, emissions=0, updated_at=? WHERE id=?", (json.dumps(c), name, costs[layer], now(), hit["id"]))
                    updated += 1
                else:
                    mx += 1
                    con.execute("INSERT INTO subparts(part_id,type,subtype,quantity,costs,comments,comments_costs,comments_emissions,emissions,sorting,calc,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                                (p["id"], "o", "Other: Overhead", 1, costs[layer], name, "Zuschlag auf Basis der Kosten"[:40], "kein CO2e"[:40], 0, mx, json.dumps(c), now()))
                    created += 1
        log(con, pid, who(req), "overhead", 0, f"Zuschläge angewendet: {created} neu, {updated} aktualisiert", label="Gemeinkosten-Zuschläge")
    return {"created": created, "updated": updated}


def _part_mass(subs):
    """Mass of one piece in kg, from the material calculator lines."""
    return sum(calc.f((s.get("calc") or {}).get("mass")) * calc.f(s.get("quantity"), 1)
               for s in subs if s["type"] == "m" and not s.get("pending_delete") and (s.get("calc") or {}).get("mode") == "material")


def _refresh_overheads(con, pid, settings):
    n = 0
    for o in con.execute("SELECT * FROM overheads WHERE project_id=?", (pid,)).fetchall():
        cpu, epu, unit = calc.overhead_from_params(o["kind"], jload(o["params"], {}), settings)
        con.execute("UPDATE overheads SET cost_per_unit=?, em_per_unit=?, unit=? WHERE id=?", (cpu, epu, unit, o["id"]))
        for s in con.execute("SELECT s.*, p.makebuy FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? AND s.calc LIKE '%overhead_id%'", (pid,)).fetchall():
            sd = sub_out(s)
            if sd["calc"].get("overhead_id") != o["id"]:
                continue
            sd["calc"].update(cost_per_unit=cpu, em_per_unit=epu, unit=unit)
            costs, em = calc.apply_calc(sd, {"makebuy": s["makebuy"]})
            con.execute("UPDATE subparts SET calc=?, costs=?, emissions=? WHERE id=?", (json.dumps(sd["calc"]), costs, em, s["id"]))
            n += 1
    return n


@app.post("/api/projects/{pid}/overheads/{oid}/apply")
def apply_overhead(pid: int, oid: int, req: Request, body: dict = Body(...)):
    """Add (or update) a line using a shared overhead item on every part of a system or assembly.
    basis 'mass': amount = part mass from its material lines (for items per kg); 'one': amount = 1."""
    by = who(req)
    made_only = bool(body.get("made_only", True))
    basis = body.get("basis") or "one"
    created = updated = no_mass = 0
    with Tx() as con:
        o = lib_row("overheads", con.execute("SELECT * FROM overheads WHERE id=? AND project_id=?", (oid, pid)).fetchone() or {})
        if not o:
            raise HTTPException(404, "Overhead-Posten nicht gefunden")
        sql = "SELECT p.* FROM parts p JOIN assemblies a ON a.id=p.assembly_id WHERE p.project_id=? AND p.pending_delete=0"
        args = [pid]
        if body.get("assembly_id"):
            sql += " AND p.assembly_id=?"
            args.append(int(body["assembly_id"]))
        elif body.get("system"):
            sql += " AND a.system=?"
            args.append(body["system"])
        if made_only:
            sql += " AND p.makebuy='m'"
        for p in rows(con.execute(sql, args)):
            subs = [sub_out(x) for x in con.execute("SELECT * FROM subparts WHERE part_id=? ORDER BY sorting, id", (p["id"],))]
            amount = 1.0
            if basis == "mass":
                amount = round(calc.f(p.get("mass_kg")) or _part_mass(subs), 6)
                if amount <= 0:
                    no_mass += 1
                    continue
            c = {"mode": "shared", "overhead_id": oid, "name": o["name"], "unit": o["unit"], "amount": amount,
                 "cost_per_unit": o["cost_per_unit"], "em_per_unit": o["em_per_unit"]}
            costs, em = calc.apply_calc({"type": "o", "subtype": "", "calc": c}, p)
            label = (o["name"] or "")[:40]
            hit = next((x for x in subs if (x.get("calc") or {}).get("overhead_id") == oid and not x["pending_delete"]), None)
            if hit:
                con.execute("UPDATE subparts SET calc=?, costs=?, emissions=?, updated_at=? WHERE id=?", (json.dumps(c), costs, em, now(), hit["id"]))
                updated += 1
            else:
                mx = max([x["sorting"] or 0 for x in subs] + [0])
                con.execute("INSERT INTO subparts(part_id,type,subtype,quantity,costs,comments,comments_costs,comments_emissions,emissions,sorting,calc,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                            (p["id"], "o", calc.OVERHEAD_KINDS.get(o["kind"], "Other: Overhead"), 1, costs, label,
                             f"{amount:g} {o['unit']} × {o['cost_per_unit']:.4g} €"[:40], f"{amount:g} {o['unit']} × {o['em_per_unit']:.4g} kgCO2e"[:40], em, mx + 1, json.dumps(c), now()))
                created += 1
        log(con, pid, by, "overhead", oid, f"angewendet: {created} neu, {updated} aktualisiert", label=o["name"])
    return {"created": created, "updated": updated, "no_mass": no_mass}


# ---------------------------------------------------------------- import / export
@app.post("/api/projects/{pid}/import")
async def do_import(pid: int, req: Request, files: List[UploadFile] = File(...), mode: str = Form("replace")):
    parsed, names = {}, {}
    for f in files:
        kind = csvio.classify(f.filename or "")
        if not kind:
            raise HTTPException(400, f"Datei „{f.filename}“ nicht erkannt. Erwartet: *_assemblies.csv, *_parts.csv, *_subparts.csv")
        parsed[kind] = csvio.read_csv(await f.read())
        names[kind] = f.filename
    missing = [k for k in ("assemblies", "parts", "subparts") if k not in parsed]
    if missing:
        raise HTTPException(400, "Es fehlen: " + ", ".join(missing))
    bases = {csvio.snapshot_base(n) for n in names.values()}
    if len(bases) != 1:
        raise HTTPException(400, "Die drei Dateien haben nicht denselben Snapshot-Präfix.")
    base = bases.pop()
    with Tx() as con:
        rep = csvio.import_snapshot(con, pid, parsed, mode)
        con.execute("UPDATE projects SET snapshot_base=? WHERE id=?", (base, pid))
        m = re.search(r"tid-(\d+)", base or "")
        if m:
            con.execute("UPDATE projects SET team_id=? WHERE id=?", (m.group(1), pid))
        log(con, pid, who(req), "project", pid, f"import ({mode})", label=base)
    rep["snapshot"] = base
    return rep


@app.get("/api/projects/{pid}/export.zip")
def export_zip(pid: int):
    with Tx() as con:
        _refresh_all_surcharges(con, pid)
        proj = one(con.execute("SELECT * FROM projects WHERE id=?", (pid,)))
        ex = csvio.export_snapshot(con, pid)
        full = csvio.export_full(con, pid)
    base = proj.get("snapshot_base") or f"CCBOM_tid-{proj.get('team_id') or '000'}_v{time.strftime('%Y%m%d_%H%M%S')}"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for k in ("assemblies", "parts", "subparts"):
            z.writestr(f"{base}_{k}.csv", ex[k])
        z.writestr(f"{base}_CCBOM_komplett.csv", full)
    return Response(buf.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{base}_upload.zip"'})


@app.get("/api/projects/{pid}/export/preview")
def export_preview(pid: int):
    with Tx() as con:
        proj = one(con.execute("SELECT * FROM projects WHERE id=?", (pid,)))
        ex = csvio.export_snapshot(con, pid)
        new_parts = con.execute("SELECT COUNT(*) FROM parts WHERE project_id=? AND (uid IS NULL OR uid='') AND pending_delete=0", (pid,)).fetchone()[0]
        del_parts = con.execute("SELECT COUNT(*) FROM parts WHERE project_id=? AND pending_delete=1 AND uid IS NOT NULL", (pid,)).fetchone()[0]
        new_subs = con.execute("SELECT COUNT(*) FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? AND (s.uid IS NULL OR s.uid='') AND s.pending_delete=0", (pid,)).fetchone()[0]
        del_subs = con.execute("SELECT COUNT(*) FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? AND s.pending_delete=1 AND s.uid IS NOT NULL", (pid,)).fetchone()[0]
    return {"snapshot": proj.get("snapshot_base"), "counts": ex["counts"], "skipped": ex["skipped"],
            "new_parts": new_parts, "del_parts": del_parts, "new_subs": new_subs, "del_subs": del_subs}


@app.get("/api/projects/{pid}/export/full.csv")
def export_full_csv(pid: int):
    with Tx() as con:
        _refresh_all_surcharges(con, pid)
        data = csvio.export_full(con, pid)
    return Response(data, media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="CCBOM_komplett.csv"'})


# ---------------------------------------------------------------- explanation file + changelog
@app.get("/api/projects/{pid}/explanation")
def explanation(pid: int):
    with Tx() as con:
        proj = one(con.execute("SELECT * FROM projects WHERE id=?", (pid,)))
        lib = library(pid)
        asms, parts, by_part = load_all(con, pid)
    used_factors = {}
    used_rates = set()
    mats_used = set()
    chains_used = set()
    for p in parts:
        if p["pending_delete"]:
            continue
        for s in by_part.get(p["id"], []):
            c = s.get("calc") or {}
            if c.get("factor_id"):
                k = (c.get("factor_source"), c.get("factor_id"))
                e = used_factors.setdefault(k, {"source": c.get("factor_source"), "id": c.get("factor_id"),
                                               "name": c.get("factor_name"), "factor": c.get("factor"),
                                               "unit": c.get("unit") or "kg", "uses": 0})
                e["uses"] += 1
            if c.get("rate_id"):
                used_rates.add(c["rate_id"])
            if c.get("material_id"):
                mats_used.add(c["material_id"])
            if c.get("chain"):
                chains_used.add(c["chain"])
    s = summary(pid)
    with Tx() as con:
        req = required_systems(con, pid)
    amap = {a["id"]: a for a in asms}
    by_sys, fams = {}, {}
    for p in parts:
        a = amap.get(p["assembly_id"]) or {}
        if p["pending_delete"] or a.get("system") not in req:
            continue
        q = calc.f(p["quantity"], 1)
        row = by_sys.setdefault(a["system"], {"material": 0.0, "manufacturing": 0.0, "tooling": 0.0, "overhead_items": 0.0, "surcharge_material": 0.0, "surcharge_production": 0.0, "surcharge_mgmt": 0.0})
        procs = []
        for sb in by_part.get(p["id"], []):
            if sb["pending_delete"]:
                continue
            v = calc.f(sb["quantity"], 1) * calc.f(sb["costs"]) * q
            c = sb.get("calc") or {}
            if c.get("mode") == "surcharge":
                row["surcharge_" + c.get("layer", "mgmt")] = row.get("surcharge_" + c.get("layer", "mgmt"), 0.0) + v
            elif sb["type"] in ("m", "f"):
                row["material"] += v
            elif sb["type"] == "p":
                row["manufacturing"] += v
                procs.append(sb)
            elif sb["type"] == "t":
                row["tooling"] += v
            else:
                row["overhead_items"] += v
        if p["makebuy"] == "m" and procs:
            hit = {}
            for sb in procs:
                for rx, nm, cr, er in calc.PROCESS_RANGES:
                    if rx.search(calc._stext(sb)):
                        hit[nm] = (cr, er)
                        break
            if len(hit) == 1:
                nm, (cr, er) = next(iter(hit.items()))
                cp = sum(calc.f(x["quantity"], 1) * calc.f(x["costs"]) for x in procs)
                ep = sum(calc.f(x["quantity"], 1) * calc.f(x["emissions"]) for x in procs)
                f_ = fams.setdefault(nm, {"name": nm, "parts": 0, "cost": [], "em": [], "ref_cost": cr, "ref_em": er})
                f_["parts"] += 1
                f_["cost"].append(cp)
                f_["em"].append(ep)
    families = [{"name": f_["name"], "parts": f_["parts"], "cost_min": min(f_["cost"]), "cost_max": max(f_["cost"]), "em_min": min(f_["em"]), "em_max": max(f_["em"]),
                 "ref_cost": f_["ref_cost"], "ref_em": f_["ref_em"]} for f_ in sorted(fams.values(), key=lambda x: x["name"])]
    return {"project": proj, "library": lib, "stats": {"by_system": by_sys, "families": families}, "factors": sorted(used_factors.values(), key=lambda x: (x["source"] or "", x["name"] or "")),
            "used_rates": sorted(used_rates), "used_materials": sorted(mats_used), "used_chains": sorted(chains_used) or None, "summary": s, "meta": factor_meta()}


@app.get("/api/projects/{pid}/changelog")
def changelog(pid: int, since: Optional[str] = None, limit: int = 500):
    with Tx() as con:
        if since:
            return rows(con.execute("SELECT * FROM changelog WHERE project_id=? AND at>=? ORDER BY id DESC LIMIT ?", (pid, since, limit)))
        return rows(con.execute("SELECT * FROM changelog WHERE project_id=? ORDER BY id DESC LIMIT ?", (pid, limit)))


@app.get("/api/meta")
def meta(req: Request):
    with Tx() as con:
        sub = rows(con.execute("SELECT type, subtype, COUNT(*) n FROM subparts GROUP BY type, subtype ORDER BY n DESC"))
        owners = [r[0] for r in con.execute("SELECT DISTINCT owner FROM parts WHERE owner IS NOT NULL AND owner!='' ORDER BY owner")]
    sugg = {k: [] for k in calc.TYPES}
    for r in sub:
        if r["type"] in sugg and r["subtype"] and r["subtype"] not in sugg[r["type"]]:
            sugg[r["type"]].append(r["subtype"])
    defaults = {
        "m": ["Bought Part", "Aluminum", "Steel", "Carbon Fiber, 1 Ply", "3D Print", "Plastic", "Honeycomb", "Rohacell", "Adhesive", "2-component adhesive"],
        "p": ["Assemble", "Machining", "Machining setup", "Laser Cut", "Waterjet Cut", "Weld", "Drilled hole", "Lamination", "Bending", "Coating", "Annodize", "Grinding", "Cutting (Manual)"],
        "f": ["Bolt", "Nut", "Washer", "Retaining Ring", "Rivet", "Cable Tie", "Glue", "Tape"],
        "t": ["Lamination - Aluminum Tool", "Lamination - Composite Tool", "Welding Jig", "Mold", "Die"],
        "o": ["Other: Transportation", "Other: Storage", "Other: Packaging"],
    }
    for k, v in defaults.items():
        for x in reversed(v):
            if x not in sugg[k]:
                sugg[k].append(x)
    from .__main__ import lan_ip
    port = os.environ.get("PORT", "8353")
    return {"types": calc.TYPES, "systems": calc.SYSTEMS, "required": calc.REQUIRED_2027, "subtypes": sugg, "owners": owners,
            "lan_url": f"http://{lan_ip()}:{port}", "auth": auth.public_info(req)}


# ---------------------------------------------------------------- frontend
@app.middleware("http")
async def no_cache_static(request: Request, call_next):
    if request.method != "GET" and request.url.path.startswith("/api/"):
        blocked = live.check_write(request)
        if blocked is not None:
            return blocked
    resp = await call_next(request)
    if request.method != "GET":
        live.record_write(request, resp.status_code)
    if request.url.path.startswith("/static/"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


app.mount("/static", StaticFiles(directory=FRONT), name="static")


@app.get("/")
def index():
    return FileResponse(os.path.join(FRONT, "index.html"), headers={"Cache-Control": "no-cache"})


@app.exception_handler(Exception)
async def err(req, exc):
    if isinstance(exc, HTTPException):
        return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
    return JSONResponse({"detail": f"Serverfehler: {exc}"}, status_code=500)


# login (OIDC) must be installed after all other middleware
auth.install(app)
