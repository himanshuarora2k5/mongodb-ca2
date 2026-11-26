"""Seeds 1 admin, 2,000 students, 300 companies and N applications (default 100,000).

Usage:  python seed.py            (100,000 applications)
        python seed.py 20000      (smaller, faster)

The data is synthetic but has planted patterns (referrals convert better, Super Dream
companies are harder, IT Services call back the most) so the aggregations show something real.
"""
import itertools
import random
import sys
import time
from datetime import datetime, timedelta, timezone

import gridfs
from bson.decimal128 import Decimal128
from werkzeug.security import generate_password_hash

from db import BRANCHES, ROUND_TYPES, SOURCES, get_db
from setup_db import create_indexes, setup

random.seed(42)
N_APPS = int(sys.argv[1]) if len(sys.argv) > 1 else 100_000
N_STUDENTS = 2000
BATCH = 5000

PREFIXES = ["Apex", "Nimbus", "Zenith", "Orion", "Vertex", "Quantum", "Helix", "Pinnacle", "Cobalt", "Ember",
            "Lumen", "Nova", "Atlas", "Borealis", "Crimson", "Delta", "Echo", "Fusion", "Granite", "Horizon"]
SUFFIXES = {  # suffix -> sector (15 suffixes x 20 prefixes = 300 unique companies)
    "Systems": "IT Services", "Infotech": "IT Services", "Labs": "Product", "Technologies": "Product",
    "Software": "Product", "Payments": "Fintech", "Capital": "Fintech", "Finserv": "Fintech",
    "Motors": "Core Engineering", "Industries": "Core Engineering", "Dynamics": "Core Engineering",
    "Advisory": "Consulting", "Consulting": "Consulting", "Retail": "E-commerce", "Commerce": "E-commerce",
}
PACKAGE_RANGE = {"Normal": (3.5, 8), "Dream": (8, 18), "Super Dream": (18, 28)}
SECTOR_PACKAGE_MULT = {"Product": 1.1, "Fintech": 1.1, "IT Services": 0.8}
P_OA = {"IT Services": 0.70, "Core Engineering": 0.50, "Consulting": 0.50,
        "Product": 0.45, "E-commerce": 0.45, "Fintech": 0.40}
TIER_MULT = {"Normal": 1.0, "Dream": 0.8, "Super Dream": 0.6}
SOURCE_BONUS = {"Referral": 0.20, "Campus": 0.10}
PASS_PROB = {"OA": 0.40, "Technical": 0.35, "HR": 0.55}
GAP_DAYS = {"OA": (4, 18), "Technical": (7, 21), "HR": (5, 14)}
ROLES = ["Software Engineer", "SDE Intern", "Backend Developer", "Data Analyst", "Cloud Engineer",
         "Full Stack Developer", "DevOps Engineer", "ML Engineer", "QA Engineer", "Associate Consultant"]
SKILLS = ["python", "java", "sql", "react", "aws", "docker", "mongodb", "dsa", "system design", "kubernetes",
          "node", "linux", "cpp", "excel"]
NOTES = ["Asked about hash maps and two pointers", "Focus on DBMS and SQL joins", "System design round was light",
         "Referral from a senior", "Aptitude heavy online test", "Questions on OOP and operating systems",
         "Discussed my cloud project in depth", "Coding round on graphs and dp", "HR asked about relocation",
         "Needs a CGPA of 7 or above", "Deadline was tight", "Cold applied through the careers page"]
FIRST = ["Aarav", "Vivaan", "Aditya", "Ishaan", "Rohan", "Kabir", "Arjun", "Neha", "Priya", "Ananya", "Isha",
         "Riya", "Sneha", "Karan", "Manav", "Tanvi", "Simran", "Harsh", "Yash", "Diya"]
LAST = ["Sharma", "Verma", "Singh", "Gupta", "Kumar", "Mehta", "Arora", "Bansal", "Chopra", "Malhotra",
        "Kapoor", "Joshi", "Nair", "Reddy", "Iyer"]


def money(x):
    return Decimal128(str(round(x, 1)))


def make_companies():
    docs = []
    for prefix, (suffix, sector) in itertools.product(PREFIXES, SUFFIXES.items()):
        tier = random.choices(["Normal", "Dream", "Super Dream"], weights=[55, 30, 15])[0]
        lo, hi = PACKAGE_RANGE[tier]
        pkg = random.uniform(lo, hi) * SECTOR_PACKAGE_MULT.get(sector, 1.0)
        docs.append({"name": "%s %s" % (prefix, suffix), "sector": sector, "tier": tier, "package_lpa": money(pkg)})
    return docs


def make_users(now):
    """1 admin + 2,000 students. Real PBKDF2 hashes are slow on purpose, so the filler students share one hash."""
    def hash_(pw):
        return generate_password_hash(pw, method="pbkdf2:sha256")

    shared = hash_("student123")
    docs = [
        {"name": "Placement Admin", "email": "admin@placement.com", "role": "admin", "password_hash": hash_("admin123"),
         "branch": "CSE", "created_at": now, "last_login": None},
        {"name": "Demo Student", "email": "demo@student.com", "role": "student", "password_hash": hash_("demo123"),
         "branch": "CSE", "cgpa": 7.6, "target_roles": ["SDE Intern", "Cloud Engineer"], "created_at": now,
         "last_login": None},
    ]
    for i in range(1, N_STUDENTS):
        name = "%s %s. %s" % (random.choice(FIRST), random.choice("ABCDEFGHJKMNPRSTV"), random.choice(LAST))
        docs.append({
            "name": name, "email": "student%d@example.com" % i, "role": "student", "password_hash": shared,
            "branch": random.choices(BRANCHES[:5], weights=[40, 20, 18, 12, 10])[0],
            "cgpa": round(random.uniform(6.0, 9.5), 2), "target_roles": random.sample(ROLES, random.randint(1, 3)),
            "created_at": now - timedelta(days=random.randint(0, 120)),
            "last_login": now - timedelta(days=random.randint(0, 30), hours=random.randint(0, 23))
            if random.random() < 0.8 else None,
        })
    return docs


def make_application(student_id, skill, company, now):
    applied_on = now - timedelta(days=int(random.triangular(1, 240, 25)), hours=random.randint(0, 23))  # busier recently
    source = random.choices(SOURCES, weights=[3, 4, 1.5, 2, 2])[0]
    p_oa = min(0.95, (P_OA[company["sector"]] * TIER_MULT[company["tier"]] + SOURCE_BONUS.get(source, 0)) * skill)
    rounds, status, t = [], "applied", applied_on
    if random.random() < p_oa:
        for rtype in ROUND_TYPES:
            t = t + timedelta(days=random.randint(*GAP_DAYS[rtype]))
            if t > now:
                rounds.append({"type": rtype, "date": t, "result": "pending"})
                status = "in_process"
                break
            passed = random.random() < min(0.95, PASS_PROB[rtype] * skill)
            rounds.append({"type": rtype, "date": t, "result": "pass" if passed else "fail"})
            if not passed:
                status = "rejected"
                break
        else:
            status = "offer" if random.random() < 0.6 else "rejected"
    elif random.random() < 0.7:
        status = "rejected"
    pkg = float(company["package_lpa"].to_decimal()) * random.uniform(0.9, 1.1)
    # audit trail, rebuilt from the story above: applied -> in_process (when the first round is scheduled) -> final answer
    history, prev = [{"to": "applied", "at": applied_on, "by": "student"}], "applied"
    if rounds:
        history.append({"from": "applied", "to": "in_process", "at": max(applied_on, rounds[0]["date"] - timedelta(days=2)), "by": "student"})
        prev = "in_process"
    if status in ("offer", "rejected"):
        decided = (rounds[-1]["date"] if rounds else applied_on + timedelta(days=random.randint(3, 25))) + timedelta(days=random.randint(1, 4))
        history.append({"from": prev, "to": status, "at": min(decided, now), "by": "student"})
    return {
        "student_id": student_id, "company_id": company["_id"], "role": random.choice(ROLES),
        "status": status, "applied_on": applied_on, "source": source, "package_lpa": money(pkg),
        "skills": random.sample(SKILLS, random.randint(2, 5)), "rounds": rounds, "notes": random.choice(NOTES),
        "history": history,
    }


def seed_drives(db, companies, now):
    """Campus drives with registrations, plus unread notifications so the bell is lit on first login."""
    pool = [c for c in companies if c["tier"] != "Normal"] or companies
    picks = random.sample(pool, 5)
    specs = [  # days from now, min CGPA, branches, status, role
        (4, 7.0, ["CSE", "IT"], "open", "SDE Intern"),
        (9, 7.5, ["CSE", "IT", "ECE"], "open", "Software Engineer"),
        (15, 6.5, ["CSE", "IT", "ECE", "EEE", "ME"], "open", "Graduate Trainee"),
        (26, 8.5, ["CSE", "IT"], "open", "Data Engineer"),
        (-6, 7.0, ["CSE", "IT", "ECE"], "closed", "Cloud Engineer"),
    ]
    demo = db.users.find_one({"email": "demo@student.com"})["_id"]
    for comp, (days, min_cgpa, branches, status, role) in zip(picks, specs):
        when = (now + timedelta(days=days)).replace(hour=10, minute=0, second=0, microsecond=0)
        drive = {"company_id": comp["_id"], "company": comp["name"], "role": role, "package_lpa": comp["package_lpa"],
                 "date": when, "register_by": when - timedelta(days=2), "min_cgpa": min_cgpa, "branches": branches,
                 "description": "On-campus drive. Online test followed by technical and HR interviews.",
                 "status": status, "created_at": now - timedelta(days=random.randint(2, 6))}
        drive_id = db.drives.insert_one(drive).inserted_id
        eligible = [u["_id"] for u in db.users.find({"role": "student", "cgpa": {"$gte": min_cgpa}, "branch": {"$in": branches}}, {"_id": 1})
                    if u["_id"] != demo]
        for sid in random.sample(eligible, min(len(eligible), random.randint(30, 140))):
            st = random.choice(["applied", "in_process", "rejected"]) if status == "closed" else "applied"
            when_applied = drive["created_at"] + timedelta(hours=random.randint(1, 48))
            hist = [{"to": "applied", "at": when_applied, "by": "student"}]
            if st != "applied":
                hist.append({"from": "applied", "to": st, "at": when_applied + timedelta(days=random.randint(2, 8)), "by": "student"})
            db.applications.insert_one({
                "student_id": sid, "company_id": comp["_id"], "role": role, "status": st,
                "applied_on": when_applied, "source": "Campus",
                "package_lpa": comp["package_lpa"], "skills": [], "rounds": [], "notes": "Campus drive registration",
                "drive_id": drive_id, "history": hist})
        if status == "open" and min_cgpa <= 7.6:      # the demo student (CGPA 7.6, CSE) is eligible, not yet registered
            db.notifications.insert_one({"user_id": demo, "type": "drive", "title": "New drive: %s" % comp["name"],
                                         "body": "%s, %s LPA, on %s" % (role, comp["package_lpa"], when.strftime("%d %b")),
                                         "drive_id": drive_id, "created_at": now - timedelta(hours=random.randint(2, 40)), "read": False})
    print("Seeded 5 campus drives with registrations")


def make_pdf(title, lines):
    """Smallest valid one-page PDF, built by hand so seeding needs no extra libraries."""
    def esc(t):
        return t.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    text = "BT /F1 22 Tf 72 730 Td (%s) Tj ET\n" % esc(title)
    y = 696
    for ln in lines:
        text += "BT /F1 12 Tf 72 %d Td (%s) Tj ET\n" % (y, esc(ln))
        y -= 22
    stream = text.encode("latin-1", "replace")
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 4 0 R >> >> >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"endstream"]
    out, offsets = b"%PDF-1.4\n", []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for off in offsets:
        out += b"%010d 00000 n \n" % off
    return out + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)


def seed_resumes(db, now):
    """Store small PDFs in GridFS (bucket 'resumes') for the demo student and a spread of students who joined drives."""
    bucket = gridfs.GridFSBucket(db, bucket_name="resumes", chunk_size_bytes=128 * 1024)
    registered = db.applications.distinct("student_id", {"drive_id": {"$exists": True}})
    demo = db.users.find_one({"email": "demo@student.com"})["_id"]
    chosen = {demo} | set(random.sample(registered, min(len(registered), 140)))
    for u in db.users.find({"_id": {"$in": list(chosen)}}):
        lines = ["%s  |  %s  |  CGPA %s" % (u["email"], u.get("branch", "-"), u.get("cgpa", "-")), "",
                 "Target roles: " + ", ".join(u.get("target_roles", []) or ["Software Engineer"]),
                 "Skills: " + ", ".join(random.sample(SKILLS, 5)), "",
                 "Projects", "  - Placement Tracker (Flask, PyMongo, MongoDB)", "  - Campus event portal", "",
                 "Education", "  B.Tech, Lovely Professional University, expected 2027"]
        bucket.upload_from_stream("%s_resume.pdf" % u["name"].replace(" ", "_").replace(".", ""), make_pdf(u["name"], lines),
                                  metadata={"student_id": u["_id"], "content_type": "application/pdf", "uploaded_at": now})
    print("Stored %d resumes in GridFS" % len(chosen))


def main():
    db = get_db()
    now = datetime.now(timezone.utc)
    print("Resetting collections (indexes are built after loading, which is much faster)...")
    setup(db, reset=True, indexes=False)

    db.companies.insert_many(make_companies())
    db.users.insert_many(make_users(now))
    companies = list(db.companies.find())
    students = list(db.users.find({"role": "student"}, {"_id": 1, "cgpa": 1}))
    # per-student strength (not stored): higher CGPA means better odds, plus noise, so the admin charts show a trend
    popularity = list(itertools.accumulate(1.0 / (i + 6) ** 0.75 for i in range(len(companies))))
    random.shuffle(companies)
    skill = {s["_id"]: max(0.6, min(1.5, 0.65 + (s["cgpa"] - 6) * 0.22 + random.uniform(-0.15, 0.15))) for s in students}
    print("Inserted %d companies, %d students + 1 admin. Loading %d applications..." % (len(companies), len(students), N_APPS))

    start, batch = time.time(), []
    demo_id = db.users.find_one({"email": "demo@student.com"})["_id"]
    for i in range(N_APPS):
        # the demo account gets a richer history (first 180 applications); everyone else shares the rest
        s_id = demo_id if i < 180 else students[i % len(students)]["_id"]
        batch.append(make_application(s_id, skill[s_id], random.choices(companies, cum_weights=popularity)[0], now))
        if len(batch) == BATCH:
            db.applications.insert_many(batch, ordered=False)
            batch = []
            print("  %d / %d" % (i + 1, N_APPS), end="\r")
    if batch:
        db.applications.insert_many(batch, ordered=False)
    print("\nLoaded in %.1f s. Adding campus drives..." % (time.time() - start))
    seed_drives(db, companies, now)
    seed_resumes(db, now)
    print("Building indexes...")
    create_indexes(db)
    print("Done. applications:", db.applications.estimated_document_count())
    print("\nLogins:  admin@placement.com / admin123   |   demo@student.com / demo123   |   any studentN@example.com / student123")


if __name__ == "__main__":
    main()
