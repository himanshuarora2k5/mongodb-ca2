"""explain() helpers used by explain_demo.py and the Performance Lab tab."""


def _chain(plan):
    """Walk winningPlan from the root down and return ([stage names], [index names])."""
    stages, indexes = [], []
    while plan:
        stages.append(plan.get("stage", "?"))
        if plan.get("indexName"):
            indexes.append(plan["indexName"])
        nxt = plan.get("inputStage")
        if nxt is None and plan.get("inputStages"):
            nxt = plan["inputStages"][0]
        plan = nxt
    return stages, indexes


def explain_find(db, filt, sort=None, projection=None, hint=None):
    cmd = {"find": "applications", "filter": filt}
    if sort:
        cmd["sort"] = sort
    if projection:
        cmd["projection"] = projection
    if hint:
        cmd["hint"] = hint
    out = db.command({"explain": cmd, "verbosity": "executionStats"})
    winning = out["queryPlanner"]["winningPlan"]
    stages, indexes = _chain(winning.get("queryPlan", winning))
    stats = out["executionStats"]
    return {
        "plan": " > ".join(reversed(stages)),
        "index_used": ", ".join(indexes) or "none",
        "docs_returned": stats["nReturned"],
        "keys_examined": stats["totalKeysExamined"],
        "docs_examined": stats["totalDocsExamined"],
        "time_ms": stats["executionTimeMillis"],
    }


def compare_three(db, student_id, status="rejected"):
    """Same query three ways: forced collection scan, compound index, covered query."""
    filt = {"student_id": student_id, "status": status}
    sort = {"applied_on": -1}
    covered_projection = {"_id": 0, "student_id": 1, "status": 1, "applied_on": 1}
    return [
        dict(case="1. No index (forced COLLSCAN)", **explain_find(db, filt, sort, hint={"$natural": 1})),
        dict(case="2. Compound index", **explain_find(db, filt, sort)),
        dict(case="3. Covered query (index only)", **explain_find(db, filt, sort, covered_projection)),
    ]
