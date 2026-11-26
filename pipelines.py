"""All aggregation pipelines in one place. Needs MongoDB 5.0+ ($dateDiff, $setWindowFields).

Every function takes an optional student_id: None means 'across all students'.
"""

_HAS_INTERVIEW = {"$or": [{"$in": ["Technical", "$rounds.type"]}, {"$in": ["HR", "$rounds.type"]}]}
_IS_OFFER = {"$eq": ["$status", "offer"]}


def _match(student_id):
    return {"student_id": student_id} if student_id else {}


def funnel(db, student_id=None):
    """Applied -> OA -> Interview -> Offer. $rounds.type turns the embedded rounds into an array of types."""
    pipeline = [
        {"$match": _match(student_id)},
        {"$group": {
            "_id": None,
            "applied": {"$sum": 1},
            "oa": {"$sum": {"$cond": [{"$in": ["OA", "$rounds.type"]}, 1, 0]}},
            "interview": {"$sum": {"$cond": [_HAS_INTERVIEW, 1, 0]}},
            "offer": {"$sum": {"$cond": [_IS_OFFER, 1, 0]}},
        }},
        {"$project": {"_id": 0}},
    ]
    result = list(db.applications.aggregate(pipeline))
    return result[0] if result else {"applied": 0, "oa": 0, "interview": 0, "offer": 0}


def conversion_by_sector(db, student_id=None):
    """Group by company_id FIRST (<=300 groups) and $lookup AFTER, so the join runs 300 times, not 100,000 times."""
    pipeline = [
        {"$match": _match(student_id)},
        {"$group": {
            "_id": "$company_id",
            "applications": {"$sum": 1},
            "interviews": {"$sum": {"$cond": [_HAS_INTERVIEW, 1, 0]}},
            "offers": {"$sum": {"$cond": [_IS_OFFER, 1, 0]}},
        }},
        {"$lookup": {"from": "companies", "localField": "_id", "foreignField": "_id", "as": "company"}},
        {"$unwind": "$company"},
        {"$group": {
            "_id": "$company.sector",
            "applications": {"$sum": "$applications"},
            "interviews": {"$sum": "$interviews"},
            "offers": {"$sum": "$offers"},
        }},
        {"$project": {
            "_id": 0, "sector": "$_id", "applications": 1, "interviews": 1, "offers": 1,
            "interview_rate_pct": {"$round": [{"$multiply": [{"$divide": ["$interviews", "$applications"]}, 100]}, 1]},
            "offer_rate_pct": {"$round": [{"$multiply": [{"$divide": ["$offers", "$applications"]}, 100]}, 1]},
        }},
        {"$sort": {"offer_rate_pct": -1}},
    ]
    return list(db.applications.aggregate(pipeline))


def conversion_by_source(db, student_id=None):
    pipeline = [
        {"$match": _match(student_id)},
        {"$group": {
            "_id": "$source",
            "applications": {"$sum": 1},
            "interviews": {"$sum": {"$cond": [_HAS_INTERVIEW, 1, 0]}},
            "offers": {"$sum": {"$cond": [_IS_OFFER, 1, 0]}},
        }},
        {"$project": {
            "_id": 0, "source": "$_id", "applications": 1, "interviews": 1, "offers": 1,
            "interview_rate_pct": {"$round": [{"$multiply": [{"$divide": ["$interviews", "$applications"]}, 100]}, 1]},
        }},
        {"$sort": {"interview_rate_pct": -1}},
    ]
    return list(db.applications.aggregate(pipeline))


def days_to_each_round(db, student_id=None):
    """$unwind explodes the embedded rounds so every round becomes its own row."""
    pipeline = [
        {"$match": _match(student_id)},
        {"$unwind": "$rounds"},
        {"$group": {
            "_id": "$rounds.type",
            "avg_days": {"$avg": {"$dateDiff": {"startDate": "$applied_on", "endDate": "$rounds.date", "unit": "day"}}},
            "rounds": {"$sum": 1},
        }},
        {"$project": {"_id": 0, "round": "$_id", "rounds": 1,
                      "avg_days_after_applying": {"$round": ["$avg_days", 1]}}},
        {"$sort": {"avg_days_after_applying": 1}},
    ]
    return list(db.applications.aggregate(pipeline))


def monthly_trend(db, student_id=None):
    pipeline = [
        {"$match": _match(student_id)},
        {"$group": {
            "_id": {"$dateToString": {"format": "%Y-%m", "date": "$applied_on"}},
            "applications": {"$sum": 1},
            "offers": {"$sum": {"$cond": [_IS_OFFER, 1, 0]}},
        }},
        {"$sort": {"_id": 1}},
        {"$project": {"_id": 0, "month": "$_id", "applications": 1, "offers": 1}},
    ]
    return list(db.applications.aggregate(pipeline))


PACKAGE_BOUNDS = [0, 5, 10, 15, 20, 30, 100]


def dashboard(db, student_id=None):
    """ONE query, four result sets: $facet runs several sub-pipelines over the same matched documents."""
    pipeline = [
        {"$match": _match(student_id)},
        {"$facet": {
            "totals": [{"$group": {
                "_id": None,
                "applications": {"$sum": 1},
                "offers": {"$sum": {"$cond": [_IS_OFFER, 1, 0]}},
                "avg_rounds": {"$avg": {"$size": {"$ifNull": ["$rounds", []]}}},
            }}],
            "by_status": [{"$group": {"_id": "$status", "count": {"$sum": 1}}}, {"$sort": {"count": -1}}],
            "top_sources": [{"$group": {"_id": "$source", "count": {"$sum": 1}}},
                            {"$sort": {"count": -1}}, {"$limit": 5}],
            "package_buckets": [
                {"$match": {"package_lpa": {"$ne": None}}},
                {"$bucket": {"groupBy": {"$toDouble": "$package_lpa"}, "boundaries": PACKAGE_BOUNDS,
                             "default": "other", "output": {"count": {"$sum": 1}}}},
            ],
        }},
    ]
    out = list(db.applications.aggregate(pipeline))[0]
    totals = out["totals"][0] if out["totals"] else {"applications": 0, "offers": 0, "avg_rounds": 0}
    labels = {b: "%d-%d LPA" % (b, PACKAGE_BOUNDS[i + 1]) for i, b in enumerate(PACKAGE_BOUNDS[:-1])}
    buckets = [{"range": labels.get(b["_id"], "other"), "count": b["count"]} for b in out["package_buckets"]]
    return {"totals": totals, "by_status": out["by_status"], "top_sources": out["top_sources"],
            "package_buckets": buckets}


def rolling_30_day(db, student_id=None):
    """$setWindowFields: for every day, the number of applications in the 30 days up to and including it."""
    pipeline = [
        {"$match": _match(student_id)},
        {"$group": {"_id": {"$dateTrunc": {"date": "$applied_on", "unit": "day"}},
                    "applications": {"$sum": 1}}},
        {"$setWindowFields": {
            "sortBy": {"_id": 1},
            "output": {"rolling_30d": {"$sum": "$applications", "window": {"range": [-29, 0], "unit": "day"}}},
        }},
        {"$sort": {"_id": 1}},
        {"$project": {"_id": 0, "day": "$_id", "applications": 1, "rolling_30d": 1}},
    ]
    return list(db.applications.aggregate(pipeline))


# ------------------------------------------------------------------ admin analytics
def admin_overview(db):
    """One pass over applications: group per student -> $lookup the student -> $facet into four result sets."""
    placed = {"$sum": {"$cond": [{"$gt": ["$offers", 0]}, 1, 0]}}
    pipeline = [
        {"$group": {"_id": "$student_id", "applications": {"$sum": 1},
                    "offers": {"$sum": {"$cond": [_IS_OFFER, 1, 0]}}}},
        {"$lookup": {"from": "users", "localField": "_id", "foreignField": "_id", "as": "u"}},
        {"$unwind": "$u"},
        {"$facet": {
            "totals": [{"$group": {"_id": None, "active_students": {"$sum": 1}, "placed": placed,
                                   "applications": {"$sum": "$applications"}, "offers": {"$sum": "$offers"}}}],
            "leaderboard": [
                {"$sort": {"offers": -1, "applications": 1}}, {"$limit": 8},
                {"$project": {"name": "$u.name", "branch": "$u.branch", "cgpa": "$u.cgpa",
                              "applications": 1, "offers": 1}}],
            "by_branch": [
                {"$group": {"_id": "$u.branch", "students": {"$sum": 1}, "applications": {"$sum": "$applications"},
                            "offers": {"$sum": "$offers"}, "placed": placed, "avg_cgpa": {"$avg": "$u.cgpa"}}},
                {"$project": {"_id": 0, "branch": "$_id", "students": 1, "applications": 1, "offers": 1, "placed": 1,
                              "avg_cgpa": {"$round": ["$avg_cgpa", 2]},
                              "placement_rate_pct": {"$round": [{"$multiply": [{"$divide": ["$placed", "$students"]}, 100]}, 1]}}},
                {"$sort": {"students": -1}}],
            "by_cgpa": [
                {"$bucket": {"groupBy": "$u.cgpa", "boundaries": [0, 6.5, 7.5, 8.5, 10.01], "default": "other",
                             "output": {"students": {"$sum": 1}, "placed": placed}}}],
        }},
    ]
    out = list(db.applications.aggregate(pipeline))[0]
    bands = {0: "below 6.5", 6.5: "6.5 - 7.5", 7.5: "7.5 - 8.5", 8.5: "8.5 and above"}
    by_cgpa = [{"band": bands.get(b["_id"], "other"), "students": b["students"], "placed": b["placed"],
                "placement_rate_pct": round(100.0 * b["placed"] / b["students"], 1)} for b in out["by_cgpa"]]
    totals = out["totals"][0] if out["totals"] else {"active_students": 0, "placed": 0, "applications": 0, "offers": 0}
    totals.pop("_id", None)
    return {"totals": totals, "leaderboard": out["leaderboard"], "by_branch": out["by_branch"], "by_cgpa": by_cgpa}


def top_companies(db, limit=8):
    pipeline = [
        {"$group": {"_id": "$company_id", "applications": {"$sum": 1},
                    "interviews": {"$sum": {"$cond": [_HAS_INTERVIEW, 1, 0]}},
                    "offers": {"$sum": {"$cond": [_IS_OFFER, 1, 0]}}}},
        {"$sort": {"applications": -1}}, {"$limit": limit},
        {"$lookup": {"from": "companies", "localField": "_id", "foreignField": "_id", "as": "c"}},
        {"$unwind": "$c"},
        {"$project": {"name": "$c.name", "sector": "$c.sector", "tier": "$c.tier", "applications": 1,
                      "interviews": 1, "offers": 1,
                      "offer_rate_pct": {"$round": [{"$multiply": [{"$divide": ["$offers", "$applications"]}, 100]}, 1]}}},
    ]
    return list(db.applications.aggregate(pipeline))


def students_directory(db, q="", branch="", sort="name", descending=False, skip=0, limit=15):
    """Admin student list. Per-student stats come from a correlated $lookup (uses the student_id index)."""
    import re
    match = {"role": "student"}
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        match["$or"] = [{"name": rx}, {"email": rx}]
    if branch:
        match["branch"] = branch
    stats = {"$lookup": {
        "from": "applications", "let": {"sid": "$_id"},
        "pipeline": [{"$match": {"$expr": {"$eq": ["$student_id", "$$sid"]}}},
                     {"$group": {"_id": None, "applications": {"$sum": 1},
                                 "offers": {"$sum": {"$cond": [_IS_OFFER, 1, 0]}},
                                 "last_applied": {"$max": "$applied_on"}}}],
        "as": "s"}}
    flat = {"$addFields": {
        "applications": {"$ifNull": [{"$arrayElemAt": ["$s.applications", 0]}, 0]},
        "offers": {"$ifNull": [{"$arrayElemAt": ["$s.offers", 0]}, 0]},
        "last_applied": {"$arrayElemAt": ["$s.last_applied", 0]}}}
    project = {"$project": {"password_hash": 0, "s": 0}}
    direction = -1 if descending else 1
    if sort in ("applications", "offers"):          # sorting needs the stats first
        pipeline = [{"$match": match}, stats, flat, project, {"$sort": {sort: direction, "name": 1}},
                    {"$facet": {"rows": [{"$skip": skip}, {"$limit": limit}], "total": [{"$count": "n"}]}}]
    else:                                           # sort + page first, then only join the rows on screen
        field = {"name": "name", "cgpa": "cgpa", "joined": "created_at"}.get(sort, "name")
        pipeline = [{"$match": match}, {"$sort": {field: direction, "_id": 1}},
                    {"$facet": {"rows": [{"$skip": skip}, {"$limit": limit}, stats, flat, project],
                                "total": [{"$count": "n"}]}}]
    out = list(db.users.aggregate(pipeline))[0]
    return {"rows": out["rows"], "total": out["total"][0]["n"] if out["total"] else 0}


def time_to_outcome(db, student_id=None):
    """Average days from applying to the FINAL status change, read from the embedded history array."""
    pipeline = [
        {"$match": dict(_match(student_id), status={"$in": ["offer", "rejected"]}, history={"$exists": True, "$ne": []})},
        {"$addFields": {"final": {"$arrayElemAt": ["$history", -1]}}},
        {"$group": {"_id": "$status", "n": {"$sum": 1},
                    "avg_days": {"$avg": {"$dateDiff": {"startDate": "$applied_on", "endDate": "$final.at", "unit": "day"}}}}},
        {"$project": {"_id": 0, "status": "$_id", "n": 1, "avg_days": {"$round": ["$avg_days", 1]}}},
        {"$sort": {"status": 1}},
    ]
    return list(db.applications.aggregate(pipeline))
