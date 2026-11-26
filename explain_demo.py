"""Index before/after demo for the presentation (CO4).

Run:  python explain_demo.py
Screenshot the output, and also open Compass > applications > Explain Plan for the visual version.
Read the plan left to right: the first stage feeds the next one.
"""
from datetime import datetime, timezone

from db import get_db
from perf import explain_find
from setup_db import create_indexes

db = get_db()
student = db.users.find_one({"email": "demo@student.com"})
if not student:
    raise SystemExit("Run  python seed.py  first.")
sid = student["_id"]
filt, sort = {"student_id": sid, "status": "rejected"}, {"applied_on": -1}
covered = {"_id": 0, "student_id": 1, "status": 1, "applied_on": 1}


def show(title, r):
    print("\n== %s ==" % title)
    for k in ("plan", "index_used", "docs_returned", "keys_examined", "docs_examined", "time_ms"):
        print("  %-14s %s" % (k, r[k]))


print("applications in collection:", db.applications.estimated_document_count())
print("Query: find({student_id, status:'rejected'}).sort({applied_on:-1})")

try:
    db.applications.drop_index("student_status_date")
    print("\n(Dropped the compound index to show the BEFORE picture)")
except Exception:
    pass
show("BEFORE: no compound index", explain_find(db, filt, sort))

db.applications.create_index([("student_id", 1), ("status", 1), ("applied_on", -1)], name="student_status_date")
print("\n(Created index {student_id:1, status:1, applied_on:-1})")
show("AFTER: compound index", explain_find(db, filt, sort))
show("AFTER: covered query (projection only uses indexed fields, _id excluded)",
     explain_find(db, filt, sort, covered))

create_indexes(db)  # make sure everything is back in place
print("\nWhy it works: equality fields (student_id, status) first, sort field (applied_on) last, so MongoDB")
print("reads the index in order. No documents are scanned and no in-memory SORT stage is needed.")
