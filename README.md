# Study Planner

A web application that helps university students organize their study work. A student groups work into **subjects** (courses) and tracks the **tasks** of each subject with a due date and a status.

Built with Django and PostgreSQL as a Software Engineering course project.

## Project Documentation

| Deliverable | Link |
|---|---|
| Requirements (roles, user stories, acceptance criteria, NFRs, MoSCoW, MVP) | [docs/requirements.md](docs/requirements.md) |
| Backlog (one GitHub Issue per user story and NFR) | [Issues](https://github.com/Omar-Mokhles/software_engineering/issues) |
| Project board (Backlog, To Do, In Progress, Review, Done) | [Study Planner Board](https://github.com/users/Omar-Mokhles/projects/1) |
| Designs: Use Case, Class, Sequence and State diagrams (PlantUML) | [docs/design](docs/design/README.md) |
| UI/UX: wireframes and mockups | [Figma](https://www.figma.com/design/suiieemkPxgXjim7SlsBFo/Untitled?node-id=0-1&t=6B4VYXZhDQUdVbJI-1) |
| Concept, target audience and tech stack | [CONCEPT_AND_TOOLS.md](CONCEPT_AND_TOOLS.md) |

## Tech Stack

Python, Django, PostgreSQL, HTML/CSS (Django templates), Git and GitHub, PlantUML, Figma. Details in [CONCEPT_AND_TOOLS.md](CONCEPT_AND_TOOLS.md).

## Run Locally

### Requirements

- Python 3.12 or newer
- PostgreSQL 14 or newer, running on your machine
- Git

### 1. Get the code and a virtual environment

Create the virtual environment yourself. It is not part of the repository.

```bash
git clone https://github.com/Omar-Mokhles/software_engineering.git
cd software_engineering

python -m venv .venv
# Windows (PowerShell):
.venv\Scripts\Activate.ps1
# macOS / Linux:
source .venv/bin/activate

python -m pip install -r requirements.txt
```

On Windows, if PowerShell blocks the activation script, run
`Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned` first.

### 2. Create the database

In pgAdmin or `psql`, create an empty database:

```sql
CREATE DATABASE study_planner;
```

### 3. Configure the environment

Copy `.env.example` to `.env` (in the same folder as `manage.py`) and fill in the values:

| Variable | Required | Meaning |
|---|---|---|
| `DJANGO_SECRET_KEY` | yes | A long random string. The command to generate one is inside `.env.example`. |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | yes | Your local PostgreSQL database and account. |
| `DB_HOST`, `DB_PORT` | no | Default to `localhost` and `5432`. |
| `GEMINI_API_KEY` | no | Enables the study assistant. Get a free key from [Google AI Studio](https://aistudio.google.com). Without it, everything else still works. |
| `ASSISTANT_MODEL` | no | Gemini model name. Default: `gemini-2.5-flash`. |
| `ASSISTANT_DAILY_LIMIT` | no | Assistant requests per user per day. Default: `20`. |

The `.env` file is private to each developer and is never committed.

### 4. Create the tables and start the server

```bash
python manage.py migrate
python manage.py runserver
```

Open http://127.0.0.1:8000/ and create an account from the sign-up page.

### Run the tests

```bash
python manage.py test
```

### Troubleshooting

| Message | Cause and fix |
|---|---|
| `KeyError: 'DJANGO_SECRET_KEY'` (or `DB_NAME`) | The `.env` file is missing or is not next to `manage.py`. |
| `connection refused` or `password authentication failed` | PostgreSQL is not running, or the `DB_*` values do not match your database. |
| `database "study_planner" does not exist` | Create it first (step 2), or change `DB_NAME`. |
| `Fatal error in launcher` when running `pip` | The virtual environment was copied from another machine. Delete it and create a new one (step 1). |
| The study assistant says it needs a key | Set `GEMINI_API_KEY` in `.env` and restart the server. |
