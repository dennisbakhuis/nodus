"""Operator CLI for one-shot tasks that used to run inside the FastAPI lifespan.

The lifespan should not be doing seed imports, backfills, or destructive DB
rebuilds — those are operator actions, not boot-time concerns. This module
exposes them as explicit subcommands so they only run when invoked.

Usage
-----
``uv run python -m app.cli <command> [args]``

Commands
--------
``db init``
    Create all SQLModel tables if missing. Idempotent. Safe to run on a live
    database.
``db migrate``
    Bring the schema to the latest Alembic revision (``alembic upgrade head``).
    A database created before Alembic was adopted is stamped at the baseline
    revision first. Run on deploy, before traffic is switched to the release.
``db reset --confirm``
    Drop every table and recreate empty schema in place. The DB file (or
    backing Postgres database) is kept; only its contents are destroyed.
    Refuses to run without ``--confirm``. Use only on local development
    databases. The in-place truncate is deliberate: any backend process
    still running against the same SQLite file picks up the rebuilt
    schema immediately, which would not happen if the file were unlinked.
``seed [--settings] [--users] [--movements] [--all]``
    Run one or more seed steps. ``--users`` is refused outside ``NODUS_ENV in
    {dev, test}`` to keep the demo-password accounts out of production.
``backfill [--hero-images] [--person-profiles] [--all]``
    Run one or more backfill steps. Idempotent. ``--person-profiles`` gives every
    account that lacks one a linked People profile (local, Entra, or restored).
``dedup-people [--apply]``
    Merge accounts whose linked People profile duplicates an account-less same-name
    record (e.g. a restored backup). Dry-run by default; ``--apply`` performs them.
``create-admin --username <name> [--first-name <fn>] [--last-name <ln>] [--force]``
    Create a local admin user, prompting for the password via ``getpass``.
    Refuses to clobber an existing user unless ``--force`` is passed. Use this
    as the first-deploy bootstrap step (e.g. via ``az containerapp exec``).
    ``--force`` is a recovery: it also turns MFA off, ends the account's
    sessions and revokes its API keys.
``entra-sync``
    Ask Microsoft Graph which Entra-linked accounts were deleted or disabled,
    suspend their sessions and API keys, and restore those whose access returned.
``restore --backup-path <path> [--mode fresh|addon] [--password <pw>] [--resolutions <json>]``
    Restore a Nodus backup (zip or encrypted envelope) from disk. Reuses the
    same code path as ``POST /api/admin/backup/restore`` — runs against the
    DB the CLI is configured for. ``--mode fresh`` truncates every table
    first; ``--mode addon`` (default) merges per the conflict resolutions.
``method validate <file>``
    Check a method file and print its issues. Exit code 1 when it has errors.
``method import <file> [--publish]``
    Store a method file as the draft of its method (created when new);
    ``--publish`` publishes it at once when it has no errors.
``method export <key> [--version N] [--out <file>]``
    Write a version (default: the published one, else the newest) as a method
    file to ``--out`` or standard output.
``method list``
    List the methods with their published and draft version numbers.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
from collections.abc import Iterable
from typing import TYPE_CHECKING

from sqlmodel import Session

from app import config

if TYPE_CHECKING:
    from app.schemas.method import MethodDefinition
    from app.services.method_validation import Issue

logger = logging.getLogger("app.cli")


def _setup_logging() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )


def _env_dev_or_test() -> bool:
    return config.env_allows_demo_seeding()


def _cmd_db_init(_args: argparse.Namespace) -> int:
    from app.db import create_db_and_tables

    create_db_and_tables()
    logger.info("Database schema present (created if missing).")
    return 0


def _cmd_db_migrate(_args: argparse.Namespace) -> int:
    from app import migrations
    from app.db import V2_SENTINEL_TABLE, application_tables, engine, migrate_schema

    present = application_tables(engine)
    if present and V2_SENTINEL_TABLE not in present:
        logger.error(
            "Database at %s predates the v2 schema (no '%s' table). Run `db init` with "
            "NODUS_RESET_DB=1 or `db reset --confirm` instead.",
            _db_path(),
            V2_SENTINEL_TABLE,
        )
        return 2
    before = migrations.current_revision(engine)
    migrate_schema(engine)
    after = migrations.current_revision(engine)
    logger.info("Database at %s migrated: %s -> %s.", _db_path(), before or "none", after)
    return 0


def _cmd_db_reset(args: argparse.Namespace) -> int:
    if not args.confirm:
        logger.error(
            "Refusing to delete the database without --confirm. "
            "This permanently destroys all data at %s.",
            _db_path(),
        )
        return 2
    from sqlalchemy import text
    from sqlmodel import SQLModel

    import app.models  # noqa: F401 — register every SQLModel table on metadata
    from app.db import DB_FILE, IS_SQLITE, _ensure_person_profiles, engine, migrate_schema

    SQLModel.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.execute(text("DROP TABLE IF EXISTS alembic_version"))
    migrate_schema(engine)
    if IS_SQLITE and DB_FILE and os.path.exists(DB_FILE):
        logger.warning("Truncated database at: %s", DB_FILE)
    _ensure_person_profiles(engine)
    logger.info("Recreated empty schema.")
    return 0


def _cmd_seed(args: argparse.Namespace) -> int:
    from app.db import engine
    from app.main import seed_demo_users, seed_settings
    from app.seed.importer import seed_demo_movements

    targets = _resolve_seed_targets(args)
    if not targets:
        logger.error(
            "No seed targets selected. Pass at least one of "
            "--settings, --users, --movements, --all."
        )
        return 2

    if "users" in targets and not _env_dev_or_test():
        logger.error(
            "Refusing to seed demo users — NODUS_ENV must be 'dev' or 'test' "
            "(currently %r). Demo accounts are seeded with a known password and "
            "must not be created in production.",
            config.env_label(),
        )
        return 2

    with Session(engine) as session:
        if "settings" in targets:
            seed_settings(session)
            logger.info("Seeded default settings.")
        if "users" in targets:
            seed_demo_users(session)
            logger.warning("Seeded demo users with the well-known demo password.")
        if "movements" in targets:
            seed_demo_movements(session)
            logger.info("Seeded demo movements.")
    return 0


def _cmd_create_admin(args: argparse.Namespace) -> int:
    import getpass

    from app.db import engine
    from app.models.user import UserRole
    from app.scripts.create_user import create_or_update_user

    password = getpass.getpass("Password: ")
    if not password:
        logger.error("Password must not be empty.")
        return 2
    if password != getpass.getpass("Confirm password: "):
        logger.error("Passwords do not match.")
        return 2

    try:
        user = create_or_update_user(
            engine=engine,
            username=args.username,
            first_name=args.first_name,
            last_name=args.last_name,
            role=UserRole.Admin,
            password=password,
            force=args.force,
        )
    except SystemExit as exc:
        return int(exc.code or 2)

    logger.info("Created admin user %r at %s.", user.username, _db_path())
    return 0


def _cmd_entra_sync(args: argparse.Namespace) -> int:
    del args
    from sqlmodel import Session

    from app import config
    from app.auth_entra import EntraConfigError
    from app.db import engine
    from app.services.entra_access import sync_entra_access

    if not config.auth_entra_enabled():
        logger.error("Entra is not enabled (NODUS_AUTH_ENTRA_ENABLED).")
        return 2
    try:
        with Session(engine) as session:
            result = sync_entra_access(session)
    except EntraConfigError as exc:
        logger.error("%s", exc)
        return 2
    logger.info(
        "Checked %d Entra accounts: %d suspended, %d restored, %d without an answer.",
        result.checked,
        len(result.suspended),
        len(result.restored),
        result.unknown,
    )
    return 0


def _cmd_restore(args: argparse.Namespace) -> int:
    import json

    from app.db import engine
    from app.services.backup_service import (
        BackupAuthError,
        BackupFormatError,
        restore_backup,
    )

    backup_path = args.backup_path
    if not os.path.isfile(backup_path):
        logger.error("Backup file does not exist: %s", backup_path)
        return 2

    resolutions: dict[str, str] = {}
    if args.resolutions:
        try:
            parsed = json.loads(args.resolutions)
        except json.JSONDecodeError as exc:
            logger.error("Invalid --resolutions JSON: %s", exc)
            return 2
        if not isinstance(parsed, dict):
            logger.error("--resolutions must be a JSON object")
            return 2
        resolutions = {str(k): str(v) for k, v in parsed.items()}

    with open(backup_path, "rb") as fh:
        payload = fh.read()

    with Session(engine) as session:
        try:
            counts = restore_backup(
                session,
                payload,
                password=args.password or None,
                mode=args.mode,
                resolutions=resolutions,
            )
        except BackupAuthError as exc:
            logger.error("Backup decryption failed: %s", exc)
            return 2
        except BackupFormatError as exc:
            logger.error("Backup format error: %s", exc)
            return 2

    logger.info(
        "Restore complete (mode=%s): %d inserted, %d skipped, %d overwritten at %s",
        args.mode,
        counts.get("inserted", 0),
        counts.get("skipped", 0),
        counts.get("overwritten", 0),
        _db_path(),
    )
    return 0


def _cmd_backfill(args: argparse.Namespace) -> int:
    from app.db import engine
    from app.seed.importer import relink_hero_images
    from app.services.persons import backfill_person_profiles

    targets = _resolve_backfill_targets(args)
    if not targets:
        logger.error(
            "No backfill targets selected. Pass --hero-images, --person-profiles, or --all."
        )
        return 2

    with Session(engine) as session:
        if "hero-images" in targets:
            relink_hero_images(session)
            logger.info("Relinked hero images.")
        if "person-profiles" in targets:
            created = backfill_person_profiles(session)
            logger.info("Backfilled People profiles: created %d.", created)
    return 0


def _cmd_dedup_people(args: argparse.Namespace) -> int:
    from app.db import engine
    from app.services.persons import dedup_person_profiles

    with Session(engine) as session:
        planned = dedup_person_profiles(session, apply=args.apply)

    if not planned:
        logger.info("No duplicate People profiles found.")
        return 0
    verb = "Merged" if args.apply else "Would merge"
    for row in planned:
        logger.info(
            "%s '%s' (account %s): source %s -> target %s",
            verb,
            row["full_name"],
            row["username"],
            row["source"],
            row["target"],
        )
    logger.info(
        "%s %d duplicate(s)%s.",
        verb,
        len(planned),
        "" if args.apply else " — re-run with --apply to perform the merges",
    )
    return 0


def _print_issues(issues: Iterable[Issue]) -> None:
    for issue in issues:
        print(f"{issue.severity:<7} {issue.path or '-'}: {issue.message}")


def _read_method_file(path: str) -> MethodDefinition | None:
    """Parse a method file; prints the schema problems and returns None when it does not parse."""
    from app.services.methods import MethodSchemaError, parse_document

    try:
        with open(path, "rb") as fh:
            return parse_document(fh.read())
    except OSError as exc:
        print(f"Cannot read {path}: {exc}", file=sys.stderr)
    except MethodSchemaError as exc:
        for problem in exc.problems:
            print(f"error   {problem.path or '-'}: {problem.message}")
    return None


def _cmd_method_validate(args: argparse.Namespace) -> int:
    from app.services.method_validation import has_errors, validate_definition

    definition = _read_method_file(args.file)
    if definition is None:
        return 1
    issues = validate_definition(definition)
    _print_issues(issues)
    errors = sum(1 for issue in issues if issue.severity == "error")
    print(f"{definition.meta.key}: {errors} error(s), {len(issues) - errors} warning(s)")
    return 1 if has_errors(issues) else 0


def _cmd_method_import(args: argparse.Namespace) -> int:
    from app.db import engine
    from app.services.methods import MethodPublishBlockedError, import_definition

    definition = _read_method_file(args.file)
    if definition is None:
        return 1
    with Session(engine) as session:
        try:
            version = import_definition(session, definition, publish=args.publish)
        except MethodPublishBlockedError as exc:
            _print_issues(exc.issues)
            print(
                f"{definition.meta.key}: stored as draft version {exc.version.version}; "
                "not published because it has errors",
                file=sys.stderr,
            )
            return 1
        print(f"{definition.meta.key}: version {version.version} stored as {version.status}")
    return 0


def _cmd_method_export(args: argparse.Namespace) -> int:
    from app.db import engine
    from app.main import APP_VERSION
    from app.services.methods import (
        MethodNotFoundError,
        export_document,
        get_method,
        get_version,
        published_of,
        versions_of,
    )

    with Session(engine) as session:
        try:
            method = get_method(session, args.key)
            if args.version is not None:
                version = get_version(session, method, args.version)
            else:
                candidate = published_of(session, method) or next(
                    iter(versions_of(session, method)), None
                )
                if candidate is None:
                    raise MethodNotFoundError(f"Method '{args.key}' has no versions")
                version = candidate
        except MethodNotFoundError as exc:
            print(str(exc), file=sys.stderr)
            return 1
        document = export_document(version, APP_VERSION)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(document + "\n")
        print(f"Wrote {args.key} version {version.version} to {args.out}")
    else:
        print(document)
    return 0


def _cmd_method_list(_args: argparse.Namespace) -> int:
    from app.db import engine
    from app.services.methods import draft_of, list_methods, published_of

    with Session(engine) as session:
        rows = list_methods(session)
        if not rows:
            print("No methods.")
        for method in rows:
            published = published_of(session, method)
            draft = draft_of(session, method)
            print(
                f"{method.key}\t{method.name}\t"
                f"published: {published.version if published else '-'}\t"
                f"draft: {draft.version if draft else '-'}"
            )
    return 0


def _resolve_seed_targets(args: argparse.Namespace) -> set[str]:
    if args.all:
        return {"settings", "users", "movements"}
    return {
        name
        for name, on in (
            ("settings", args.settings),
            ("users", args.users),
            ("movements", args.movements),
        )
        if on
    }


def _resolve_backfill_targets(args: argparse.Namespace) -> set[str]:
    if args.all:
        return {"hero-images", "person-profiles"}
    return {
        name
        for name, on in (
            ("hero-images", args.hero_images),
            ("person-profiles", args.person_profiles),
        )
        if on
    }


def _db_path() -> str:
    """Human-readable description of where the database lives.

    Returns the absolute SQLite file path when running on SQLite, or the
    ``DATABASE_URL`` with its password masked otherwise (Postgres etc.).
    Used only for log messages; do not parse this value.
    """
    from sqlalchemy.engine import make_url

    from app.db import DATABASE_URL, DB_FILE

    if DB_FILE:
        return os.path.abspath(DB_FILE)
    return make_url(DATABASE_URL).render_as_string(hide_password=True)


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="app.cli", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    db = sub.add_parser("db", help="Database lifecycle commands")
    db_sub = db.add_subparsers(dest="db_command", required=True)
    db_init = db_sub.add_parser("init", help="Create tables if missing (idempotent)")
    db_init.set_defaults(func=_cmd_db_init)
    db_migrate = db_sub.add_parser(
        "migrate", help="Upgrade the schema to the latest Alembic revision"
    )
    db_migrate.set_defaults(func=_cmd_db_migrate)
    db_reset = db_sub.add_parser("reset", help="Drop the database and recreate empty schema")
    db_reset.add_argument(
        "--confirm", action="store_true", help="Required: confirms destructive intent"
    )
    db_reset.set_defaults(func=_cmd_db_reset)

    seed = sub.add_parser("seed", help="Seed reference data")
    seed.add_argument("--settings", action="store_true", help="Seed default settings rows")
    seed.add_argument(
        "--users", action="store_true", help="Seed demo users (NODUS_ENV=dev/test only)"
    )
    seed.add_argument("--movements", action="store_true", help="Seed demo movements")
    seed.add_argument("--all", action="store_true", help="Run every seed step")
    seed.set_defaults(func=_cmd_seed)

    backfill = sub.add_parser("backfill", help="Idempotent post-seed backfills")
    backfill.add_argument("--hero-images", action="store_true", help="Relink hero images")
    backfill.add_argument(
        "--person-profiles",
        action="store_true",
        dest="person_profiles",
        help="Create a linked People profile for every account that lacks one",
    )
    backfill.add_argument("--all", action="store_true", help="Run every backfill step")
    backfill.set_defaults(func=_cmd_backfill)

    dedup = sub.add_parser(
        "dedup-people",
        help="Merge accounts whose linked People profile duplicates an account-less twin",
    )
    dedup.add_argument(
        "--apply",
        action="store_true",
        help="Perform the merges (default: dry-run that only reports them)",
    )
    dedup.set_defaults(func=_cmd_dedup_people)

    admin = sub.add_parser(
        "create-admin",
        help="Create a local admin user (prompts for password)",
    )
    admin.add_argument("--username", required=True)
    admin.add_argument("--first-name", default="Admin", dest="first_name")
    admin.add_argument("--last-name", default="User", dest="last_name")
    admin.add_argument(
        "--force",
        action="store_true",
        help="Overwrite the user if it already exists",
    )
    admin.set_defaults(func=_cmd_create_admin)

    entra_sync = sub.add_parser(
        "entra-sync",
        help="Suspend the credentials of accounts deleted or disabled in Entra",
    )
    entra_sync.set_defaults(func=_cmd_entra_sync)

    restore = sub.add_parser(
        "restore",
        help="Restore a Nodus backup zip from disk into the configured database",
    )
    restore.add_argument("--backup-path", required=True, dest="backup_path")
    restore.add_argument(
        "--mode",
        choices=("fresh", "addon"),
        default="addon",
        help="fresh truncates all tables first; addon merges (default)",
    )
    restore.add_argument(
        "--password",
        default=None,
        help="Decryption password if the backup is an encrypted envelope",
    )
    restore.add_argument(
        "--resolutions",
        default=None,
        help='JSON object mapping "<table>:<key>" -> "skip"|"overwrite" (addon mode)',
    )
    restore.set_defaults(func=_cmd_restore)

    method = sub.add_parser("method", help="Validate, import, export and list methods")
    method_sub = method.add_subparsers(dest="method_command", required=True)
    method_validate = method_sub.add_parser("validate", help="Check a method file")
    method_validate.add_argument("file")
    method_validate.set_defaults(func=_cmd_method_validate)
    method_import = method_sub.add_parser("import", help="Import a method file as a draft")
    method_import.add_argument("file")
    method_import.add_argument(
        "--publish", action="store_true", help="Publish at once when there are no errors"
    )
    method_import.set_defaults(func=_cmd_method_import)
    method_export = method_sub.add_parser("export", help="Write a method version to a file")
    method_export.add_argument("key")
    method_export.add_argument("--version", type=int, default=None)
    method_export.add_argument("--out", default=None, help="Output file (default: stdout)")
    method_export.set_defaults(func=_cmd_method_export)
    method_list = method_sub.add_parser("list", help="List methods and their versions")
    method_list.set_defaults(func=_cmd_method_list)

    return parser


def main(argv: Iterable[str] | None = None) -> int:
    """Parse arguments and dispatch to the selected subcommand handler."""
    _setup_logging()
    parser = _build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    result: int = args.func(args)
    return result


if __name__ == "__main__":
    sys.exit(main())
