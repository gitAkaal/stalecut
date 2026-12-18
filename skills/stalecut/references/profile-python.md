# Profile: Python (scripts, Django, FastAPI, Flask)

Adds to `core.md`.

## Limits
- Type hints on every public function; no bare `except:`; no mutable default arguments.
- One settings/config source; no second config loader beside the first.

## Unused code also means
Unused modules, functions, classes, imports, `requirements`/`pyproject` dependencies, Django apps, URL patterns, templates, management commands, migrations-only models, and settings keys.

## Security (OWASP ASVS / Top 10)
- No `eval`, `exec`, `pickle`/`marshal` or `yaml.load` (use `yaml.safe_load`) on outside data; Jinja2 with autoescape on; `tempfile` for temporary files; no MD5/SHA1 for security.
- `subprocess` with a list of arguments and no `shell=True` on outside input.
- Parameterised SQL or the ORM; no f-string or `%` queries; no `.raw()`/`.extra()` with user input.
- `requests`/`httpx` with `verify` left on and a timeout set.
- Secrets from the environment or a secret manager, never in `settings.py`; `DEBUG=False` and `ALLOWED_HOSTS` set for production.
- `secrets` module for tokens, never `random`.
- `pip-audit` (or equivalent) clean for high/critical.

## Hidden references (clean-up)
`pyproject.toml` entry points and scripts, Django `INSTALLED_APPS`, `urls.py`, signals and string paths in settings (`"app.module.Class"`), Celery task names, `getattr`/`importlib` by name, `__all__`, pytest fixtures and `conftest.py`, plugin registries, pickled data that names classes, migrations that reference models.

## Tools (reviewer uses their output when the project has them)
- vulture for dead code (its high-confidence findings feed the **certain** level; check the rest by hand).
- ruff with `C901` (mccabe) at 10, pylint rules `PLR0912` (too many branches) and `PLR0913` (too many arguments, max 5), and `S` (bandit security) on.
- complexipy for cognitive complexity at 15; it also penalises nesting.
- mypy or pyright in strict mode on new code. Look up current versions.

## If the reference map is available
The map's Python rules cover entry files, `INSTALLED_APPS` and settings strings, `urls.py` strings, `setup.py`/`setup.cfg`/`pyproject.toml` entry points, decorators, `__all__`, `getattr`/`importlib` by name, test files and fixtures, and template members. Wildcard imports and `import a.b` chains are not bound, so those names are **ask**. Pass vulture's output with `--reports`.
