"""Creates collections with $jsonSchema validators and all indexes.

Usage:  python setup_db.py            (create anything missing, keep data)
        python setup_db.py --reset    (drop everything and recreate)
"""
import sys
from datetime import datetime, timezone

from db import (BRANCHES, ROLES, ROUND_RESULTS, ROUND_TYPES, SECTORS, SOURCES, STATUSES, TIERS, get_db)

USER_SCHEMA = {"$jsonSchema": {
    "bsonType": "object",
    "required": ["name", "email", "role", "password_hash", "created_at"],
    "properties": {
        "name": {"bsonType": "string", "minLength": 2},
        "email": {"bsonType": "string", "pattern": "^.+@.+\\..+$"},
        "role": {"enum": ROLES},
        "password_hash": {"bsonType": "string"},
        "branch": {"enum": BRANCHES},
        "cgpa": {"bsonType": ["double", "int"], "minimum": 0, "maximum": 10},
        "target_roles": {"bsonType": "array", "items": {"bsonType": "string"}},
        "created_at": {"bsonType": "date"},
        "last_login": {"bsonType": ["date", "null"]},
    },
}}

COMPANY_SCHEMA = {"$jsonSchema": {
    "bsonType": "object",
    "required": ["name", "sector", "tier"],
    "properties": {
        "name": {"bsonType": "string", "minLength": 2},
        "sector": {"enum": SECTORS},
        "tier": {"enum": TIERS},
        "package_lpa": {"bsonType": ["decimal", "null"], "minimum": 0},
    },
}}

APPLICATION_SCHEMA = {"$jsonSchema": {
    "bsonType": "object",
    "required": ["student_id", "company_id", "role", "status", "applied_on"],
    "properties": {
        "student_id": {"bsonType": "objectId"},
        "company_id": {"bsonType": "objectId"},
        "role": {"bsonType": "string", "minLength": 2},
        "status": {"enum": STATUSES},
        "applied_on": {"bsonType": "date"},
        "deadline": {"bsonType": ["date", "null"]},
        "source": {"enum": SOURCES},
        "package_lpa": {"bsonType": ["decimal", "null"], "minimum": 0},
        "skills": {"bsonType": "array", "items": {"bsonType": "string"}},
        "notes": {"bsonType": "string"},
        "extras": {"bsonType": "object"},   # flexible, schema-less corner for whatever a JD contains
        "drive_id": {"bsonType": "objectId"},   # set when the application came from a campus drive
        "history": {                             # audit trail: one entry per status change, written with the change itself
            "bsonType": "array",
            "items": {
                "bsonType": "object",
                "required": ["to", "at"],
                "properties": {
                    "from": {"enum": STATUSES + [None]},
                    "to": {"enum": STATUSES},
                    "at": {"bsonType": "date"},
                    "by": {"bsonType": "string"},
                },
            },
        },
        "simulated": {"bsonType": "bool"},      # rows made by the live-traffic demo (removable)
        "rounds": {
            "bsonType": "array",
            "items": {
                "bsonType": "object",
                "required": ["type", "date", "result"],
                "properties": {
                    "type": {"enum": ROUND_TYPES},
                    "date": {"bsonType": "date"},
                    "result": {"enum": ROUND_RESULTS},
                    "notes": {"bsonType": "string"},
                },
            },
        },
    },
}}

REMINDER_SCHEMA = {"$jsonSchema": {
    "bsonType": "object",
    "required": ["student_id", "message", "expireAt"],
    "properties": {
        "student_id": {"bsonType": "objectId"},
        "application_id": {"bsonType": ["objectId", "null"]},
        "message": {"bsonType": "string"},
        "expireAt": {"bsonType": "date"},
    },
}}

DRIVE_SCHEMA = {"$jsonSchema": {
    "bsonType": "object",
    "required": ["company_id", "company", "role", "date", "min_cgpa", "branches", "status", "created_at"],
    "properties": {
        "company_id": {"bsonType": "objectId"},
        "company": {"bsonType": "string", "minLength": 2},
        "role": {"bsonType": "string", "minLength": 2},
        "package_lpa": {"bsonType": ["decimal", "null"], "minimum": 0},
        "date": {"bsonType": "date"},
        "register_by": {"bsonType": ["date", "null"]},
        "min_cgpa": {"bsonType": ["double", "int"], "minimum": 0, "maximum": 10},
        "branches": {"bsonType": "array", "minItems": 1, "items": {"enum": BRANCHES}},
        "description": {"bsonType": "string"},
        "status": {"enum": ["open", "closed"]},
        "created_at": {"bsonType": "date"},
    },
}}

NOTIFICATION_SCHEMA = {"$jsonSchema": {
    "bsonType": "object",
    "required": ["user_id", "type", "title", "created_at", "read"],
    "properties": {
        "user_id": {"bsonType": "objectId"},
        "type": {"enum": ["drive", "system"]},
        "title": {"bsonType": "string"},
        "body": {"bsonType": "string"},
        "drive_id": {"bsonType": ["objectId", "null"]},
        "created_at": {"bsonType": "date"},
        "read": {"bsonType": "bool"},
    },
}}

VALIDATORS = {
    "users": USER_SCHEMA,
    "companies": COMPANY_SCHEMA,
    "applications": APPLICATION_SCHEMA,
    "reminders": REMINDER_SCHEMA,
    "drives": DRIVE_SCHEMA,
    "notifications": NOTIFICATION_SCHEMA,
}


def create_indexes(db):
    db.users.create_index("email", unique=True, name="uniq_email")
    db.users.create_index([("role", 1), ("branch", 1), ("cgpa", -1)], name="role_branch_cgpa")
    db.companies.create_index("name", unique=True, name="uniq_company_name")
    apps = db.applications
    # Compound: equality fields first (student_id, status), then the sort field (applied_on)  -> ESR rule
    apps.create_index([("student_id", 1), ("status", 1), ("applied_on", -1)], name="student_status_date")
    apps.create_index("company_id", name="company")
    apps.create_index([("role", "text"), ("notes", "text"), ("skills", "text")], name="text_search")
    # TTL: MongoDB deletes a reminder by itself once expireAt has passed (checked about every 60 s)
    db.reminders.create_index("expireAt", expireAfterSeconds=0, name="ttl_expire")
    # Partial UNIQUE index: only documents that HAVE a drive_id are indexed, and one student can register once per drive
    apps.create_index([("drive_id", 1), ("student_id", 1)], unique=True, name="drive_once_per_student",
                      partialFilterExpression={"drive_id": {"$exists": True}})
    apps.create_index("simulated", name="simulated_only", partialFilterExpression={"simulated": True})
    db.drives.create_index([("status", 1), ("date", 1)], name="status_date")
    db.notifications.create_index([("user_id", 1), ("read", 1), ("created_at", -1)], name="user_unread")
    db.notifications.create_index("created_at", expireAfterSeconds=30 * 86400, name="ttl_30_days")
    # GridFS: one resume per student, enforced by the database (the app also deletes the old file first)
    db["resumes.files"].create_index("metadata.student_id", unique=True, name="one_resume_per_student")


def setup(db, reset=False, indexes=True):
    if reset:
        for name in list(VALIDATORS) + ["students", "events", "resumes.files", "resumes.chunks"]:   # "students" = the old pre-login collection
            db.drop_collection(name)
    existing = db.list_collection_names()
    for name, validator in VALIDATORS.items():
        opts = dict(validator=validator, validationLevel="strict", validationAction="error")
        if name in existing:
            db.command("collMod", name, **opts)
        else:
            db.create_collection(name, **opts)
    if "events" not in db.list_collection_names():
        # CAPPED collection: fixed size, oldest events fall off, insertion order is kept. A tailable cursor on it
        # works like `tail -f`, which is how the live feed is streamed (no replica set needed).
        db.create_collection("events", capped=True, size=2_000_000, max=3000)
        db.events.insert_one({"kind": "system", "audience": "admin", "text": "Event stream started", "ts": datetime.now(timezone.utc)})
    if indexes:
        create_indexes(db)


if __name__ == "__main__":
    database = get_db()
    setup(database, reset="--reset" in sys.argv)
    print("Collections:", sorted(database.list_collection_names()))
    for coll in VALIDATORS:
        print(coll, "indexes:", sorted(database[coll].index_information().keys()))
