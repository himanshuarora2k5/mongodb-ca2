# Placement Tracker (CSE494 mini-project)

A multi-user placement system on MongoDB. Students track applications, rounds and deadlines, see analytics, and register for campus drives.
The placement cell (admin) sees every student, posts drives, and watches activity arrive live. Gemini turns pasted job postings into structured data and explains the numbers.
Python only: Flask + PyMongo on the back end, plain HTML/CSS/JS (Chart.js bundled, works offline) on the front end.
Needs **MongoDB 5.0 or newer** (`mongosh`, then `db.version()`).

## Run it (Windows: use `py` instead of `python`)

```
py -m pip install -r requirements.txt
copy .env.example .env          (then paste your Gemini key into .env)
py seed.py                      (2,000 students + 100,000 applications, about 30 seconds)
py server.py                    (open http://localhost:5000)
```

Check MongoDB is up first: `mongosh` should connect. Using Atlas or another port? Only change `MONGO_URI` in `.env`.

| Sign in as | Email | Password |
|---|---|---|
| Student (rich history) | demo@student.com | demo123 |
| Admin | admin@placement.com | admin123 |
| Any other student | student1@example.com ... student1999@example.com | student123 |

You can also create an account on the login page (always a student). The login page has one-click fill buttons for the two demo accounts.

## Roles (enforced on the server, not just hidden in the UI)

| | Student | Admin |
|---|---|---|
| Own dashboard, applications, reminders, profile | yes | no applications of their own |
| Edit or delete applications | only their own | read-only |
| See another student's data | never (a `student_id` in the request is ignored) | yes, any student |
| Student directory, companies, platform analytics | no (403) | yes |

Passwords are stored as PBKDF2-SHA256 hashes (never plain text). Sessions are signed cookies that expire after 12 hours.


## What makes it more than a tracker

- **Campus drives.** The admin posts a drive (company, package, CGPA cut-off, branches). The form shows live how many students match as you change the rules. Only eligible students are notified (bell icon, instantly), they register in one click, and the admin sees registrations climb. A partial unique index stops anyone registering twice.
- **Live activity stream.** Every action writes an event to a MongoDB **capped collection**. The server follows it with a **tailable cursor** (like `tail -f`) and pushes it to browsers over Server-Sent Events. The admin overview shows a live feed, a moving chart and counters. No replica set needed, so it works on a plain local MongoDB.
- **Simulate live traffic** (admin overview button): fake students apply and progress through rounds so the dashboard moves on its own. "Remove simulated data" deletes only those rows.
- **Next up panel** on the student overview: rounds coming up, applications that need a follow-up, and open drives you can register for.
- **Drag and drop** cards between columns on the Applications board to change status.
- **Resumes in GridFS.** Students upload a PDF (checked for real PDF content, 2 MB limit). MongoDB stores it as a file record in `resumes.files` plus pieces in `resumes.chunks`. A student can preview, replace or delete theirs. The admin can open any student's resume, see a resume column in the directory, and download **all registrants' resumes for a drive as one ZIP**. A unique index keeps it to one resume per student.
- **Status history (audit trail).** Every status change appends `{from, to, at, by}` to an embedded `history` array in the *same* update as the status change, so the two can never disagree. The application drawer shows it as a timeline, and the dashboard uses it to compute the average days until an offer or a rejection.
- **Command palette** (Ctrl+K): jump to any page, search your applications (students) or all students (admin), run actions.

**Two logins at once:** a browser shares one session across tabs, so open the second account in a private/incognito window.

## Files

| File | What it does | Syllabus link |
|---|---|---|
| `setup_db.py` | collections, `$jsonSchema` validators (users, companies, applications, reminders, drives, notifications), the capped `events` collection, all indexes | validation, indexing, capped collections |
| `seed.py` | admin, students, companies, applications (Decimal128, Date, ObjectId, arrays, nested docs) | BSON types |
| `pipelines.py` | funnel, `$lookup` joins, `$facet`, `$bucket`, `$setWindowFields`, `$dateDiff`, admin analytics, student directory | aggregation |
| `perf.py`, `explain_demo.py` | `explain()` before and after, covered query | indexes, optimisation |
| `validation_demo.py` | five bad inserts rejected by MongoDB | validation rules |
| `ai.py` | Gemini: job posting to JSON, analytics to advice | AI-driven features |
| `server.py` | Flask app: login, roles, JSON API (PyMongo CRUD), live stream (tailable cursor), drives, notifications | integration with application code |
| `templates/`, `static/` | login page, app shell, CSS, JavaScript | |

## Presentation demo order (about 10 minutes, two windows side by side)

Open the admin in a normal window and the student in a private window.

1. **Student window:** dashboard (every number is an aggregation), the Next up panel, then the Applications board. Drag a card to another column.
2. **Admin window:** Overview, click **Simulate live traffic**. The feed, chart and counters move by themselves. Explain: capped collection + tailable cursor.
3. **Admin:** Drives, **Post a drive**. Change the CGPA and branches and watch the eligible count update. Post it.
4. **Student:** the toast and bell light up instantly. Open Campus drives, register. **Admin:** the registration appears in the feed and the drive's progress bar grows.
5. **Student:** Profile, upload a PDF resume (show the GridFS chunks line). Open an application and show its status history. Then Add from a posting (Gemini) and Reminders (TTL).
6. **Admin:** open that student, click View resume. Open a drive, click Download resumes (ZIP). In Compass show `resumes.files` and `resumes.chunks`.
7. **Performance lab:** 100,000 documents examined, then 179, then 0 for the covered query. Run `py explain_demo.py` and show Compass > Explain Plan.
8. `py validation_demo.py`: five rejections. Then, as the student, open `http://localhost:5000/api/admin/overview`: 403.
9. Press **Ctrl+K** and search. Click **Remove simulated data** before you leave.
MODEL` in `.env` to a current Flash model from Google AI Studio.
- `$dateDiff` or `$setWindowFields` unknown: your MongoDB is older than 5.0.
- Port 5000 busy: set `PORT=5001` in `.env` and open that port instead.
