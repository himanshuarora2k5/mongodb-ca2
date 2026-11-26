"""Schema validation demo for the presentation (CO3). Run:  python validation_demo.py"""
from datetime import datetime, timezone

from bson.decimal128 import Decimal128
from pymongo.errors import WriteError

from db import get_db, validation_reasons

db = get_db()
student = db.users.find_one({"email": "demo@student.com"})
company = db.companies.find_one()
if not student or not company:
    raise SystemExit("Run  python seed.py  first.")

good = {"student_id": student["_id"], "company_id": company["_id"], "role": "SDE Intern",
        "status": "applied", "applied_on": datetime.now(timezone.utc), "package_lpa": Decimal128("12.5"),
        "rounds": [], "notes": "validation demo"}

bad_cases = [
    ("status is not in the allowed list", dict(good, status="banana")),
    ("company_id is missing", {k: v for k, v in good.items() if k != "company_id"}),
    ("package_lpa is negative", dict(good, package_lpa=Decimal128("-4"))),
    ("a round has an invalid type", dict(good, rounds=[{"type": "Coffee Chat", "date": datetime.now(timezone.utc),
                                                        "result": "pass"}])),
    ("applied_on is a string, not a date", dict(good, applied_on="yesterday")),
]

for title, doc in bad_cases:
    try:
        db.applications.insert_one(dict(doc))
        print("UNEXPECTEDLY ACCEPTED:", title)
    except WriteError as err:
        print("REJECTED (%s)" % title)
        for line in validation_reasons(err):
            print("    -", line)

res = db.applications.insert_one(dict(good))
print("\nACCEPTED: the valid document, _id =", res.inserted_id)
db.applications.delete_one({"_id": res.inserted_id})
print("(deleted it again so your data stays clean)")
