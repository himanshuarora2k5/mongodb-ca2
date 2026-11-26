"""Shared config, constants and helpers used by every other file."""
import os

from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv()

MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
DB_NAME = os.getenv("DB_NAME", "placement_tracker")

STATUSES = ["applied", "in_process", "offer", "rejected"]
ROUND_TYPES = ["OA", "Technical", "HR"]
ROUND_RESULTS = ["pass", "fail", "pending"]
SOURCES = ["Campus", "LinkedIn", "Referral", "Company Site", "Off-campus Portal"]
SECTORS = ["IT Services", "Product", "Fintech", "Core Engineering", "Consulting", "E-commerce", "Other"]
TIERS = ["Normal", "Dream", "Super Dream"]
ROLES = ["student", "admin"]
BRANCHES = ["CSE", "IT", "ECE", "EEE", "ME", "Other"]


def get_db():
    """Connect and fail fast (5 s) with a readable error if mongod is not running."""
    client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000)
    client.admin.command("ping")
    return client[DB_NAME]


def validation_reasons(err):
    """Turn MongoDB's nested 'Document failed validation' details into short readable lines."""
    details = ((getattr(err, "details", None) or {}).get("errInfo") or {}).get("details") or {}
    return _rules(details.get("schemaRulesNotSatisfied", [])) or [str(err)]


def _rules(rules):
    out = []
    for rule in rules:
        op = rule.get("operatorName")
        if op == "required":
            out.append("missing required field(s): " + ", ".join(rule.get("missingProperties", [])))
        elif op == "properties":
            for prop in rule.get("propertiesNotSatisfied", []):
                inner = "; ".join(_rules(prop.get("details", []))) or "invalid value"
                out.append("%s: %s" % (prop.get("propertyName"), inner))
        elif op == "items":
            inner = "; ".join(_rules(rule.get("details", []))) or "invalid item"
            out.append("round #%s: %s" % (rule.get("itemIndex"), inner))
        elif op == "enum":
            allowed = (rule.get("specifiedAs") or {}).get("enum", [])
            out.append("%r is not one of %s" % (rule.get("consideredValue"), allowed))
        elif op in ("minimum", "maximum"):
            out.append("%s is outside the allowed %s" % (rule.get("consideredValue"), op))
        else:
            out.append("%s (%s, got %r)" % (rule.get("reason", "rule failed"), op, rule.get("consideredValue")))
    return out
