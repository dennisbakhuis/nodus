"""Database + media backup/restore as a single zip with optional AES-256-GCM encryption.

The exported file is a zip with:
  - manifest.json         {format_version, exported_at, encrypted, tables}
  - <table>.json          one JSON array per SQLModel table
  - media/<asset_id>.bin  raw bytes for each MediaAsset (extension-less to keep
                          mime info inside the JSON metadata)

When `password` is set, the resulting zip is wrapped in a binary envelope:
  magic(8) | salt(16) | nonce(12) | ciphertext...
PBKDF2-HMAC-SHA256, 600k iterations, AES-256-GCM. Decryption requires the same
password; wrong passwords raise BackupAuthError, not a silent corruption.
"""

from __future__ import annotations

import datetime as _dt
import io
import json
import os
import uuid
import zipfile
from dataclasses import dataclass
from typing import Any, BinaryIO

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from sqlalchemy import text
from sqlmodel import Session, SQLModel, select

from app.models import (
    Alias,
    ApiKey,
    Assessment,
    AuthorityBinding,
    CheckpointAttempt,
    CheckpointReview,
    Cycle,
    DecisionSession,
    Factsheet,
    HelpPage,
    HelpPageRevision,
    Initiative,
    MediaAsset,
    Method,
    MethodVersion,
    MovementEvent,
    Party,
    PeerReference,
    PeerReferenceUrl,
    Person,
    Project,
    ProjectAction,
    ProjectCounter,
    ProjectEvent,
    ProjectInitiative,
    ProjectLink,
    ProjectProposal,
    ProjectRelation,
    ProjectRoleAssignment,
    ProjectStrategicPriority,
    ProjectTechnology,
    RecordGrant,
    Relation,
    Segment,
    Setting,
    Source,
    StrategicInnovationField,
    StrategicPriority,
    Team,
    TeamMember,
    Technology,
    Topic,
    TopicPersonLink,
    User,
)

BACKUP_FORMAT_VERSION = 2
SUPPORTED_FORMAT_VERSIONS = frozenset({1, 2})
ENVELOPE_MAGIC = b"NODUSBK1"
SALT_BYTES = 16
NONCE_BYTES = 12
PBKDF2_ITERATIONS = 600_000

# Tables to dump in dependency-friendly order (parents first, children later).
# Children come right after their parent so the importer can satisfy FKs.
_TABLE_ORDER: list[tuple[str, type[SQLModel]]] = [
    ("party", Party),
    ("strategic_innovation_field", StrategicInnovationField),
    ("segment", Segment),
    ("user", User),
    ("api_key", ApiKey),
    ("media_asset", MediaAsset),
    ("topic", Topic),
    ("technology", Technology),
    ("factsheet", Factsheet),
    ("assessment", Assessment),
    ("alias", Alias),
    ("source", Source),
    ("peer_reference", PeerReference),
    ("peer_reference_url", PeerReferenceUrl),
    ("relation", Relation),
    ("person", Person),
    ("topic_person_link", TopicPersonLink),
    ("initiative", Initiative),
    # Cycle must precede MovementEvent: MovementEvent has a nullable
    # cycle_id FK -> cycle.id, so cycle rows have to exist first or the
    # restore fails with "FOREIGN KEY constraint failed" when seed data
    # carries cycle-anchored movements.
    ("cycle", Cycle),
    ("movement_event", MovementEvent),
    ("setting", Setting),
    ("team", Team),
    ("team_member", TeamMember),
    ("record_grant", RecordGrant),
    ("method", Method),
    ("method_version", MethodVersion),
    ("authority_binding", AuthorityBinding),
    ("decision_session", DecisionSession),
    ("strategic_priority", StrategicPriority),
    ("project_counter", ProjectCounter),
    ("project", Project),
    ("project_role_assignment", ProjectRoleAssignment),
    ("project_technology", ProjectTechnology),
    ("project_initiative", ProjectInitiative),
    ("project_strategic_priority", ProjectStrategicPriority),
    ("project_link", ProjectLink),
    ("project_relation", ProjectRelation),
    ("checkpoint_attempt", CheckpointAttempt),
    ("checkpoint_review", CheckpointReview),
    ("project_action", ProjectAction),
    ("project_event", ProjectEvent),
    ("project_proposal", ProjectProposal),
    ("help_page", HelpPage),
    ("help_page_revision", HelpPageRevision),
]

# Tables whose data is intentionally excluded from backups (ephemeral auth
# state). They ARE wiped during a fresh restore even though we never restore
# them, because their rows hold FKs into `user` — leaving them in place would
# block the user-table wipe with a FK violation. Admins re-authenticate after
# a fresh restore.
_EXCLUDED = {"auth_session", "mfa_challenge"}


# Tables that import-by-`addon` should match on a natural key (instead of UUID
# id) when comparing against existing rows. Fixes false-positive conflicts
# when a fresh-installed peer reseeds segments / parties from defaults.
# A tuple names a key that is unique per parent row; conflicts on it are
# reported and resolved by id, because the frontend reads one field only.
_NATURAL_KEYS: dict[str, str | tuple[str, ...]] = {
    "segment": "slug",
    "party": "slug",
    "strategic_innovation_field": "slug",
    "user": "username",
    "topic": "slug",
    "setting": "key",
    "team": "key",
    "method": "key",
    "method_version": ("method_id", "version"),
    "authority_binding": ("method_id", "authority_key"),
    "project_counter": "prefix",
    "project": "identifier",
    "help_page": "slug",
    "strategic_priority": "key",
}

# Tables whose foreign keys are rewritten to the local row when the parent was
# matched on its natural key, and which an add-on restore only merges into a
# method that did not exist locally (a local method keeps its own history).
_METHOD_CHILD_TABLES = frozenset({"method_version", "authority_binding"})

# Rows that belong to one project. An add-on restore merges them only into a
# project that did not exist locally (a local project keeps its own history),
# and skips them when their project was skipped.
_PROJECT_CHILD_TABLES = frozenset(
    {
        "project_role_assignment",
        "project_technology",
        "project_initiative",
        "project_strategic_priority",
        "project_link",
        "project_relation",
        "checkpoint_attempt",
        "checkpoint_review",
        "project_action",
        "project_event",
    }
)

# Tables whose foreign keys follow parents matched on a natural key (a method
# matched by key, a user matched by username, a project matched by identifier).
_REMAPPED_TABLES = (
    _METHOD_CHILD_TABLES
    | _PROJECT_CHILD_TABLES
    | {"project", "project_proposal", "decision_session", "help_page", "help_page_revision"}
)

_IdMap = dict[str, dict[str, str]]


class BackupAuthError(ValueError):
    """Raised when a password-protected backup fails decryption (wrong password)."""


class BackupFormatError(ValueError):
    """Raised when a backup file is malformed or its format_version is unknown."""


@dataclass
class ConflictRow:
    """One row from the imported backup that already exists locally."""

    table: str
    natural_key: str | None  # None when matched by id only
    incoming: dict[str, Any]
    existing: dict[str, Any]


@dataclass
class InspectionReport:
    """Summary returned by inspect() for the frontend to drive conflict UI."""

    format_version: int
    exported_at: str | None
    encrypted: bool
    table_counts: dict[str, int]
    conflicts: list[ConflictRow]


# ---------------------------------------------------------------------------
# Serialization helpers
# ---------------------------------------------------------------------------


def _to_jsonable(value: Any) -> Any:
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, _dt.datetime):
        return value.isoformat()
    if isinstance(value, _dt.date):
        return value.isoformat()
    if isinstance(value, bytes):
        # MediaAsset.data is handled separately as a file in media/
        return None
    return value


def _row_to_dict(row: SQLModel) -> dict[str, Any]:
    raw = row.model_dump()
    return {k: _to_jsonable(v) for k, v in raw.items()}


def _coerce_value(model_cls: type[SQLModel], field: str, value: Any) -> Any:
    """Best-effort revival of UUIDs and dates from JSON-friendly strings."""
    if value is None:
        return None
    info = model_cls.model_fields.get(field)
    if info is None:
        return value
    annotation = info.annotation
    annotation_str = str(annotation)
    if "UUID" in annotation_str and isinstance(value, str):
        try:
            return uuid.UUID(value)
        except ValueError:
            return value
    if "datetime" in annotation_str and isinstance(value, str):
        try:
            return _dt.datetime.fromisoformat(value)
        except ValueError:
            return value
    if "date" in annotation_str and "datetime" not in annotation_str and isinstance(value, str):
        try:
            return _dt.date.fromisoformat(value)
        except ValueError:
            return value
    return value


def _row_from_dict(model_cls: type[SQLModel], row: dict[str, Any]) -> SQLModel:
    coerced = {k: _coerce_value(model_cls, k, v) for k, v in row.items()}
    return model_cls(**coerced)


# ---------------------------------------------------------------------------
# Encryption envelope
# ---------------------------------------------------------------------------


def _derive_key(password: str, salt: bytes) -> bytes:
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=PBKDF2_ITERATIONS,
    )
    return kdf.derive(password.encode("utf-8"))


def _encrypt_envelope(plaintext: bytes, password: str) -> bytes:
    salt = os.urandom(SALT_BYTES)
    nonce = os.urandom(NONCE_BYTES)
    key = _derive_key(password, salt)
    aes = AESGCM(key)
    ciphertext = aes.encrypt(nonce, plaintext, None)
    return ENVELOPE_MAGIC + salt + nonce + ciphertext


def _decrypt_envelope(envelope: bytes, password: str) -> bytes:
    if not envelope.startswith(ENVELOPE_MAGIC):
        raise BackupFormatError("Not an encrypted Nodus backup envelope")
    body = envelope[len(ENVELOPE_MAGIC) :]
    if len(body) < SALT_BYTES + NONCE_BYTES + 16:
        raise BackupFormatError("Encrypted envelope is truncated")
    salt = body[:SALT_BYTES]
    nonce = body[SALT_BYTES : SALT_BYTES + NONCE_BYTES]
    ciphertext = body[SALT_BYTES + NONCE_BYTES :]
    key = _derive_key(password, salt)
    aes = AESGCM(key)
    try:
        return aes.decrypt(nonce, ciphertext, None)
    except Exception as exc:  # cryptography raises InvalidTag for wrong password
        raise BackupAuthError("Wrong password or corrupted backup") from exc


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------


def _write_zip(session: Session, target: BinaryIO) -> None:
    """Stream the database into a zip written to `target` (file or BytesIO)."""
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        manifest = {
            "format_version": BACKUP_FORMAT_VERSION,
            "exported_at": _dt.datetime.now(_dt.UTC).isoformat(),
            "encrypted": False,
            "tables": [name for name, _cls in _TABLE_ORDER],
        }
        for table_name, model_cls in _TABLE_ORDER:
            rows = session.exec(select(model_cls)).all()
            if table_name == "media_asset":
                # Strip blob bytes from JSON; write each blob to media/<id>.bin
                serialized = []
                for row in rows:
                    rec = _row_to_dict(row)
                    rec.pop("data", None)
                    serialized.append(rec)
                    blob = getattr(row, "data", None)
                    if blob:
                        row_id = getattr(row, "id", None)
                        zf.writestr(f"media/{row_id}.bin", blob)
                zf.writestr("media_asset.json", json.dumps(serialized, indent=2))
            else:
                serialized = [_row_to_dict(row) for row in rows]
                zf.writestr(f"{table_name}.json", json.dumps(serialized, indent=2))
        zf.writestr("manifest.json", json.dumps(manifest, indent=2))


def export_backup(session: Session, password: str | None = None) -> bytes:
    """Build a backup zip from the current DB. Returns raw bytes.

    For large backups, prefer `export_backup_to_file` — this in-memory
    helper is kept for tests and small exports.
    """
    buf = io.BytesIO()
    _write_zip(session, buf)
    raw = buf.getvalue()
    if password:
        return _encrypt_envelope(raw, password)
    return raw


def export_backup_to_file(session: Session, dest_path: str, password: str | None = None) -> None:
    """Write a backup to `dest_path` without holding it all in memory.

    Plain zips stream straight to disk row-by-row. The encrypted variant
    still buffers the plaintext in RAM (AES-GCM needs the full plaintext to
    finalize its auth tag); this is acceptable until single backups exceed a
    few hundred MB, at which point we'd need a chunked AEAD scheme.
    """
    if password:
        buf = io.BytesIO()
        _write_zip(session, buf)
        with open(dest_path, "wb") as out:
            out.write(_encrypt_envelope(buf.getvalue(), password))
    else:
        with open(dest_path, "wb") as out:
            _write_zip(session, out)


# ---------------------------------------------------------------------------
# Inspect
# ---------------------------------------------------------------------------


def _read_zip_bytes(payload: bytes, password: str | None) -> bytes:
    if payload.startswith(ENVELOPE_MAGIC):
        if not password:
            raise BackupAuthError("Backup is encrypted; password required")
        return _decrypt_envelope(payload, password)
    return payload


def _open_zip(payload: bytes, password: str | None) -> zipfile.ZipFile:
    raw = _read_zip_bytes(payload, password)
    try:
        return zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile as exc:
        raise BackupFormatError("Not a valid Nodus backup zip") from exc


def _read_manifest(zf: zipfile.ZipFile) -> dict[str, Any]:
    try:
        raw = zf.read("manifest.json")
    except KeyError as exc:
        raise BackupFormatError("Missing manifest.json in backup") from exc
    try:
        manifest: dict[str, Any] = json.loads(raw.decode("utf-8"))
    except json.JSONDecodeError as exc:
        raise BackupFormatError("Manifest is not valid JSON") from exc
    if manifest.get("format_version") not in SUPPORTED_FORMAT_VERSIONS:
        raise BackupFormatError(
            f"Unsupported backup format_version {manifest.get('format_version')}"
        )
    return manifest


def _natural_key_lookup(
    session: Session, table_name: str, model_cls: type[SQLModel], value: Any
) -> SQLModel | None:
    field = _NATURAL_KEYS.get(table_name)
    if not isinstance(field, str) or value is None:
        return None
    column = getattr(model_cls, field, None)
    if column is None:
        return None
    return session.exec(select(model_cls).where(column == value)).first()


def _reported_natural_key(table_name: str) -> str | None:
    """Return the single natural-key field of a table, or None when matched by id."""
    field = _NATURAL_KEYS.get(table_name)
    return field if isinstance(field, str) else None


def _resolution_key(table_name: str, incoming: dict[str, Any]) -> str:
    """Return the ``<table>:<key>`` a conflict resolution is looked up by."""
    field = _reported_natural_key(table_name)
    value = incoming.get(field) if field is not None else None
    if value is not None:
        return f"{table_name}:{value}"
    return f"{table_name}:{incoming.get('id')}"


def _find_existing(
    session: Session, table_name: str, model_cls: type[SQLModel], incoming: dict[str, Any]
) -> SQLModel | None:
    """Return the local row an incoming row matches, by natural key first, then by id."""
    existing: SQLModel | None = None
    field = _NATURAL_KEYS.get(table_name)
    if isinstance(field, str):
        existing = _natural_key_lookup(session, table_name, model_cls, incoming.get(field))
    elif field is not None:
        values = [incoming.get(name) for name in field]
        if all(value is not None for value in values):
            stmt = select(model_cls)
            for name, value in zip(field, values, strict=True):
                stmt = stmt.where(getattr(model_cls, name) == _coerce_value(model_cls, name, value))
            existing = session.exec(stmt).first()
    if existing is None:
        row_id = incoming.get("id")
        if row_id is not None:
            try:
                coerced_id = uuid.UUID(row_id) if isinstance(row_id, str) else row_id
                existing = session.get(model_cls, coerced_id)
            except ValueError, TypeError:
                existing = None
    return existing


def _record_match(
    id_map: _IdMap, table_name: str, incoming: dict[str, Any], existing: SQLModel
) -> None:
    """Remember that an incoming id stands for an existing local row."""
    incoming_id = incoming.get("id")
    existing_id = getattr(existing, "id", None)
    if incoming_id is not None and existing_id is not None:
        id_map.setdefault(table_name, {})[str(incoming_id)] = str(existing_id)


def _remap_foreign_keys(
    table_name: str, incoming: dict[str, Any], id_map: _IdMap
) -> dict[str, Any]:
    """Point the foreign keys of a method or project row at the local rows its parents matched."""
    if table_name not in _REMAPPED_TABLES:
        return incoming
    remapped = dict(incoming)
    for fk in SQLModel.metadata.tables[table_name].foreign_keys:
        value = remapped.get(fk.parent.name)
        if value is None:
            continue
        local = id_map.get(fk.column.table.name, {}).get(str(value))
        if local is not None:
            remapped[fk.parent.name] = local
    return remapped


def _project_kept_away(
    session: Session, table_name: str, incoming: dict[str, Any], kept_away: set[str]
) -> bool:
    """Tell whether an add-on restore must skip a new project row or a row of a project.

    A project is skipped when its method version is not in the database (its
    method exists locally with its own history); rows of a project that exists
    locally or was skipped are skipped too, and so are proposals that point at
    such a project. Skipped projects join ``kept_away``.
    """
    if table_name == "project":
        version_id = _coerce_value(Project, "method_version_id", incoming.get("method_version_id"))
        if version_id is not None and session.get(MethodVersion, version_id) is not None:
            return False
        kept_away.add(str(incoming.get("id")))
        return True
    if table_name == "project_proposal":
        owners = [incoming.get("project_id"), incoming.get("second_project_id")]
    elif table_name not in _PROJECT_CHILD_TABLES:
        return False
    elif table_name == "project_relation":
        owners = [incoming.get("from_project_id"), incoming.get("to_project_id")]
    else:
        owners = [incoming.get("project_id")]
    return any(str(owner) in kept_away for owner in owners if owner is not None)


def _parents_first(table_name: str, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Order the rows of a self-referencing table so every parent precedes its children.

    Rows of other tables, and rows whose parent is not in the backup, keep their order.
    """
    table = SQLModel.metadata.tables.get(table_name)
    if table is None:
        return rows
    columns = [fk.parent.name for fk in table.foreign_keys if fk.column.table is table]
    if not columns:
        return rows
    by_id = {str(row.get("id")): row for row in rows}
    ordered: list[dict[str, Any]] = []
    placed: set[str] = set()
    entered: set[str] = set()
    for start in rows:
        stack: list[tuple[dict[str, Any], bool]] = [(start, False)]
        while stack:
            row, expanded = stack.pop()
            row_id = str(row.get("id"))
            if row_id in placed:
                continue
            if expanded:
                placed.add(row_id)
                ordered.append(row)
                continue
            if row_id in entered:
                continue
            entered.add(row_id)
            stack.append((row, True))
            for column in columns:
                parent_id = row.get(column)
                if parent_id is not None and str(parent_id) in by_id:
                    stack.append((by_id[str(parent_id)], False))
    return ordered


def inspect_backup(
    session: Session, payload: bytes, password: str | None = None
) -> InspectionReport:
    """Read manifest + detect rows that would conflict on add-on import."""
    zf = _open_zip(payload, password)
    manifest = _read_manifest(zf)

    table_counts: dict[str, int] = {}
    conflicts: list[ConflictRow] = []
    id_map: _IdMap = {}

    for table_name, model_cls in _TABLE_ORDER:
        try:
            raw = zf.read(f"{table_name}.json")
        except KeyError:
            continue
        rows = json.loads(raw.decode("utf-8"))
        table_counts[table_name] = len(rows)

        for raw_row in rows:
            incoming = _remap_foreign_keys(table_name, raw_row, id_map)
            existing = _find_existing(session, table_name, model_cls, incoming)
            if existing is not None:
                _record_match(id_map, table_name, incoming, existing)
                conflicts.append(
                    ConflictRow(
                        table=table_name,
                        natural_key=_reported_natural_key(table_name),
                        incoming=raw_row,
                        existing=_row_to_dict(existing),
                    )
                )

    return InspectionReport(
        format_version=manifest.get("format_version", 0),
        exported_at=manifest.get("exported_at"),
        encrypted=manifest.get("encrypted", False),
        table_counts=table_counts,
        conflicts=conflicts,
    )


# ---------------------------------------------------------------------------
# Restore
# ---------------------------------------------------------------------------


def _truncate_all(session: Session) -> None:
    """Wipe every mapped table in reverse FK-dependency order.

    Called inside an existing transaction; the caller commits. Wipes EVERY
    mapped table (including auth_session, mfa_challenge, api_key, ...), not
    just the ones in `_TABLE_ORDER` — leaving any of them in place would
    orphan FKs to wiped users and break the user-table wipe with a
    constraint violation. Admins re-authenticate after a fresh restore.

    Issues bulk DELETEs via `SQLModel.metadata.sorted_tables` (parents-first,
    so reversed = children-first) instead of ORM `session.delete(row)`. Bulk
    DELETE avoids triggering autoflush on pending half-deleted state, which
    was the root cause of "FOREIGN KEY constraint failed (raised as a result
    of Query-invoked autoflush)" mid-truncate.

    For SQLite we temporarily disable FK enforcement: the ORM-declared FKs
    may include self-referential or future cyclic relations that no flat
    ordering can satisfy. The pragma is restored before returning so the
    caller's commit still validates referential integrity of the restored
    state.
    """
    bind = session.get_bind()
    is_sqlite = bind.dialect.name == "sqlite"
    if is_sqlite:
        session.execute(text("PRAGMA foreign_keys = OFF"))
    try:
        for table in reversed(SQLModel.metadata.sorted_tables):
            session.execute(table.delete())
        session.flush()
        # Bulk DELETE bypasses the ORM identity map. Drop any cached
        # references so the subsequent re-inserts from the backup don't
        # collide with stale objects holding the same primary keys
        # (SQLAlchemy emits "identity map already had an identity" warnings
        # otherwise).
        session.expunge_all()
    finally:
        if is_sqlite:
            session.execute(text("PRAGMA foreign_keys = ON"))


def restore_backup(
    session: Session,
    payload: bytes,
    *,
    password: str | None = None,
    mode: str = "addon",
    resolutions: dict[str, str] | None = None,
) -> dict[str, int]:
    """Apply a backup file to the database atomically.

    mode = "fresh"  → wipe every table first, then load every row from the file.
    mode = "addon"  → leave existing rows; new IDs/keys inserted; per-conflict
                       resolution drives skip / overwrite per row. Versions and
                       bindings of a method that already exists locally are
                       merged only where they match a local row; the local
                       method keeps its own history otherwise.

    `resolutions` is a map from "<table>:<natural-or-id>" to "skip" | "overwrite".
    Missing entries default to "skip" in addon mode.

    Any failure mid-restore rolls back the entire operation — the database is
    either fully migrated or untouched. Constraint violations on individual
    rows propagate as-is so the admin can correct the backup and retry.
    """
    if mode not in {"fresh", "addon"}:
        raise ValueError(f"Unknown restore mode: {mode}")

    zf = _open_zip(payload, password)
    _read_manifest(zf)
    resolutions = resolutions or {}

    counts = {"inserted": 0, "skipped": 0, "overwritten": 0}

    def _media_blob(row_id: Any) -> bytes | None:
        if row_id is None:
            return None
        try:
            return zf.read(f"media/{row_id}.bin")
        except KeyError:
            return None

    id_map: _IdMap = {}
    local_methods: set[str] = set()
    kept_away_projects: set[str] = set()

    try:
        if mode == "fresh":
            _truncate_all(session)

        for table_name, model_cls in _TABLE_ORDER:
            try:
                raw = zf.read(f"{table_name}.json")
            except KeyError:
                continue
            rows = _parents_first(table_name, json.loads(raw.decode("utf-8")))
            for raw_row in rows:
                incoming = _remap_foreign_keys(table_name, raw_row, id_map)
                existing = _find_existing(session, table_name, model_cls, incoming)
                key = _resolution_key(table_name, raw_row)
                if existing is not None:
                    _record_match(id_map, table_name, incoming, existing)

                if (
                    mode == "addon"
                    and existing is None
                    and table_name in _METHOD_CHILD_TABLES
                    and str(incoming.get("method_id")) in local_methods
                ):
                    counts["skipped"] += 1
                    continue

                if (
                    mode == "addon"
                    and existing is None
                    and _project_kept_away(session, table_name, incoming, kept_away_projects)
                ):
                    counts["skipped"] += 1
                    continue

                if mode == "addon" and existing is not None:
                    if table_name == "method":
                        local_methods.add(str(getattr(existing, "id", "")))
                    if table_name == "project":
                        kept_away_projects.add(str(getattr(existing, "id", "")))
                    action = resolutions.get(key, "skip")
                    if action == "skip":
                        counts["skipped"] += 1
                        continue
                    if action == "overwrite":
                        coerced = {k: _coerce_value(model_cls, k, v) for k, v in incoming.items()}
                        for k, v in coerced.items():
                            if k == "id":
                                continue
                            if hasattr(existing, k):
                                setattr(existing, k, v)
                        if table_name == "media_asset":
                            blob = _media_blob(incoming.get("id"))
                            if blob is None:
                                raise BackupFormatError(
                                    f"media_asset {incoming.get('id')!r} has no media/<id>.bin blob"
                                )
                            existing.data = blob
                        session.add(existing)
                        counts["overwritten"] += 1
                        continue

                if table_name == "media_asset":
                    # MediaAsset.data is NOT NULL — attach the blob from the
                    # zip alongside the metadata before insert.
                    blob = _media_blob(incoming.get("id"))
                    if blob is None:
                        raise BackupFormatError(
                            f"media_asset {incoming.get('id')!r} has no media/<id>.bin blob"
                        )
                    obj = _row_from_dict(model_cls, {**incoming, "data": blob})
                else:
                    obj = _row_from_dict(model_cls, incoming)
                session.add(obj)
                counts["inserted"] += 1

            session.flush()

        # Sanity check: every media/<uuid>.bin must match a restored row.
        restored_asset_ids = {asset.id for asset in session.exec(select(MediaAsset)).all()}
        for name in zf.namelist():
            if not name.startswith("media/") or not name.endswith(".bin"):
                continue
            try:
                asset_id = uuid.UUID(name[len("media/") : -len(".bin")])
            except ValueError as exc:
                raise BackupFormatError(f"Media blob {name!r} has a non-UUID filename") from exc
            if asset_id not in restored_asset_ids:
                raise BackupFormatError(f"Media blob {name!r} has no matching MediaAsset row")

        # Legacy backups predate User↔Person linking; give every restored or
        # merged account a profile so the "one profile per user" invariant holds.
        # Runs for both fresh and addon restores.
        from app.services.persons import backfill_person_profiles

        backfill_person_profiles(session)

        from app.services.methods import seed_bundled_method

        seed_bundled_method(session)

        session.commit()
    except Exception:
        session.rollback()
        raise

    return counts
