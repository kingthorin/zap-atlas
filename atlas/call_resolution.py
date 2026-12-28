"""Resolve call sites against the declared types of every parsed file.

A call is ``resolved`` when its receiver's declared type is in the dataset and has
exactly one method of that name and arity (searching supertypes that are also in
the dataset); ``inferred`` when several match. No overload resolution beyond arity,
no generics, no ``var``: those stay out of the graph and are counted.

A chained call ``a().b()`` is followed step by step: each inner call must resolve to a method in the dataset,
and its declared return type (erased of generics) is the receiver of the next step. Overloads are followed only
when all of them declare the same return type. The result is ``resolved`` when every step had exactly one
candidate, else ``inferred``.
"""

from __future__ import annotations

from dataclasses import replace

from atlas.java_parser import CallSite
from atlas.schema import Relationship


def _find(types: dict, fqn: str, name: str, arity: int, skip_self: bool, seen: set) -> list[str] | None:
    """Method ids, [] if the type is known but has none, None if the type is not in the dataset."""
    t = types.get(fqn)
    if t is None or t.get("ambiguous"):
        return None
    if fqn in seen:
        return []
    seen.add(fqn)
    if not skip_self:
        hit = [sid for a, sid in t["methods"].get(name, []) if arity < 0 or a == arity]
        if hit:
            return hit
    for sup in t["supers"]:
        r = _find(types, sup, name, arity, False, seen)
        if r:
            return r
    return []


def _follow(types: dict, rets: dict[str, str], start: str, chain: tuple) -> tuple[str | None, bool]:
    """The type reached by calling each (name, arity) of the chain in turn, and whether every step was unambiguous."""
    cur, exact = start, True
    for name, arity in chain:
        hit = _find(types, cur, name, arity, False, set())
        if not hit:
            return None, False
        returned = {rets.get(sid) for sid in hit}
        if len(returned) != 1 or None in returned:
            return None, False
        exact = exact and len(hit) == 1
        cur = next(iter(returned))
        if cur not in types:   # a nested type the declaring class inherits, named by its simple name
            cur = _member_type(types, hit[0], cur.rsplit(".", 1)[-1]) or cur
    return cur, exact


def _field_type_of(types: dict, fqn: str, name: str) -> str | None:
    """The type of a field of fqn (or inherited from a supertype), when it is in the dataset."""
    for a in [fqn, *(_ancestors(types, fqn) if fqn in types else [])]:
        t = types.get(a, {}).get("fields", {}).get(name)
        if t:
            if t not in types:
                t = _member_type(types, types[a]["id"], t.rsplit(".", 1)[-1]) or t
            return t if t in types else None
    return None


def _ancestors(types: dict, fqn: str) -> list[str]:
    """Every supertype of fqn that is in the dataset, nearest first."""
    order, queue, visited = [], list(types[fqn]["supers"]), {fqn}
    while queue:
        sup = queue.pop(0)
        if sup in visited or sup not in types or types[sup].get("ambiguous"):
            continue
        visited.add(sup)
        order.append(sup)
        queue += types[sup]["supers"]
    return order


def _member_type(types: dict, caller: str, simple: str) -> str | None:
    """A type named by its simple name that the caller's class (or an enclosing class) inherits as a member type."""
    cur = caller.split(":", 2)[2].split("#")[0] if caller.count(":") >= 2 else ""
    while cur:
        if cur in types:
            for a in [cur, *_ancestors(types, cur)]:
                cand = f"{a}.{simple}"
                if cand in types and not types[cand].get("ambiguous"):
                    return cand
        cur = cur.rpartition(".")[0]
    return None


def resolve_call_sites(types: dict, sites: list[CallSite]) -> tuple[list[Relationship], dict]:
    # chain_followed: sites that went through a chain (they are also counted in the outcome that follows);
    # chain_not_followed: chains that left the dataset or hit an unknown or generic return type (counted nowhere else).
    stats = {"resolved": 0, "inferred": 0, "type_in_dataset_method_not_found": 0, "receiver_type_outside_dataset": 0,
             "chain_followed": 0, "chain_not_followed": 0}
    rets = {sid: fqn for t in types.values() for sid, fqn in t.get("rets", {}).items()}
    out: list[Relationship] = []
    seen: set[tuple[str, str]] = set()
    abstract = {sid for t in types.values() for sid in t.get("abstract", ())}
    subs: dict[str, list[str]] = {}
    for fqn, t in types.items():
        for sup in t["supers"]:
            subs.setdefault(sup, []).append(fqn)
    stats["override_calls"] = 0
    for s in sites:
        chain_exact = True
        if s.field_path:
            cur = s.receiver_fqn
            for f in s.field_path:
                cur = _field_type_of(types, cur, f) if cur in types else None
                if cur is None:
                    break
            if cur is None:
                stats["chain_not_followed"] += 1
                continue
            s = replace(s, receiver_fqn=cur, field_path=())
        if s.chain:
            receiver, chain_exact = _follow(types, rets, s.receiver_fqn, s.chain)
            if receiver is None:
                stats["chain_not_followed"] += 1
                continue
            stats["chain_followed"] += 1
        else:
            receiver = s.receiver_fqn
            if receiver not in types and not s.start_at_supers:   # a simple name that an enclosing class inherits as a member type
                receiver = _member_type(types, s.caller, receiver.rsplit(".", 1)[-1]) or receiver
        hit = _find(types, receiver, s.name, s.arity, s.start_at_supers, set())
        if not hit and s.fallbacks:   # receiver-less call: maybe a statically imported member
            for cls in s.fallbacks:
                alt = _find(types, cls, s.name, s.arity, False, set())
                if alt:
                    hit = alt
                    break
            else:
                if hit is not None and all(_find(types, c, "", 0, False, set()) is None for c in s.fallbacks):
                    hit = None   # every candidate class is outside the dataset
        if hit is None:
            stats["receiver_type_outside_dataset"] += 1
        elif not hit:
            stats["type_in_dataset_method_not_found"] += 1
        else:
            kind = "resolved" if len(hit) == 1 and chain_exact else "inferred"
            if not s.overrides_only:
                stats[kind] += 1
            for sid in ([] if s.overrides_only else hit):
                if (s.caller, sid) not in seen:
                    seen.add((s.caller, sid))
                    out.append(Relationship(source=s.caller, target=sid, type="CALLS", repository=s.repo,
                                            evidence_type=kind, confidence=1 / len(hit),
                                            source_file=s.path, source_line=s.line))
            if not s.is_super:   # a call on a method with a body can still run an override in a subtype of the receiver
                for sid in hit:
                    if sid in abstract:
                        continue   # dispatch_relationships links these
                    for o in _overrides(types, subs, receiver, s.name, s.arity, _params(sid)):
                        if (s.caller, o) not in seen:
                            seen.add((s.caller, o))
                            stats["override_calls"] += 1
                            out.append(Relationship(source=s.caller, target=o, type="CALLS", repository=s.repo,
                                                    evidence_type="inferred", confidence=0.5,
                                                    source_file=s.path, source_line=s.line))
    return out, stats


_MAX_OVERRIDES = 25   # a call on a very widely overridden method is left unlinked rather than fanned out


def _overrides(types: dict, subs: dict, receiver: str, name: str, arity: int, params: str) -> list[str]:
    """Methods in subtypes of receiver with this name and parameter types (the receiver's own are found by the caller)."""
    found, seen, queue = [], {receiver}, list(subs.get(receiver, []))
    while queue:
        fqn = queue.pop()
        if fqn in seen or types[fqn].get("ambiguous"):
            continue
        seen.add(fqn)
        queue += subs.get(fqn, [])
        found += [d for a, d in types[fqn]["methods"].get(name, []) if a == arity and _params(d) == params]
    return found if len(found) <= _MAX_OVERRIDES else []


def _params(sid: str) -> str:
    """The parameter types of a method id, as written in its signature."""
    return sid[sid.index("(") + 1:sid.rindex(")")] if "(" in sid else ""


def dispatch_relationships(types: dict) -> list[Relationship]:
    """A method without a body (abstract, in an interface, or an empty hook) to every method that implements or overrides it.

    A call on such a method can run any of them, so the link lets a path continue from the call to the code that runs. Methods that
    have a body are not linked to their overrides: a call on them usually means that method (``super.start()``), and linking
    would join unrelated siblings. The match is the same name and the same parameter types as written, so an overload with other
    parameter types is not linked, and a parameter written as a type variable in the declaration is missed. Constructors are left out.
    """
    out: list[Relationship] = []
    seen: set[tuple[str, str]] = set()
    abstract = {sid for t in types.values() for sid in t.get("abstract", ())}
    if not abstract:
        return out

    for fqn, t in types.items():
        if t.get("ambiguous"):
            continue
        ups = None
        for name, entries in t["methods"].items():
            if name == fqn.rsplit(".", 1)[-1]:   # a constructor
                continue
            for arity, sid in entries:
                params = _params(sid)
                if ups is None:
                    ups = _ancestors(types, fqn)
                for sup in ups:
                    for a, d in types[sup]["methods"].get(name, []):
                        if a == arity and d in abstract and _params(d) == params and (d, sid) not in seen:
                            seen.add((d, sid))
                            out.append(Relationship(source=d, target=sid, type="DISPATCHES_TO", repository=sid.split(":", 2)[1],
                                                    evidence_type="resolved"))
    return out
