"""CCBOM MCP server: lets an AI assistant (Claude etc.) read and edit CCBOM through its REST API.

Runs on the user's machine (stdio) and talks to the CCBOM web app over HTTP.

Environment:
  CCBOM_URL    Address of the app, e.g. https://ccbom.lionsracing.de  (default http://127.0.0.1:8353)
  CCBOM_TOKEN  Personal API token (needed when the app runs with team login, see README)
  CCBOM_USER   Name for the changelog when the app runs WITHOUT team login (default "KI")
  CCBOM_READONLY=1  Only offer read tools

Writes go through the same edit lock as the web UI: the server locks the part, saves, unlocks.
If a teammate is editing the part, the tool answers with who, and nothing is changed.
Nothing here deletes parts, projects or library entries.
"""
import json
import os
import uuid
from typing import Any, Optional
from urllib.parse import quote

import httpx
from mcp.server.fastmcp import FastMCP

BASE = os.environ.get("CCBOM_URL", "http://127.0.0.1:8353").rstrip("/")
TOKEN = os.environ.get("CCBOM_TOKEN", "").strip()
USER = os.environ.get("CCBOM_USER", "KI").strip() or "KI"
READONLY = os.environ.get("CCBOM_READONLY", "") == "1"
SID = "mcp-" + uuid.uuid4().hex[:12]

mcp = FastMCP("ccbom", instructions=(
    "Tools for the Lions Racing Team CCBOM (Formula Student Cost and Carbon Bill of Materials). "
    "Start with list_projects, then list_parts / get_part. Costs are in EUR, emissions in kg CO2e. "
    "Formula Student rules (S 3.4) rank above everything: use check_project to see rule problems. "
    "Never invent prices, masses or emission factors: look factors up with search_factors and "
    "mark estimates in the comments field."))


def _headers():
    h = {"X-Session": SID, "X-User": quote(USER), "Accept": "application/json"}
    if TOKEN:
        h["Authorization"] = "Bearer " + TOKEN
    return h


class CcbomError(Exception):
    pass


def _call(method: str, path: str, **kw) -> Any:
    try:
        r = httpx.request(method, BASE + path, headers=_headers(), timeout=30, follow_redirects=False, **kw)
    except httpx.HTTPError as e:
        raise CcbomError(f"CCBOM nicht erreichbar ({BASE}): {e}")
    if r.status_code in (301, 302, 303, 307, 308):
        raise CcbomError("CCBOM will einen Login. CCBOM_TOKEN fehlt oder ist falsch.")
    if r.status_code == 401:
        raise CcbomError("Nicht angemeldet. CCBOM_TOKEN fehlt oder ist falsch.")
    if r.status_code >= 400:
        try:
            msg = r.json().get("detail")
        except Exception:
            msg = r.text[:300]
        raise CcbomError(f"HTTP {r.status_code}: {msg}")
    return r.json()


def _out(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=str)


def _locked(part_id: int, method: str, path: str, body: dict):
    """Take the part's edit lock, write, release. Returns the API answer."""
    _call("POST", f"/api/parts/{int(part_id)}/lock")
    try:
        return _call(method, path, json=body)
    finally:
        try:
            _call("POST", f"/api/parts/{int(part_id)}/unlock")
        except CcbomError:
            pass


def _brief(p):
    """Short answer after a write: the part with its subparts, without history and attachments."""
    keys = ("id", "part_no", "part", "makebuy", "quantity", "status", "owner", "mass_kg", "cost", "em", "updated_by")
    out = {k: p.get(k) for k in keys}
    out["subparts"] = [{k: x.get(k) for k in ("id", "type", "subtype", "quantity", "costs", "emissions", "comments", "calc")}
                       for x in p.get("subparts", []) if not x.get("pending_delete")]
    out["issues"] = [i.get("message") for i in p.get("issues", [])]
    return out


def tool(write: bool = False):
    """Register a tool; write tools vanish in read-only mode; errors become readable text."""
    def deco(fn):
        if write and READONLY:
            return fn

        def wrapper(*a, **k):
            try:
                return fn(*a, **k)
            except CcbomError as e:
                return f"FEHLER: {e}"
        wrapper.__name__ = fn.__name__
        wrapper.__doc__ = fn.__doc__
        wrapper.__annotations__ = fn.__annotations__
        wrapper.__wrapped__ = fn
        return mcp.tool()(wrapper)
    return deco


# ------------------------------------------------------------------ read
@tool()
def list_projects() -> str:
    """List CCBOM projects (id, name, event, number of parts)."""
    ps = _call("GET", "/api/projects")
    return _out([{k: p.get(k) for k in ("id", "name", "event", "team_id", "archived", "freeze_at", "parts")} for p in ps])


@tool()
def project_overview(project_id: int) -> str:
    """Totals and structure of a project: the totals from the summary plus every assembly
    with cost, CO2e, part count and open rule errors. Use this first for an overview."""
    t = _call("GET", f"/api/projects/{int(project_id)}/tree")
    s = _call("GET", f"/api/projects/{int(project_id)}/summary")
    asms = [{k: a.get(k) for k in ("id", "system", "assembly", "sub_assembly", "assembly_no", "in_scope", "parts", "done", "issues")}
            | {"cost": round(a["cost"], 2), "em": round(a["em"], 3)} for a in t["assemblies"]]
    return _out({"required_systems": t["required"], "summary": s, "assemblies": asms})


@tool()
def list_parts(project_id: int, query: str = "", system: str = "", status: str = "", owner: str = "",
               only_with_issues: bool = False, limit: int = 100) -> str:
    """Compact part list of a project, filterable. query matches part name or part number.
    system is a code like LV, FR, SU. status e.g. open, done, reviewed. cost in EUR, em in kg CO2e (totals incl. quantity)."""
    t = _call("GET", f"/api/projects/{int(project_id)}/tree")
    amap = {a["id"]: a for a in t["assemblies"]}
    q = query.lower().strip()
    out = []
    for p in t["parts"]:
        if p.get("pending_delete"):
            continue
        a = amap.get(p["assembly_id"]) or {}
        if system and a.get("system") != system.upper():
            continue
        if status and p.get("status") != status:
            continue
        if owner and owner.lower() not in (p.get("owner") or "").lower():
            continue
        if only_with_issues and not (p.get("errors") or p.get("warns")):
            continue
        if q and q not in (p.get("part") or "").lower() and q not in (p.get("part_no") or "").lower():
            continue
        out.append({"id": p["id"], "part_no": p["part_no"], "part": p["part"], "system": a.get("system"), "assembly": a.get("assembly"),
                    "makebuy": p["makebuy"], "qty": p["quantity"], "status": p["status"], "owner": p["owner"],
                    "cost": round(p.get("cost") or 0, 2), "em": round(p.get("em") or 0, 3),
                    "errors": p.get("errors"), "warns": p.get("warns"), "n_sub": p.get("n_sub"), "in_scope": p.get("in_scope")})
    return _out({"total": len(out), "shown": out[:limit]})


@tool()
def get_part(part_id: int) -> str:
    """One part with all subparts (material, process, fastener, tooling, overhead incl. calculator inputs),
    totals, rule issues and the last changes."""
    p = _call("GET", f"/api/parts/{int(part_id)}")
    p["history"] = (p.get("history") or [])[:8]
    return _out(p)


@tool()
def check_project(project_id: int, severity: str = "") -> str:
    """Rule check (Formula Student S 3.4) for the whole project. severity: error, warn or info; empty = all."""
    items = _call("GET", f"/api/projects/{int(project_id)}/checks")
    if severity:
        items = [i for i in items if i["severity"] == severity]
    return _out({"count": len(items), "items": items[:150]})


@tool()
def plausibility_check(project_id: int) -> str:
    """Outliers judges look for: cost/kg and CO2e/kg vs. parts with the same material, process time per kg, made parts without mass."""
    return _out(_call("GET", f"/api/projects/{int(project_id)}/plausibility"))


@tool()
def search_factors(query: str, source: str = "all", unit: str = "", include_non_markets: bool = False, limit: int = 15) -> str:
    """Search emission factors (ecoinvent and Idemat). source: all, ecoinvent, idemat. unit e.g. kg, kWh. gwp = kg CO2e per unit."""
    r = _call("GET", "/api/factors/search", params={"q": query, "source": source, "unit": unit, "markets": 0 if include_non_markets else 1, "limit": limit})
    return _out(r)


@tool()
def get_factor(source: str, factor_id: str) -> str:
    """Details of one emission factor. source: ecoinvent or idemat."""
    return _out(_call("GET", f"/api/factors/{quote(source)}/{quote(factor_id, safe='/')}"))


@tool()
def get_library(project_id: int, table: str = "") -> str:
    """Project library: rates (machine/labor hourly rates), materials, currencies, locations, overheads, chains.
    Use these rates and prices in calculators instead of inventing numbers. table limits the answer to one of them."""
    lib = _call("GET", f"/api/projects/{int(project_id)}/library")
    if table:
        lib = lib.get(table, lib)
    return _out(lib)


@tool()
def get_changelog(project_id: int, limit: int = 40, since: str = "") -> str:
    """Latest changes in a project (who changed what). since is an ISO date or time."""
    params = {"limit": limit}
    if since:
        params["since"] = since
    items = _call("GET", f"/api/projects/{int(project_id)}/changelog", params=params)
    return _out([{k: i.get(k) for k in ("at", "by", "entity", "part_no", "label", "action", "field", "old", "new")} for i in items])


@tool()
def who_is_online() -> str:
    """The connected app's meta data (part types, systems) and the identity this server uses."""
    m = _call("GET", "/api/meta")
    return _out({"types": m.get("types"), "systems": m.get("systems"), "required": m.get("required"), "auth": m.get("auth"), "mcp_session": SID})


# ------------------------------------------------------------------ write
@tool(write=True)
def create_part(project_id: int, assembly_id: int, part: str, makebuy: str = "b", quantity: float = 1,
                owner: str = "", comments: str = "") -> str:
    """Create a part in an assembly. makebuy: m = made, b = bought. Returns the new id.
    Parts get their official part number from the competition site; this does not set one."""
    r = _call("POST", f"/api/projects/{int(project_id)}/parts", json={
        "assembly_id": assembly_id, "part": part, "makebuy": makebuy, "quantity": quantity, "owner": owner, "comments": comments})
    return _out(r)


@tool(write=True)
def update_part(part_id: int, part: Optional[str] = None, makebuy: Optional[str] = None, quantity: Optional[float] = None,
                owner: Optional[str] = None, status: Optional[str] = None, comments: Optional[str] = None,
                notes: Optional[str] = None, mass_kg: Optional[float] = None) -> str:
    """Change fields of a part (only those you pass). status e.g. open, in_progress, done, reviewed. Takes the edit lock."""
    body = {k: v for k, v in dict(part=part, makebuy=makebuy, quantity=quantity, owner=owner, status=status,
                                  comments=comments, notes=notes, mass_kg=mass_kg).items() if v is not None}
    if not body:
        return "FEHLER: Keine Felder angegeben."
    return _out(_brief(_locked(part_id, "PATCH", f"/api/parts/{int(part_id)}", body)))


@tool(write=True)
def add_subpart(part_id: int, type: str, subtype: str, quantity: float = 1, costs: Optional[float] = None,
                emissions: Optional[float] = None, comments: str = "", comments_costs: str = "",
                comments_emissions: str = "", calc: Optional[dict] = None) -> str:
    """Add a subpart row to a part. type: m material, p process, f fastener, t tooling, o overhead.
    Either give costs (EUR per unit) and emissions (kg CO2e per unit) directly, or a calc dict whose
    'mode' makes the app compute them:
      material {mode:'material', mass, price, factor}            costs = mass*price, em = mass*factor
      process  {mode:'process', hours, rate, power_kw, grid}     costs = hours*rate, em = hours*power_kw*grid
      factor   {mode:'factor', amount, price, factor}
      transport{mode:'transport', price, mass, distance, factor}
      tooling  {mode:'tooling', parts, tool_cost, tool_emissions}
      shared   {mode:'shared', amount, cost_per_unit, em_per_unit}
      currency {mode:'currency', amount, rate}
    Add factor_source, factor_id, factor_name to document where a factor comes from (needed for the explanation file).
    Takes the edit lock and returns the updated part."""
    body: dict = {"type": type, "subtype": subtype, "quantity": quantity, "comments": comments,
                  "comments_costs": comments_costs, "comments_emissions": comments_emissions}
    if costs is not None:
        body["costs"] = costs
    if emissions is not None:
        body["emissions"] = emissions
    if calc:
        body["calc"] = calc
    return _out(_brief(_locked(part_id, "POST", f"/api/parts/{int(part_id)}/subparts", body)))


@tool(write=True)
def update_subpart(part_id: int, subpart_id: int, subtype: Optional[str] = None, quantity: Optional[float] = None,
                   costs: Optional[float] = None, emissions: Optional[float] = None, comments: Optional[str] = None,
                   comments_costs: Optional[str] = None, comments_emissions: Optional[str] = None,
                   calc: Optional[dict] = None) -> str:
    """Change a subpart (only the fields you pass). calc replaces the whole calculator dict (see add_subpart).
    part_id is the part the subpart belongs to. Takes the edit lock and returns the updated part."""
    body = {k: v for k, v in dict(subtype=subtype, quantity=quantity, costs=costs, emissions=emissions, comments=comments,
                                  comments_costs=comments_costs, comments_emissions=comments_emissions, calc=calc).items() if v is not None}
    if not body:
        return "FEHLER: Keine Felder angegeben."
    return _out(_brief(_locked(part_id, "PATCH", f"/api/subparts/{int(subpart_id)}", body)))


def main():
    mcp.run()


if __name__ == "__main__":
    main()
