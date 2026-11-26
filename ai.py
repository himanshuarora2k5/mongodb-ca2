"""Gemini helpers: (1) turn a pasted job description into a structured document, (2) explain the analytics."""
import json
import os
import re
from datetime import datetime, timezone

from dotenv import load_dotenv

from db import SECTORS

load_dotenv()
MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")


def _generate(prompt, as_json=False):
    key = os.getenv("GEMINI_API_KEY")
    if not key or key.startswith("paste_"):
        raise RuntimeError("GEMINI_API_KEY is missing. Put your key in the .env file and restart the app.")
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=key)
    config = types.GenerateContentConfig(response_mime_type="application/json") if as_json else None
    return client.models.generate_content(model=MODEL, contents=prompt, config=config).text


EXTRACT_PROMPT = """Extract structured data from this job posting. Reply with ONE JSON object and nothing else.
Keys:
  "company": string,
  "role": string,
  "sector": one of %s,
  "package_lpa": number in lakhs per annum, or null if not stated (for internships leave null and put the stipend in extras),
  "deadline": "YYYY-MM-DD" or null,
  "skills": array of up to 8 lowercase skill keywords,
  "extras": object with any other useful facts as short strings (location, work_mode, eligibility, stipend, bond, ...)
Never invent values that are not in the text.

JOB POSTING:
"""


def _parse_json(text):
    text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.MULTILINE).strip()
    return json.loads(text)


def normalise_job(data):
    """Clean whatever the model returned into values that will pass the MongoDB validator."""
    def num(v):
        try:
            return float(v) if v is not None else None
        except (TypeError, ValueError):
            return None

    deadline = None
    if data.get("deadline"):
        try:
            deadline = datetime.strptime(str(data["deadline"])[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError:
            deadline = None
    sector = data.get("sector") if data.get("sector") in SECTORS else "Other"
    extras = data.get("extras") if isinstance(data.get("extras"), dict) else {}
    return {
        "company": str(data.get("company") or "").strip(),
        "role": str(data.get("role") or "").strip(),
        "sector": sector,
        "package_lpa": num(data.get("package_lpa")),
        "deadline": deadline,
        "skills": [str(s).strip().lower() for s in (data.get("skills") or []) if str(s).strip()][:8],
        "extras": {str(k): str(v) for k, v in extras.items() if v not in (None, "")},
    }


def extract_job(jd_text):
    return normalise_job(_parse_json(_generate(EXTRACT_PROMPT + jd_text[:8000], as_json=True)))


INSIGHT_PROMPT = """You are a blunt but fair placement mentor. Below are MongoDB aggregation results from a student's
application tracker (JSON). Write 4 short bullet insights that quote the actual numbers, then 2 concrete actions
for this week. Use only the data given. Do not invent facts. Keep it under 170 words.

DATA:
"""


def generate_insights(stats):
    return _generate(INSIGHT_PROMPT + json.dumps(stats, default=str))
