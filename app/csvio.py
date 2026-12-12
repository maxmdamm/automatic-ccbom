"""Import / export of the competition website's mass-import CSVs (assemblies, parts, subparts)."""
import csv
import io
import json
import re

from . import calc
from .db import now

ASM_COLS = ["assembly_uid", "system", "assembly", "sub_assembly", "assembly_no", "comments"]
PART_COLS = ["part_uid", "assembly_uid", "system", "assembly", "sub_assembly", "part_no", "part",
             "part_no_custom", "makebuy", "quantity", "comments", "delete"]
SUB_COLS = ["subpart_uid", "part_uid", "part_no", "type", "subtype", "quantity", "costs", "comments",
            "comments_costs", "emissions", "comments_emissions", "sorting", "delete"]


def num(v):
    """Accept decimal point and decimal comma ("1.234,56" / "1234.56")."""
    if v is None:
        return 0.0
    s = str(v).strip().replace(" ", "")
    if not s:
        return 0.0
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".") if s.rfind(",") > s.rfind(".") else s.replace(",", "")
    elif "," in s:
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return 0.0


def read_csv(data):
    if isinstance(data, bytes):
        for enc in ("utf-8-sig", "cp1252", "latin-1"):
            try:
                text = data.decode(enc)
                break
            except UnicodeDecodeError:
                continue
    else:
        text = data
    sample = text[:4000]
    delim = ";" if sample.count(";") > sample.count(",") else ","
    return list(csv.DictReader(io.StringIO(text), delimiter=delim))


def classify(filename):
    n = filename.lower()
    for k in ("subparts", "assemblies", "parts"):
        if n.endswith(f"_{k}.csv") or n.endswith(f"{k}.csv"):
            return k
    return None


def snapshot_base(filename):
    m = re.match(r"(.*)_(assemblies|parts|subparts)\.csv$", filename, re.I)
    return m.group(1) if m else None


def import_snapshot(con, pid, files, mode="replace"):
    """files: dict kind -> list of row dicts. mode: replace | sync.
    sync: rows with a uid are updated from the snapshot (snapshot wins), local rows without
    uid are kept and get the uid when they can be matched, rows deleted on the website go."""
    rep = {"assemblies": {"new": 0, "updated": 0, "removed": 0},
           "parts": {"new": 0, "updated": 0, "matched": 0, "removed": 0},
           "subparts": {"new": 0, "updated": 0, "matched": 0, "removed": 0}, "warnings": []}
    if mode == "replace":
        part_ids = [r[0] for r in con.execute("SELECT id FROM parts WHERE project_id=?", (pid,))]
        if part_ids:
            con.execute(f"DELETE FROM subparts WHERE part_id IN ({','.join('?'*len(part_ids))})", part_ids)
        con.execute("DELETE FROM parts WHERE project_id=?", (pid,))
        con.execute("DELETE FROM assemblies WHERE project_id=?", (pid,))

    # assemblies
    asm_by_uid = {r["uid"]: r["id"] for r in con.execute("SELECT id, uid FROM assemblies WHERE project_id=?", (pid,)) if r["uid"]}
    seen = set()
    for r in files.get("assemblies", []):
        uid = (r.get("assembly_uid") or "").strip()
        if not uid:
            continue
        seen.add(uid)
        system = (r.get("system") or "").strip()
        if not system:
            m = re.match(r"\d+-([A-Z]{2})-", r.get("assembly_no") or "")
            system = m.group(1) if m else ""
        vals = (system, r.get("assembly") or "", r.get("sub_assembly") or "",
                r.get("assembly_no") or "", r.get("comments") or "")
        if uid in asm_by_uid:
            con.execute("UPDATE assemblies SET system=?, assembly=?, sub_assembly=?, assembly_no=?, comments=? WHERE id=?", vals + (asm_by_uid[uid],))
            rep["assemblies"]["updated"] += 1
        else:
            cur = con.execute("INSERT INTO assemblies(project_id,uid,system,assembly,sub_assembly,assembly_no,comments) VALUES (?,?,?,?,?,?,?)", (pid, uid) + vals)
            asm_by_uid[uid] = cur.lastrowid
            rep["assemblies"]["new"] += 1

    # parts
    local = {r["uid"]: dict(r) for r in con.execute("SELECT * FROM parts WHERE project_id=?", (pid,)) if r["uid"]}
    unmatched_new = [dict(r) for r in con.execute("SELECT * FROM parts WHERE project_id=? AND (uid IS NULL OR uid='')", (pid,))]
    part_by_uid = {}
    seen_parts = set()
    for r in files.get("parts", []):
        uid = (r.get("part_uid") or "").strip()
        auid = (r.get("assembly_uid") or "").strip()
        if not uid:
            continue
        seen_parts.add(uid)
        aid = asm_by_uid.get(auid)
        if aid is None:
            # assembly missing from assemblies.csv: create a placeholder from the part row
            cur = con.execute("INSERT INTO assemblies(project_id,uid,system,assembly,sub_assembly,assembly_no) VALUES (?,?,?,?,?,?)",
                              (pid, auid, r.get("system") or "", r.get("assembly") or "", r.get("sub_assembly") or "", ""))
            aid = asm_by_uid[auid] = cur.lastrowid
            rep["warnings"].append(f"Assembly {auid} fehlte in assemblies.csv und wurde aus parts.csv angelegt.")
        vals = dict(assembly_id=aid, part_no=r.get("part_no") or "", part=r.get("part") or "",
                    part_no_custom=r.get("part_no_custom") or "", makebuy=(r.get("makebuy") or "b").strip().lower()[:1] or "b",
                    quantity=num(r.get("quantity")) or 1, comments=r.get("comments") or "")
        if uid in local:
            pid_ = local[uid]["id"]
            con.execute("UPDATE parts SET assembly_id=:assembly_id, part_no=:part_no, part=:part, part_no_custom=:part_no_custom, makebuy=:makebuy, quantity=:quantity, comments=:comments, pending_delete=0 WHERE id=:id", dict(vals, id=pid_))
            rep["parts"]["updated"] += 1
        else:
            match = next((p for p in unmatched_new if p["assembly_id"] == aid and (p["part"] or "").strip().lower() == vals["part"].strip().lower()), None)
            if match:
                unmatched_new.remove(match)
                pid_ = match["id"]
                con.execute("UPDATE parts SET uid=?, part_no=? WHERE id=?", (uid, vals["part_no"], pid_))
                rep["parts"]["matched"] += 1
            else:
                cur = con.execute("INSERT INTO parts(project_id,assembly_id,uid,part_no,part,part_no_custom,makebuy,quantity,comments,updated_at,status) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                                  (pid, aid, uid, vals["part_no"], vals["part"], vals["part_no_custom"], vals["makebuy"], vals["quantity"], vals["comments"], now(), "open"))
                pid_ = cur.lastrowid
                rep["parts"]["new"] += 1
        part_by_uid[uid] = pid_
    if mode == "sync":
        for uid, p in local.items():
            if uid not in seen_parts:
                con.execute("DELETE FROM subparts WHERE part_id=?", (p["id"],))
                con.execute("DELETE FROM parts WHERE id=?", (p["id"],))
                rep["parts"]["removed"] += 1

    # subparts
    local_s = {}
    for r in con.execute("SELECT s.* FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=?", (pid,)):
        if r["uid"]:
            local_s[r["uid"]] = dict(r)
    new_local_s = {}
    for r in con.execute("SELECT s.* FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? AND (s.uid IS NULL OR s.uid='')", (pid,)):
        new_local_s.setdefault(r["part_id"], []).append(dict(r))
    seen_s = set()
    for r in files.get("subparts", []):
        uid = (r.get("subpart_uid") or "").strip()
        puid = (r.get("part_uid") or "").strip()
        part_id = part_by_uid.get(puid)
        if part_id is None:
            row = con.execute("SELECT id FROM parts WHERE project_id=? AND uid=?", (pid, puid)).fetchone()
            part_id = row["id"] if row else None
        if part_id is None or not uid:
            rep["warnings"].append(f"Subpart {uid or '?'} verweist auf unbekanntes Part {puid}.")
            continue
        seen_s.add(uid)
        vals = dict(part_id=part_id, type=(r.get("type") or "m").strip().lower()[:1], subtype=r.get("subtype") or "",
                    quantity=num(r.get("quantity")) or 1, costs=num(r.get("costs")), comments=r.get("comments") or "",
                    comments_costs=r.get("comments_costs") or "", emissions=num(r.get("emissions")),
                    comments_emissions=r.get("comments_emissions") or "", sorting=int(num(r.get("sorting"))))
        if uid in local_s:
            old = local_s[uid]
            calc_json = old.get("calc")
            # snapshot wins; drop calculator if the numbers were changed on the website
            if calc_json and (abs(old["costs"] - vals["costs"]) > 0.006 or abs(old["emissions"] - vals["emissions"]) > 1e-7):
                calc_json = None
            con.execute("UPDATE subparts SET part_id=:part_id, type=:type, subtype=:subtype, quantity=:quantity, costs=:costs, comments=:comments, comments_costs=:comments_costs, emissions=:emissions, comments_emissions=:comments_emissions, sorting=:sorting, calc=:calc, pending_delete=0 WHERE id=:id",
                        dict(vals, id=old["id"], calc=calc_json))
            rep["subparts"]["updated"] += 1
        else:
            cands = new_local_s.get(part_id, [])
            match = next((s for s in cands if s["type"] == vals["type"] and (s["subtype"] or "") == vals["subtype"] and abs((s["costs"] or 0) - vals["costs"]) < 0.006), None)
            if match:
                cands.remove(match)
                con.execute("UPDATE subparts SET uid=? WHERE id=?", (uid, match["id"]))
                rep["subparts"]["matched"] += 1
            else:
                con.execute("INSERT INTO subparts(part_id,uid,type,subtype,quantity,costs,comments,comments_costs,emissions,comments_emissions,sorting,updated_at) VALUES (:part_id,:uid,:type,:subtype,:quantity,:costs,:comments,:comments_costs,:emissions,:comments_emissions,:sorting,:now)",
                            dict(vals, uid=uid, now=now()))
                rep["subparts"]["new"] += 1
    if mode == "sync":
        for uid, s in local_s.items():
            if uid not in seen_s:
                con.execute("DELETE FROM subparts WHERE id=?", (s["id"],))
                rep["subparts"]["removed"] += 1
    return rep


def fmt_cost(v):
    return f"{round(float(v or 0), 2):.2f}"


def fmt_em(v):
    return f"{float(v or 0):.8f}"


def fmt_qty(v):
    v = float(v or 0)
    return str(int(v)) if v == int(v) else f"{v:g}"


def _write(cols, rows):
    buf = io.StringIO()
    buf.write("﻿")
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(cols)
    for r in rows:
        w.writerow([r.get(c, "") for c in cols])
    return buf.getvalue().encode("utf-8")


def export_snapshot(con, pid):
    """Build the three CSVs in the website's mass-import format."""
    asms = [dict(r) for r in con.execute("SELECT * FROM assemblies WHERE project_id=? ORDER BY system, assembly_no", (pid,))]
    amap = {a["id"]: a for a in asms}
    a_rows = [{"assembly_uid": a["uid"] or "", "system": a["system"], "assembly": a["assembly"],
               "sub_assembly": a["sub_assembly"], "assembly_no": a["assembly_no"], "comments": a["comments"] or ""}
              for a in asms if a["uid"]]
    parts = [dict(r) for r in con.execute("SELECT * FROM parts WHERE project_id=? ORDER BY part_no, id", (pid,))]
    p_rows, s_rows, skipped = [], [], []
    pkey = {}
    for p in parts:
        a = amap.get(p["assembly_id"])
        if not a or not a["uid"]:
            skipped.append(p["part"])
            continue
        key = p["uid"] or f"NEW-{p['id']}"
        pkey[p["id"]] = key
        p_rows.append({"part_uid": key, "assembly_uid": a["uid"], "system": a["system"], "assembly": a["assembly"],
                       "sub_assembly": a["sub_assembly"], "part_no": p["part_no"] or "", "part": p["part"] or "",
                       "part_no_custom": p["part_no_custom"] or "", "makebuy": p["makebuy"] or "b",
                       "quantity": fmt_qty(p["quantity"]), "comments": p["comments"] or "",
                       "delete": "1" if p["pending_delete"] and p["uid"] else ""})
    subs = [dict(r) for r in con.execute("SELECT s.* FROM subparts s JOIN parts p ON p.id=s.part_id WHERE p.project_id=? ORDER BY s.part_id, s.sorting, s.id", (pid,))]
    pmap = {p["id"]: p for p in parts}
    for s in subs:
        p = pmap.get(s["part_id"])
        if p is None or s["part_id"] not in pkey:
            continue
        if p["pending_delete"] and not p["uid"]:
            continue
        if s["pending_delete"] and not s["uid"]:
            continue
        s_rows.append({"subpart_uid": s["uid"] or "", "part_uid": pkey[s["part_id"]], "part_no": p["part_no"] or "",
                       "type": s["type"], "subtype": s["subtype"] or "", "quantity": fmt_qty(s["quantity"]),
                       "costs": fmt_cost(s["costs"]), "comments": s["comments"] or "",
                       "comments_costs": s["comments_costs"] or "", "emissions": fmt_em(s["emissions"]),
                       "comments_emissions": s["comments_emissions"] or "", "sorting": str(s["sorting"] or 0),
                       "delete": "1" if s["pending_delete"] and s["uid"] else ""})
    # drop parts that are new AND pending delete
    p_rows = [r for r in p_rows if not (r["part_uid"].startswith("NEW-") and pmap[int(r["part_uid"][4:])]["pending_delete"])]
    return {"assemblies": _write(ASM_COLS, a_rows), "parts": _write(PART_COLS, p_rows),
            "subparts": _write(SUB_COLS, s_rows), "skipped": skipped,
            "counts": {"assemblies": len(a_rows), "parts": len(p_rows), "subparts": len(s_rows)}}


def export_full(con, pid):
    """One flat CSV with all totals (like the website's printable CCBOM), decimal comma for Excel."""
    out = io.StringIO()
    out.write("﻿")
    w = csv.writer(out, delimiter=";", lineterminator="\n")
    w.writerow(["system", "assembly", "sub_assembly", "assembly_no", "part_no", "part", "makebuy", "part_quantity",
                "part_costs", "part_costs_sum", "part_emissions", "part_emissions_sum", "type", "subtype",
                "subpart_quantity", "subpart_costs", "subpart_costs_sum", "subpart_emissions", "subpart_emissions_sum",
                "comments", "comments_costs", "comments_emissions"])
    de = lambda v, d=2: (f"{float(v or 0):.{d}f}").replace(".", ",")
    for p in con.execute("SELECT p.*, a.system, a.assembly, a.sub_assembly, a.assembly_no FROM parts p JOIN assemblies a ON a.id=p.assembly_id WHERE p.project_id=? AND p.pending_delete=0 ORDER BY a.system, a.assembly_no, p.part_no", (pid,)):
        subs = [dict(s) for s in con.execute("SELECT * FROM subparts WHERE part_id=? AND pending_delete=0 ORDER BY sorting, id", (p["id"],))]
        t = calc.totals(subs, p["quantity"])
        base = [p["system"], p["assembly"], p["sub_assembly"], p["assembly_no"], p["part_no"], p["part"], p["makebuy"],
                fmt_qty(p["quantity"]), de(t["cost_unit"]), de(t["cost"]), de(t["em_unit"], 6), de(t["em"], 6)]
        if not subs:
            w.writerow(base + [""] * 10)
        for s in subs:
            w.writerow(base + [s["type"], s["subtype"], fmt_qty(s["quantity"]), de(s["costs"]), de(s["quantity"] * s["costs"]),
                               de(s["emissions"], 6), de(s["quantity"] * s["emissions"], 6), s["comments"], s["comments_costs"], s["comments_emissions"]])
    return out.getvalue().encode("utf-8")
