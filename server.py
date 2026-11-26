"""Placement Tracker web app (Flask).   Run:  python server.py   then open http://localhost:5000

Roles are enforced HERE, on the server. Hiding a button in the browser is not security:
  student -> can only ever read/write their own data (any ?student_id= they send is ignored)
  admin   -> can read every student's profile and stats, cannot edit students' applications
"""
import io
import json
import os
import random
import re
import threading
import time
import zipfile
from datetime import datetime, time as dtime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor
from functools import wraps

import gridfs
from bson import ObjectId
from bson.decimal128 import Decimal128
from flask import Flask, Response, g, jsonify, redirect, render_template, request, send_file, session, stream_with_context
from pymongo import CursorType, ReturnDocument
from pymongo.errors import DuplicateKeyError, WriteError
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

import ai
import db as cfg
import perf
import pipelines as pl

app = Flask(__name__)
app.config.update(
    SECRET_KEY=os.getenv("SECRET_KEY", "dev-only-change-me"),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    MAX_CONTENT_LENGTH=3 * 1024 * 1024,      # hard cap on any request body (resume limit is 2 MB)
)
db = cfg.get_db()
fs = gridfs.GridFSBucket(db, bucket_name="resumes", chunk_size_bytes=128 * 1024)   # files in resumes.files, pieces in resumes.chunks
RESUME_LIMIT = 2 * 1024 * 1024
_pool = ThreadPoolExecutor(max_workers=8)


_cache = {}


def cached(key, fn, ttl=20):
    """Tiny TTL cache for the whole-database aggregations (any write clears it)."""
    hit = _cache.get(key)
    if hit and utcnow().timestamp() - hit[0] < ttl:
        return hit[1]
    value = fn()
    _cache[key] = (utcnow().timestamp(), value)
    return value


def bust():
    _cache.clear()


def run_parallel(**jobs):
    """Run independent aggregations at the same time (the Mongo client is thread-safe)."""
    futures = {name: _pool.submit(fn) for name, fn in jobs.items()}
    return {name: f.result() for name, f in futures.items()}


# ---------------------------------------------------------------- JSON encoding for Mongo types
def _encode(o):
    if isinstance(o, ObjectId):
        return str(o)
    if isinstance(o, datetime):
        o = o if o.tzinfo else o.replace(tzinfo=timezone.utc)
        return o.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(o, Decimal128):
        return float(o.to_decimal())
    raise TypeError("not serialisable: %r" % type(o))


app.json.default = _encode
app.json.sort_keys = False


def utcnow():
    return datetime.now(timezone.utc)


def oid(value):
    try:
        return ObjectId(str(value))
    except Exception:
        return None


def dec(x):
    try:
        return Decimal128(str(round(float(x), 2))) if x not in (None, "", 0, "0") else None
    except (TypeError, ValueError):
        return None


def parse_date(text, default=None):
    try:
        return datetime.strptime(str(text)[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return default


def fail(message, code=400):
    return jsonify(error=message), code


@app.errorhandler(413)
def too_large(_):
    return fail("That file is too large (2 MB maximum).", 413)


def history_entry(to, frm=None, by="student", at=None):
    """One audit-trail record. It is pushed in the SAME update as the status change, so they can never disagree."""
    return {"from": frm, "to": to, "at": at or utcnow(), "by": by}


def validation_error(exc):
    return fail("MongoDB rejected this: " + " | ".join(cfg.validation_reasons(exc)), 422)


# ---------------------------------------------------------------- auth + roles
def public_user(u):
    return {"id": u["_id"], "name": u["name"], "email": u["email"], "role": u["role"], "branch": u.get("branch"),
            "cgpa": u.get("cgpa"), "target_roles": u.get("target_roles", []), "created_at": u.get("created_at"),
            "last_login": u.get("last_login")}


def api(role=None):
    def deco(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            uid = oid(session.get("uid"))
            user = db.users.find_one({"_id": uid}, {"password_hash": 0}) if uid else None
            if not user:
                session.clear()
                return fail("Please sign in.", 401)
            if role == "admin" and user["role"] != "admin":
                return fail("Admins only.", 403)
            g.user = user
            return fn(*args, **kwargs)
        return wrapper
    return deco


def scope_student():
    """Which student's data is this request about?  None means 'everyone' (admin only)."""
    if g.user["role"] != "admin":
        return g.user["_id"]                      # students: always themselves, whatever they send
    sid = oid(request.args.get("student_id"))
    return sid or None


def own_application(app_id):
    """Application the CURRENT student owns (admins are read-only), or None."""
    a = db.applications.find_one({"_id": oid(app_id)})
    if a and a["student_id"] == g.user["_id"]:
        return a
    return None


@app.get("/")
def home():
    if not session.get("uid"):
        return redirect("/login")
    return render_template("app.html")


@app.get("/login")
def login_page():
    if session.get("uid"):
        return redirect("/")
    return render_template("login.html")


@app.post("/api/login")
def login():
    body = request.get_json(silent=True) or {}
    email = str(body.get("email", "")).strip().lower()
    user = db.users.find_one({"email": email})
    if not user or not check_password_hash(user["password_hash"], str(body.get("password", ""))):
        return fail("Wrong email or password.", 401)
    session.clear()
    session.permanent = True
    session["uid"] = str(user["_id"])
    db.users.update_one({"_id": user["_id"]}, {"$set": {"last_login": utcnow()}})
    return jsonify(user=public_user(user))


@app.post("/api/register")
def register():
    body = request.get_json(silent=True) or {}
    password = str(body.get("password", ""))
    if len(password) < 6:
        return fail("Password must be at least 6 characters.")
    doc = {"name": str(body.get("name", "")).strip(), "email": str(body.get("email", "")).strip().lower(),
           "role": "student", "password_hash": generate_password_hash(password, method="pbkdf2:sha256"),
           "branch": body.get("branch") if body.get("branch") in cfg.BRANCHES else "CSE",
           "target_roles": [], "created_at": utcnow(), "last_login": utcnow()}
    try:
        res = db.users.insert_one(doc)
    except DuplicateKeyError:
        return fail("An account with this email already exists.", 409)
    except WriteError as exc:
        return validation_error(exc)
    bust()
    session.clear()
    session.permanent = True
    session["uid"] = str(res.inserted_id)
    return jsonify(user=public_user(doc | {"_id": res.inserted_id}))


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.get("/api/me")
@api()
def me():
    return jsonify(user=public_user(g.user))


# ---------------------------------------------------------------- analytics (student own / admin any)
def overview_payload(sid):
    return cached("overview:%s" % sid, lambda: _overview_payload(sid)) if sid is None else _overview_payload(sid)


def _overview_payload(sid):
    return run_parallel(
        facet=lambda: pl.dashboard(db, sid), funnel=lambda: pl.funnel(db, sid),
        sector=lambda: pl.conversion_by_sector(db, sid), source=lambda: pl.conversion_by_source(db, sid),
        timing=lambda: pl.days_to_each_round(db, sid), monthly=lambda: pl.monthly_trend(db, sid),
        rolling=lambda: pl.rolling_30_day(db, sid), outcome=lambda: pl.time_to_outcome(db, sid))


@app.get("/api/overview")
@api()
def overview():
    sid = scope_student()
    data = overview_payload(sid)
    if sid:
        data["deadlines"] = list(db.reminders.find({"student_id": sid}).sort("expireAt", 1).limit(5))
    return jsonify(data)


@app.post("/api/insights")
@api()
def insights():
    sid = scope_student()
    d = overview_payload(sid)
    stats = {"scope": "one student" if sid else "all students", "totals": d["facet"]["totals"], "funnel": d["funnel"],
             "conversion_by_sector": d["sector"], "conversion_by_source": d["source"], "days_to_each_round": d["timing"]}
    try:
        return jsonify(text=ai.generate_insights(stats))
    except Exception as exc:
        return fail("Gemini call failed: %s" % exc, 502)


# ---------------------------------------------------------------- applications
@app.get("/api/companies")
@api()
def companies():
    return jsonify(items=[{"id": c["_id"], "name": c["name"], "sector": c["sector"], "tier": c["tier"]}
                          for c in db.companies.find({}, {"name": 1, "sector": 1, "tier": 1}).sort("name", 1)])


@app.get("/api/applications")
@api()
def list_applications():
    sid = scope_student()
    if sid is None:
        return fail("Pick a student first.")
    match = {"student_id": sid}
    status = request.args.get("status", "")
    if status in cfg.STATUSES:
        match["status"] = status
    q = request.args.get("q", "").strip()
    if q:
        match["$text"] = {"$search": q}          # served by the text index
    limit = min(int(request.args.get("limit", 300)), 500)
    rows = list(db.applications.aggregate([
        {"$match": match}, {"$sort": {"applied_on": -1}}, {"$limit": limit},
        {"$lookup": {"from": "companies", "localField": "company_id", "foreignField": "_id", "as": "c"}},
        {"$unwind": "$c"},
        {"$project": {"company": "$c.name", "sector": "$c.sector", "tier": "$c.tier", "role": 1, "status": 1,
                      "applied_on": 1, "source": 1, "package_lpa": {"$toDouble": "$package_lpa"},
                      "rounds": {"$size": {"$ifNull": ["$rounds", []]}}}},
    ]))
    return jsonify(items=rows)


@app.get("/api/applications/<app_id>")
@api()
def application_detail(app_id):
    a = db.applications.find_one({"_id": oid(app_id)})
    if not a or (g.user["role"] != "admin" and a["student_id"] != g.user["_id"]):
        return fail("Not found.", 404)
    c = db.companies.find_one({"_id": a["company_id"]}) or {}
    a["company"], a["sector"], a["tier"] = c.get("name"), c.get("sector"), c.get("tier")
    return jsonify(a)


@app.post("/api/applications")
@api()
def create_application():
    if g.user["role"] != "student":
        return fail("Only students can add applications.", 403)
    b = request.get_json(silent=True) or {}
    company_id = oid(b.get("company_id"))
    name = str(b.get("company_name", "")).strip()
    try:
        if not company_id:
            if len(name) < 2:
                return fail("Choose a company or type a name.")
            comp = db.companies.find_one_and_update(
                {"name": name}, {"$setOnInsert": {"name": name, "sector": "Other", "tier": "Normal"}},
                upsert=True, return_document=ReturnDocument.AFTER)
            company_id = comp["_id"]
        skills = b.get("skills") or []
        if isinstance(skills, str):
            skills = skills.split(",")
        doc = {"student_id": g.user["_id"], "company_id": company_id, "role": str(b.get("role", "")).strip(),
               "status": b.get("status", "applied"), "applied_on": parse_date(b.get("applied_on"), utcnow()),
               "source": b.get("source", "Company Site"), "rounds": [], "notes": str(b.get("notes", "")).strip(),
               "skills": [str(s).strip().lower() for s in skills if str(s).strip()]}
        doc["history"] = [history_entry(doc["status"], at=doc["applied_on"])]
        if dec(b.get("package_lpa")):
            doc["package_lpa"] = dec(b["package_lpa"])
        res = db.applications.insert_one(doc)
        bust()
        emit("application", "%s applied to %s (%s)" % (g.user["name"], company_name_of(company_id), doc["role"]))
        return jsonify(id=res.inserted_id), 201
    except WriteError as exc:
        return validation_error(exc)


@app.patch("/api/applications/<app_id>")
@api()
def update_application(app_id):
    a = own_application(app_id)
    if not a:
        return fail("Not found, or read-only for your role.", 404)
    b = request.get_json(silent=True) or {}
    update = {}
    if "status" in b:
        update.setdefault("$set", {})["status"] = b["status"]
        if b["status"] != a["status"]:
            update.setdefault("$push", {})["history"] = history_entry(b["status"], a["status"], g.user["role"])
    if "notes" in b:
        update.setdefault("$set", {})["notes"] = str(b["notes"])
    if isinstance(b.get("add_round"), dict):
        r = b["add_round"]
        update.setdefault("$push", {})["rounds"] = {"type": r.get("type"), "result": r.get("result"),
                                                     "date": parse_date(r.get("date"), utcnow()),
                                                     **({"notes": str(r["notes"])} if r.get("notes") else {})}
    if not update:
        return fail("Nothing to update.")
    try:
        db.applications.update_one({"_id": a["_id"]}, update)
        bust()
    except WriteError as exc:
        return validation_error(exc)
    if b.get("status") in ("offer", "rejected") and b["status"] != a["status"]:
        emit(b["status"], "%s %s at %s" % (g.user["name"], "received an offer" if b["status"] == "offer" else "was rejected", company_name_of(a["company_id"])))
    return application_detail(app_id)


@app.delete("/api/applications/<app_id>")
@api()
def delete_application(app_id):
    a = own_application(app_id)
    if not a:
        return fail("Not found, or read-only for your role.", 404)
    db.applications.delete_one({"_id": a["_id"]})
    bust()
    db.reminders.delete_many({"application_id": a["_id"]})
    return jsonify(ok=True)


# ---------------------------------------------------------------- paste-a-JD (Gemini)
@app.post("/api/jd/extract")
@api()
def jd_extract():
    text = str((request.get_json(silent=True) or {}).get("text", "")).strip()
    if len(text) < 30:
        return fail("Paste a longer job description first.")
    try:
        return jsonify(ai.extract_job(text))
    except Exception as exc:
        return fail("Gemini call failed: %s" % exc, 502)


@app.post("/api/jd/save")
@api()
def jd_save():
    if g.user["role"] != "student":
        return fail("Only students can add applications.", 403)
    b = request.get_json(silent=True) or {}
    extras = b.get("extras") if isinstance(b.get("extras"), dict) else {}
    company = str(b.get("company", "")).strip()
    deadline = parse_date(b.get("deadline")) if b.get("deadline") else None
    if deadline:
        deadline = datetime.combine(deadline.date(), dtime(23, 59, 59), tzinfo=timezone.utc)
    try:
        if len(company) < 2:
            return fail("Company name is required.")
        comp = db.companies.find_one_and_update(
            {"name": company},
            {"$setOnInsert": {"name": company, "sector": b.get("sector") if b.get("sector") in cfg.SECTORS else "Other",
                              "tier": b.get("tier") if b.get("tier") in cfg.TIERS else "Normal"}},
            upsert=True, return_document=ReturnDocument.AFTER)
        skills = b.get("skills") or []
        doc = {"student_id": g.user["_id"], "company_id": comp["_id"], "role": str(b.get("role", "")).strip(),
               "status": "applied", "applied_on": utcnow(), "source": b.get("source", "Company Site"), "rounds": [],
               "skills": [str(s).strip().lower() for s in skills if str(s).strip()],
               "notes": "Added from a pasted job description", "extras": extras, "history": [history_entry("applied")]}
        if dec(b.get("package_lpa")):
            doc["package_lpa"] = dec(b["package_lpa"])
        if deadline:
            doc["deadline"] = deadline
        app_id = db.applications.insert_one(doc).inserted_id
        bust()
        emit("application", "%s applied to %s (%s)" % (g.user["name"], company, doc["role"]))
        if deadline and deadline > utcnow():
            db.reminders.insert_one({"student_id": g.user["_id"], "application_id": app_id,
                                     "message": "Deadline: %s, %s" % (company, doc["role"]), "expireAt": deadline})
        return jsonify(id=app_id, reminder=bool(deadline and deadline > utcnow())), 201
    except WriteError as exc:
        return validation_error(exc)


# ---------------------------------------------------------------- reminders (TTL index)
@app.get("/api/reminders")
@api()
def reminders():
    sid = scope_student()
    if sid is None:
        return jsonify(items=[], now=utcnow())
    return jsonify(items=list(db.reminders.find({"student_id": sid}).sort("expireAt", 1)), now=utcnow())


@app.post("/api/reminders")
@api()
def add_reminder():
    if g.user["role"] != "student":
        return fail("Only students have reminders.", 403)
    b = request.get_json(silent=True) or {}
    seconds = max(10, min(int(b.get("seconds", 60)), 30 * 86400))
    try:
        res = db.reminders.insert_one({"student_id": g.user["_id"], "application_id": None,
                                       "message": str(b.get("message") or "Reminder").strip()[:140],
                                       "expireAt": utcnow() + timedelta(seconds=seconds)})
    except WriteError as exc:
        return validation_error(exc)
    return jsonify(id=res.inserted_id), 201


# ---------------------------------------------------------------- profile
@app.get("/api/profile")
@api()
def profile():
    sid = scope_student() if g.user["role"] == "admin" else g.user["_id"]
    if sid is None:
        sid = g.user["_id"]
    user = db.users.find_one({"_id": sid}, {"password_hash": 0})
    if not user:
        return fail("Not found.", 404)
    stats = pl.funnel(db, sid) if user["role"] == "student" else None
    return jsonify(user=public_user(user), stats=stats)


@app.put("/api/profile")
@api()
def update_profile():
    b = request.get_json(silent=True) or {}
    update = {}
    if "name" in b:
        update["name"] = str(b["name"]).strip()
    if b.get("branch") in cfg.BRANCHES:
        update["branch"] = b["branch"]
    if g.user["role"] == "student":
        if b.get("cgpa") not in (None, ""):
            try:
                update["cgpa"] = round(float(b["cgpa"]), 2)
            except ValueError:
                return fail("CGPA must be a number.")
        if isinstance(b.get("target_roles"), list):
            update["target_roles"] = [str(r).strip() for r in b["target_roles"] if str(r).strip()][:6]
    try:
        db.users.update_one({"_id": g.user["_id"]}, {"$set": update})
    except WriteError as exc:
        return validation_error(exc)
    return jsonify(user=public_user(db.users.find_one({"_id": g.user["_id"]})))


@app.post("/api/password")
@api()
def change_password():
    b = request.get_json(silent=True) or {}
    full = db.users.find_one({"_id": g.user["_id"]})
    if not check_password_hash(full["password_hash"], str(b.get("current", ""))):
        return fail("Current password is wrong.", 403)
    if len(str(b.get("new", ""))) < 6:
        return fail("New password must be at least 6 characters.")
    db.users.update_one({"_id": full["_id"]},
                        {"$set": {"password_hash": generate_password_hash(b["new"], method="pbkdf2:sha256")}})
    return jsonify(ok=True)


# ---------------------------------------------------------------- admin only
@app.get("/api/admin/overview")
@api("admin")
def admin_overview():
    return jsonify(cached("admin_overview", _admin_overview))


def _admin_overview():
    data = run_parallel(
        main=lambda: pl.admin_overview(db), top_companies=lambda: pl.top_companies(db, 8),
        rolling=lambda: pl.rolling_30_day(db)[-150:], sector=lambda: pl.conversion_by_sector(db),
        funnel=lambda: pl.funnel(db), students_total=lambda: db.users.count_documents({"role": "student"}))
    return data.pop("main") | data


@app.get("/api/admin/students")
@api("admin")
def admin_students():
    a = request.args
    res = pl.students_directory(
        db, q=a.get("q", "").strip()[:60], branch=a.get("branch", "") if a.get("branch") in cfg.BRANCHES else "",
        sort=a.get("sort", "name"), descending=a.get("dir") == "desc",
        skip=max(int(a.get("skip", 0)), 0), limit=min(int(a.get("limit", 15)), 50))
    have = students_with_resume([r["_id"] for r in res["rows"]])
    for r in res["rows"]:
        r["has_resume"] = r["_id"] in have
    return jsonify(res)


@app.get("/api/admin/students/<student_id>")
@api("admin")
def admin_student(student_id):
    user = db.users.find_one({"_id": oid(student_id), "role": "student"}, {"password_hash": 0})
    if not user:
        return fail("Student not found.", 404)
    return jsonify(user=public_user(user), stats=pl.funnel(db, user["_id"]), has_resume=bool(resume_doc(user["_id"])))


@app.get("/api/admin/companies")
@api("admin")
def admin_companies():
    return jsonify(items=pl.top_companies(db, 300))


# ---------------------------------------------------------------- live events: capped collection + tailable cursor
def company_name_of(company_id):
    c = db.companies.find_one({"_id": company_id}, {"name": 1})
    return c["name"] if c else "a company"


def emit(kind, text, audience="admin", **extra):
    """Append to the capped `events` collection. Readers follow it with a tailable cursor (like `tail -f`)."""
    try:
        db.events.insert_one({"kind": kind, "audience": audience, "text": text, "ts": utcnow(), **extra})
    except Exception:
        pass  # the feed is a bonus; never break a real action because of it


def sse(data):
    return "data: %s\n\n" % json.dumps(data, default=_encode)


@app.get("/api/stream")
@api()
def stream():
    user = g.user
    uid, is_admin = str(user["_id"]), user["role"] == "admin"

    def wanted(ev):
        who = ev.get("audience")
        if is_admin:
            return who == "admin"
        if who == uid:
            return True
        return who == "students" and (user.get("cgpa") or 0) >= ev.get("min_cgpa", 99) and user.get("branch") in ev.get("branches", [])

    def gen():
        last = db.events.find_one(sort=[("$natural", -1)])
        last_id = last["_id"] if last else ObjectId.from_datetime(utcnow())
        yield "retry: 2500\n\n" + sse({"kind": "hello"})
        cur = None
        try:
            while True:
                if cur is None or not cur.alive:
                    cur = db.events.find({"_id": {"$gt": last_id}}, cursor_type=CursorType.TAILABLE_AWAIT).max_await_time_ms(1500)
                try:
                    ev = next(cur)
                except StopIteration:
                    yield ": keepalive\n\n"
                    continue
                last_id = ev["_id"]
                if wanted(ev):
                    yield sse({"kind": ev["kind"], "text": ev.get("text"), "title": ev.get("title"), "ts": ev["ts"]} if is_admin
                              else {"kind": "notify", "title": ev.get("title"), "ts": ev["ts"]})
        finally:
            if cur is not None:
                cur.close()

    return Response(stream_with_context(gen()), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ---- live-traffic simulator (admin demo tool): fake students apply and progress, so the dashboards move
SIM = {"on": False, "made": 0}
_sim_lock = threading.Lock()


def _sim_action(companies, names):
    prog = None
    if random.random() > 0.45:
        prog = next(iter(db.applications.aggregate([
            {"$match": {"simulated": True, "status": {"$in": ["applied", "in_process"]}}}, {"$sample": {"size": 1}}])), None)
    if prog:
        who = (db.users.find_one({"_id": prog["student_id"]}, {"name": 1}) or {}).get("name", "A student")
        co, n = names.get(prog["company_id"], "a company"), len(prog.get("rounds", []))
        order = ["OA", "Technical", "HR"]
        if n >= 3:
            offer = random.random() < 0.45
            final = "offer" if offer else "rejected"
            db.applications.update_one({"_id": prog["_id"]}, {"$set": {"status": final}, "$push": {"history": history_entry(final, prog["status"], "simulation")}})
            emit("offer" if offer else "rejected", "%s %s at %s" % (who, "received an offer" if offer else "was rejected", co))
        else:
            passed = random.random() < 0.72
            rnd = {"type": order[n], "date": utcnow(), "result": "pass" if passed else "fail"}
            new_status = "in_process" if passed else "rejected"
            push = {"rounds": rnd}
            if new_status != prog["status"]:
                push["history"] = history_entry(new_status, prog["status"], "simulation")
            db.applications.update_one({"_id": prog["_id"]}, {"$push": push, "$set": {"status": new_status}})
            label = {"OA": "online test", "Technical": "technical round", "HR": "HR round"}[order[n]]
            emit("round", "%s %s the %s at %s" % (who, "cleared" if passed else "did not clear", label, co))
    else:
        stu = next(iter(db.users.aggregate([{"$match": {"role": "student"}}, {"$sample": {"size": 1}}])))
        c = random.choice(companies)
        doc = {"student_id": stu["_id"], "company_id": c["_id"], "role": random.choice(["SDE Intern", "Software Engineer", "Data Analyst", "Cloud Engineer", "QA Engineer"]),
               "status": "applied", "applied_on": utcnow(), "source": random.choice(cfg.SOURCES), "package_lpa": c.get("package_lpa"),
               "skills": [], "rounds": [], "notes": "Simulated live traffic", "simulated": True,
               "history": [history_entry("applied", by="simulation")]}
        db.applications.insert_one(doc)
        emit("application", "%s applied to %s (%s)" % (stu["name"], c["name"], doc["role"]))
    SIM["made"] += 1
    bust()


def _sim_loop():
    companies = list(db.companies.find({}, {"name": 1, "package_lpa": 1}))
    names = {c["_id"]: c["name"] for c in companies}
    while SIM["on"]:
        try:
            _sim_action(companies, names)
        except Exception:
            pass
        time.sleep(random.uniform(0.9, 2.4))


@app.route("/api/admin/simulate", methods=["GET", "POST"])
@api("admin")
def simulate():
    if request.method == "POST":
        want = bool((request.get_json(silent=True) or {}).get("on"))
        with _sim_lock:
            if want and not SIM["on"]:
                SIM["on"] = True
                threading.Thread(target=_sim_loop, daemon=True).start()
                emit("system", "Live traffic simulator started")
            elif not want and SIM["on"]:
                SIM["on"] = False
                emit("system", "Live traffic simulator stopped")
    return jsonify(on=SIM["on"], made=SIM["made"], rows=db.applications.count_documents({"simulated": True}))


@app.post("/api/admin/simulate/clean")
@api("admin")
def simulate_clean():
    SIM["on"] = False
    n = db.applications.delete_many({"simulated": True}).deleted_count
    bust()
    emit("system", "Removed %d simulated applications" % n)
    return jsonify(deleted=n)


# ---------------------------------------------------------------- campus drives + notifications
def ts(dt):
    return dt.replace(tzinfo=timezone.utc).timestamp()


def drive_counts(ids):
    return {r["_id"]: r["n"] for r in db.applications.aggregate(
        [{"$match": {"drive_id": {"$in": ids}}}, {"$group": {"_id": "$drive_id", "n": {"$sum": 1}}}])}


def drive_view(d, counts, user, registered):
    out = {"id": d["_id"], "company": d["company"], "role": d["role"], "package_lpa": d.get("package_lpa"), "date": d["date"],
           "register_by": d.get("register_by"), "min_cgpa": d["min_cgpa"], "branches": d["branches"],
           "description": d.get("description", ""), "status": d["status"], "registered": counts.get(d["_id"], 0)}
    if user["role"] == "student":
        why = []
        if (user.get("cgpa") or 0) < d["min_cgpa"]:
            why.append("needs CGPA %.1f or above" % d["min_cgpa"])
        if user.get("branch") not in d["branches"]:
            why.append("not open to %s" % user.get("branch"))
        out.update(eligible=not why, reasons=why, is_registered=d["_id"] in registered)
    return out


def drives_for(user):
    ds = list(db.drives.find())
    ids = [d["_id"] for d in ds]
    counts = drive_counts(ids)
    registered = {a["drive_id"] for a in db.applications.find({"student_id": user["_id"], "drive_id": {"$in": ids}}, {"drive_id": 1})} if user["role"] == "student" else set()
    items = [drive_view(d, counts, user, registered) for d in ds]
    if user["role"] == "admin":
        for it in items:
            it["eligible_count"] = db.users.count_documents({"role": "student", "cgpa": {"$gte": it["min_cgpa"]}, "branch": {"$in": it["branches"]}})
    items.sort(key=lambda i: (0, ts(i["date"])) if i["status"] == "open" else (1, -ts(i["date"])))
    return items


@app.get("/api/drives")
@api()
def list_drives():
    return jsonify(items=drives_for(g.user))


@app.post("/api/admin/drives")
@api("admin")
def create_drive():
    b = request.get_json(silent=True) or {}
    company, role = str(b.get("company", "")).strip(), str(b.get("role", "")).strip()
    branches = [x for x in (b.get("branches") or []) if x in cfg.BRANCHES]
    try:
        min_cgpa = float(b.get("min_cgpa", 0))
    except (TypeError, ValueError):
        return fail("Minimum CGPA must be a number.")
    when = parse_date(b.get("date"))
    if len(company) < 2 or len(role) < 2:
        return fail("Company and role are required.")
    if not branches:
        return fail("Pick at least one eligible branch.")
    if not when:
        return fail("Pick the drive date.")
    try:
        comp = db.companies.find_one_and_update({"name": company}, {"$setOnInsert": {"name": company, "sector": "Other", "tier": "Dream"}},
                                                upsert=True, return_document=ReturnDocument.AFTER)
        drive = {"company_id": comp["_id"], "company": company, "role": role, "package_lpa": dec(b.get("package_lpa")),
                 "date": when.replace(hour=10), "register_by": parse_date(b.get("register_by")), "min_cgpa": min_cgpa,
                 "branches": branches, "description": str(b.get("description", "")).strip(), "status": "open", "created_at": utcnow()}
        drive_id = db.drives.insert_one(drive).inserted_id
    except WriteError as exc:
        return validation_error(exc)
    eligible = [u["_id"] for u in db.users.find({"role": "student", "cgpa": {"$gte": min_cgpa}, "branch": {"$in": branches}}, {"_id": 1})]
    if eligible:
        body = "%s%s, on %s" % (role, (", %s LPA" % b["package_lpa"]) if dec(b.get("package_lpa")) else "", when.strftime("%d %b"))
        db.notifications.insert_many([{"user_id": u, "type": "drive", "title": "New drive: " + company, "body": body, "drive_id": drive_id,
                                       "created_at": utcnow(), "read": False} for u in eligible], ordered=False)
    emit("drive", "Posted the %s drive: %d eligible students notified" % (company, len(eligible)))
    emit("drive", "New drive", audience="students", title="New drive: " + company, min_cgpa=min_cgpa, branches=branches, drive_id=str(drive_id))
    return jsonify(id=drive_id, notified=len(eligible)), 201


@app.get("/api/admin/eligible")
@api("admin")
def eligible_count():
    """Live preview while the admin fills in the drive form: how many students match these rules?"""
    try:
        min_cgpa = float(request.args.get("min_cgpa", 0))
    except ValueError:
        min_cgpa = 0
    branches = [x for x in request.args.get("branches", "").split(",") if x in cfg.BRANCHES]
    n = db.users.count_documents({"role": "student", "cgpa": {"$gte": min_cgpa}, "branch": {"$in": branches}}) if branches else 0
    return jsonify(count=n, total=db.users.count_documents({"role": "student"}))


@app.get("/api/admin/events")
@api("admin")
def recent_events():
    rows = list(db.events.find({"audience": "admin"}).sort("$natural", -1).limit(14))
    return jsonify(items=[{"kind": r["kind"], "text": r["text"], "ts": r["ts"]} for r in reversed(rows)])


@app.post("/api/admin/drives/<drive_id>/close")
@api("admin")
def close_drive(drive_id):
    res = db.drives.find_one_and_update({"_id": oid(drive_id)}, {"$set": {"status": "closed"}})
    if not res:
        return fail("Drive not found.", 404)
    emit("drive", "Closed the %s drive" % res["company"])
    return jsonify(ok=True)


@app.get("/api/admin/drives/<drive_id>/registrants")
@api("admin")
def drive_registrants(drive_id):
    rows = list(db.applications.aggregate([
        {"$match": {"drive_id": oid(drive_id)}}, {"$sort": {"applied_on": 1}}, {"$limit": 300},
        {"$lookup": {"from": "users", "localField": "student_id", "foreignField": "_id", "as": "u"}}, {"$unwind": "$u"},
        {"$project": {"student_id": 1, "name": "$u.name", "email": "$u.email", "branch": "$u.branch", "cgpa": "$u.cgpa", "status": 1, "applied_on": 1}}]))
    have = students_with_resume([r["student_id"] for r in rows])
    for r in rows:
        r["has_resume"] = r["student_id"] in have
    return jsonify(items=rows)


@app.post("/api/drives/<drive_id>/register")
@api()
def register_drive(drive_id):
    if g.user["role"] != "student":
        return fail("Only students can register.", 403)
    d = db.drives.find_one({"_id": oid(drive_id)})
    if not d:
        return fail("Drive not found.", 404)
    if d["status"] != "open":
        return fail("This drive is closed.", 409)
    if d.get("register_by") and d["register_by"] < utcnow().replace(tzinfo=None):
        return fail("The registration deadline has passed.", 409)
    view = drive_view(d, {}, g.user, set())
    if not view["eligible"]:
        return fail("You are not eligible: " + "; ".join(view["reasons"]), 403)
    doc = {"student_id": g.user["_id"], "company_id": d["company_id"], "role": d["role"], "status": "applied", "applied_on": utcnow(),
           "source": "Campus", "skills": [], "rounds": [], "notes": "Campus drive registration", "drive_id": d["_id"],
           "history": [history_entry("applied")]}
    if d.get("package_lpa") is not None:
        doc["package_lpa"] = d["package_lpa"]
    try:
        res = db.applications.insert_one(doc)
    except DuplicateKeyError:       # the partial unique index {drive_id, student_id} blocks a second registration
        return fail("You already registered for this drive.", 409)
    bust()
    n = db.applications.count_documents({"drive_id": d["_id"]})
    emit("registration", "%s registered for the %s drive (%d registered)" % (g.user["name"], d["company"], n))
    return jsonify(id=res.inserted_id, registered=n), 201


@app.get("/api/notifications")
@api()
def notifications():
    uid = g.user["_id"]
    return jsonify(items=list(db.notifications.find({"user_id": uid}).sort("created_at", -1).limit(30)),
                   unread=db.notifications.count_documents({"user_id": uid, "read": False}))


@app.post("/api/notifications/read")
@api()
def notifications_read():
    db.notifications.update_many({"user_id": g.user["_id"], "read": False}, {"$set": {"read": True}})
    return jsonify(ok=True)


@app.get("/api/agenda")
@api()
def agenda():
    if g.user["role"] != "student":
        return jsonify(upcoming=[], stale=[], stale_count=0, drives=[])
    sid, now = g.user["_id"], utcnow()
    join = [{"$lookup": {"from": "companies", "localField": "company_id", "foreignField": "_id", "as": "c"}}, {"$unwind": "$c"}]
    upcoming = list(db.applications.aggregate([
        {"$match": {"student_id": sid, "rounds.result": "pending"}}, {"$unwind": "$rounds"},
        {"$match": {"rounds.result": "pending", "rounds.date": {"$gte": now - timedelta(days=1)}}},
        {"$sort": {"rounds.date": 1}}, {"$limit": 5}, *join,
        {"$project": {"company": "$c.name", "role": 1, "round": "$rounds.type", "date": "$rounds.date"}}]))
    stale_filter = {"student_id": sid, "status": "applied", "applied_on": {"$lt": now - timedelta(days=14), "$gte": now - timedelta(days=60)}}
    stale = list(db.applications.aggregate([{"$match": stale_filter}, {"$sort": {"applied_on": -1}}, {"$limit": 4}, *join,
                                            {"$project": {"company": "$c.name", "role": 1, "applied_on": 1}}]))
    drives = [d for d in drives_for(g.user) if d["status"] == "open" and d["eligible"] and not d["is_registered"]][:3]
    return jsonify(upcoming=upcoming, stale=stale, stale_count=db.applications.count_documents(stale_filter), drives=drives)


# ---------------------------------------------------------------- resumes (GridFS)
def resume_doc(student_id):
    return db["resumes.files"].find_one({"metadata.student_id": student_id})


def students_with_resume(ids):
    return {f["metadata"]["student_id"] for f in db["resumes.files"].find({"metadata.student_id": {"$in": ids}}, {"metadata.student_id": 1})}


def resume_owner():
    """Students only ever reach their own file; an admin names the student in ?student_id=."""
    return g.user["_id"] if g.user["role"] == "student" else oid(request.args.get("student_id"))


@app.get("/api/resume/info")
@api()
def resume_info():
    sid = resume_owner()
    d = resume_doc(sid) if sid else None
    if not d:
        return jsonify(exists=False)
    return jsonify(exists=True, id=d["_id"], filename=d["filename"], length=d["length"], chunk_size=d["chunkSize"],
                   uploaded=d["uploadDate"], chunks=db["resumes.chunks"].count_documents({"files_id": d["_id"]}))


@app.get("/api/resume/file")
@api()
def resume_file():
    sid = resume_owner()
    d = resume_doc(sid) if sid else None
    if not d:
        return fail("No resume uploaded.", 404)
    data = fs.open_download_stream(d["_id"]).read()      # reassembles the chunks in order
    resp = Response(data, mimetype="application/pdf")
    kind = "attachment" if request.args.get("download") else "inline"
    resp.headers["Content-Disposition"] = '%s; filename="%s"' % (kind, d["filename"].replace('"', ""))
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Cache-Control"] = "private, no-store"
    return resp


@app.post("/api/resume")
@api()
def upload_resume():
    if g.user["role"] != "student":
        return fail("Only students upload resumes.", 403)
    f = request.files.get("file")
    if not f:
        return fail("Choose a PDF file first.")
    data = f.read(RESUME_LIMIT + 1)
    if len(data) > RESUME_LIMIT:
        return fail("That file is too large (2 MB maximum).", 413)
    if not data.startswith(b"%PDF-"):            # check the real content, not just the file name
        return fail("That file is not a PDF.", 415)
    name = secure_filename(f.filename or "") or "resume.pdf"
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    old = resume_doc(g.user["_id"])
    if old:
        fs.delete(old["_id"])                    # removes the file record and all of its chunks
    file_id = fs.upload_from_stream(name, data, metadata={"student_id": g.user["_id"], "content_type": "application/pdf"})
    emit("resume", "%s uploaded a resume (%d KB)" % (g.user["name"], round(len(data) / 1024)))
    return jsonify(id=file_id), 201


@app.delete("/api/resume")
@api()
def delete_resume():
    if g.user["role"] != "student":
        return fail("Only students manage resumes.", 403)
    old = resume_doc(g.user["_id"])
    if not old:
        return fail("No resume to delete.", 404)
    fs.delete(old["_id"])
    return jsonify(ok=True)


@app.get("/api/admin/drives/<drive_id>/resumes.zip")
@api("admin")
def drive_resumes_zip(drive_id):
    ids = [a["student_id"] for a in db.applications.find({"drive_id": oid(drive_id)}, {"student_id": 1}).limit(500)]
    files = list(db["resumes.files"].find({"metadata.student_id": {"$in": ids}}).limit(200))
    if not files:
        return fail("None of the registered students has uploaded a resume.", 404)
    if sum(f["length"] for f in files) > 60 * 1024 * 1024:
        return fail("Too many files to zip at once.", 413)
    names = {u["_id"]: u["name"] for u in db.users.find({"_id": {"$in": ids}}, {"name": 1})}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
        for i, f in enumerate(files, 1):
            who = secure_filename(names.get(f["metadata"]["student_id"], "student")) or "student"
            z.writestr("%03d_%s.pdf" % (i, who), fs.open_download_stream(f["_id"]).read())
    buf.seek(0)
    return send_file(buf, mimetype="application/zip", as_attachment=True, download_name="resumes.zip")


# ---------------------------------------------------------------- performance lab
@app.get("/api/lab")
@api()
def lab():
    sid = scope_student()
    if sid is None:
        demo = db.users.find_one({"email": "demo@student.com"}) or db.users.find_one({"role": "student"})
        sid = demo["_id"]
    indexes = [{"name": n, "keys": ", ".join("%s %s" % (k, v) for k, v in info["key"]),
                "unique": bool(info.get("unique")), "ttl": info.get("expireAfterSeconds")}
               for n, info in db.applications.index_information().items()]
    return jsonify(documents=db.applications.estimated_document_count(), results=perf.compare_three(db, sid),
                   indexes=indexes)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.getenv("PORT", "5000")), debug=False)
