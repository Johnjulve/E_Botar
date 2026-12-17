"""
Student Roster Synchronization & CSV/Excel Parser Engine.

Supports parsing .xlsx and .csv student roster files exported from university
registrars, normalizes student metadata, validates formats, and calculates
roster diffs (to create, to update, and to deactivate) before database execution.
"""

from __future__ import annotations

from collections.abc import Mapping
import csv
import io
import json
import re
import uuid
from typing import Any, Dict, List, Optional, Set, Tuple

from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.exceptions import PermissionDenied, ValidationError
from django.core.validators import validate_email
from django.db import transaction

from apps.accounts.models import Program, UserProfile
from apps.accounts.oauth import build_unique_username_from_email
from apps.common.models import ActivityLog
from .account_identity import (
    AccountIdentityIndex,
    apply_bulk_student_email_changes,
    lock_existing_identities,
    normalize_email,
    normalize_student_id,
    redact_email_reason,
    validate_email_change_reason,
    validate_new_student_email,
)


# Canonical column alias mappings
HEADER_ALIASES: Dict[str, List[str]] = {
    'student_id': [
        'student_id', 'student id', 'studentid', 'id_number', 'id number',
        'id_no', 'id no', 'student_no', 'student no', 'id', 'student number'
    ],
    'email': [
        'email', 'email_address', 'email address', 'student_email', 'student email', 'mail'
    ],
    'first_name': [
        'first_name', 'first name', 'fname', 'given_name', 'given name', 'firstname'
    ],
    'last_name': [
        'last_name', 'last name', 'lname', 'surname', 'family_name', 'family name', 'lastname'
    ],
    'middle_name': [
        'middle_name', 'middle name', 'mname', 'middlename', 'm.i.', 'mi'
    ],
    'department': [
        'department', 'dept', 'college', 'department_code', 'dept_code', 'department code'
    ],
    'course': [
        'course', 'program', 'course_code', 'prog', 'degree', 'degree_program', 'course code'
    ],
    'year_level': [
        'year_level', 'year level', 'year', 'yr_lvl', 'yr lvl', 'level', 'academic_year', 'yr'
    ],
    'section': [
        'section', 'sec', 'block', 'class_section', 'class section'
    ],
}


def normalize_header_key(header: str) -> str:
    """Normalize header text for alias dictionary lookup."""
    return re.sub(r'[\s_\-]+', ' ', str(header or '').strip().lower())


def normalize_year_level(raw: Any) -> str:
    """
    Normalize diverse year-level representations into standard academic format:
    e.g. '1', '1st', '1st Year', 'Year 1', 'first' -> '1st Year'
    """
    if raw is None:
        return ''
    s = str(raw).strip()
    if not s:
        return ''

    # Direct numeric regex match
    m = re.search(r'\d+', s)
    if m:
        val = int(m.group(0))
        suffix = {1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year', 5: '5th Year'}.get(val)
        if suffix:
            return suffix
        return f'{val}th Year'

    lower = s.lower()
    if 'first' in lower or 'freshman' in lower:
        return '1st Year'
    if 'second' in lower or 'sophomore' in lower:
        return '2nd Year'
    if 'third' in lower or 'junior' in lower:
        return '3rd Year'
    if 'fourth' in lower or 'senior' in lower:
        return '4th Year'
    if 'fifth' in lower:
        return '5th Year'

    return s.title()


class StudentRosterParser:
    """Enterprise parser for CSV and Excel (.xlsx) student enrollment rosters."""

    def __init__(self):
        # Pre-cache active departments and courses for fast case-insensitive lookup
        self.departments_by_code: Dict[str, Program] = {}
        self.departments_by_name: Dict[str, Program] = {}
        self.courses_by_code: Dict[str, Program] = {}
        self.courses_by_name: Dict[str, Program] = {}
        self._load_programs()

    def _load_programs(self) -> None:
        for prog in Program.objects.filter(is_active=True).select_related('department'):
            code_lower = prog.code.lower()
            name_lower = prog.name.lower()
            if prog.program_type == Program.ProgramType.DEPARTMENT:
                self.departments_by_code[code_lower] = prog
                self.departments_by_name[name_lower] = prog
            elif prog.program_type == Program.ProgramType.COURSE:
                self.courses_by_code[code_lower] = prog
                self.courses_by_name[name_lower] = prog

    def resolve_department(self, identifier: Optional[str]) -> Optional[Program]:
        if not identifier:
            return None
        cleaned = str(identifier).strip().lower()
        return self.departments_by_code.get(cleaned) or self.departments_by_name.get(cleaned)

    def resolve_course(self, identifier: Optional[str]) -> Optional[Program]:
        if not identifier:
            return None
        cleaned = str(identifier).strip().lower()
        return self.courses_by_code.get(cleaned) or self.courses_by_name.get(cleaned)

    def map_columns(self, header_row: List[Any]) -> Dict[str, int]:
        """
        Map header names to canonical field keys using alias dictionary.
        Returns mapping of canonical_key -> column_index.
        """
        mapping: Dict[str, int] = {}
        for idx, col in enumerate(header_row):
            if col is None:
                continue
            normalized = normalize_header_key(str(col))
            for canonical, aliases in HEADER_ALIASES.items():
                if canonical not in mapping and normalized in aliases:
                    mapping[canonical] = idx
                    break
        return mapping

    def parse_rows(self, raw_rows: List[List[Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """
        Parse raw 2D list of cells.
        Returns (valid_rows, error_rows).
        """
        if not raw_rows:
            return [], [{'row_number': 0, 'field': 'file', 'error': 'The uploaded file contains no data.'}]

        # Find header row (first non-empty row)
        header_idx = -1
        col_map: Dict[str, int] = {}
        for i, row in enumerate(raw_rows):
            if any(cell is not None and str(cell).strip() != '' for cell in row):
                col_map = self.map_columns(row)
                if 'email' in col_map or 'student_id' in col_map:
                    header_idx = i
                    break

        if header_idx == -1 or ('email' not in col_map and 'student_id' not in col_map):
            return [], [{
                'row_number': 1,
                'field': 'header',
                'error': 'Missing required header columns. File must contain at least "Email" and/or "Student ID".'
            }]

        valid_rows: List[Dict[str, Any]] = []
        error_rows: List[Dict[str, Any]] = []

        for row_num, row in enumerate(raw_rows[header_idx + 1:], start=header_idx + 2):
            # Skip empty rows
            if not any(cell is not None and str(cell).strip() != '' for cell in row):
                continue

            def get_val(key: str) -> str:
                if key in col_map and col_map[key] < len(row):
                    cell = row[col_map[key]]
                    return str(cell).strip() if cell is not None else ''
                return ''

            raw_student_id = get_val('student_id')
            raw_email = get_val('email')
            first_name = get_val('first_name')
            last_name = get_val('last_name')
            middle_name = get_val('middle_name')
            raw_dept = get_val('department')
            raw_course = get_val('course')
            raw_year = get_val('year_level')
            section = get_val('section')

            row_errors: List[str] = []

            # 1. Validate Student ID
            student_id = normalize_student_id(raw_student_id)
            if student_id:
                if not re.match(r'^\d{4}-\d{5}$', student_id):
                    row_errors.append(f"Invalid Student ID format: '{raw_student_id}'. Expected 'YYYY-XXXXX' (e.g. 2024-12345).")

            # 2. Validate Email
            email = normalize_email(raw_email) if raw_email.isascii() else raw_email.lower().strip()
            if not raw_email:
                row_errors.append("Email address is required.")
            elif not raw_email.isascii():
                row_errors.append("Email address must contain only ASCII characters.")
            elif len(email) > User._meta.get_field('email').max_length:
                row_errors.append("Email address is too long.")
            else:
                try:
                    validate_email(email)
                except ValidationError:
                    row_errors.append(f"Invalid email address: '{raw_email}'.")

            # 3. Validate Names
            if not first_name:
                row_errors.append("First name is required.")
            if not last_name:
                row_errors.append("Last name is required.")

            # 4. Resolve Course & Department
            course_obj = self.resolve_course(raw_course) if raw_course else None
            if raw_course and not course_obj:
                row_errors.append(f"Unrecognized Course / Program: '{raw_course}'.")

            dept_obj = self.resolve_department(raw_dept) if raw_dept else None
            if raw_dept and not dept_obj:
                row_errors.append(f"Unrecognized Department / College: '{raw_dept}'.")

            # If course is resolved but department was omitted, inherit course's department
            if course_obj and not dept_obj and course_obj.department:
                dept_obj = course_obj.department

            # 5. Normalize Year Level
            year_level = normalize_year_level(raw_year)

            if row_errors:
                error_rows.append({
                    'row_number': row_num,
                    'student_id': raw_student_id,
                    'email': raw_email,
                    'name': f'{first_name} {last_name}'.strip(),
                    'errors': row_errors,
                })
            else:
                valid_rows.append({
                    'row_number': row_num,
                    'student_id': student_id,
                    'email': email,
                    'first_name': first_name,
                    'last_name': last_name,
                    'middle_name': middle_name,
                    'department_code': dept_obj.code if dept_obj else '',
                    'department_name': dept_obj.name if dept_obj else '',
                    'course_code': course_obj.code if course_obj else '',
                    'course_name': course_obj.name if course_obj else '',
                    'year_level': year_level,
                    'section': section,
                })

        return valid_rows, error_rows

    def parse_file(self, file_obj: Any, filename: str) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """
        Main entry point for parsing file stream (.xlsx or .csv).
        """
        lower_name = filename.lower()
        if lower_name.endswith(('.xlsx', '.xlsm', '.xltx')):
            return self._parse_excel(file_obj)
        elif lower_name.endswith(('.csv', '.txt', '.tsv')):
            return self._parse_csv(file_obj)
        else:
            return [], [{
                'row_number': 0,
                'field': 'format',
                'error': f"Unsupported file format '{filename}'. Please upload an Excel (.xlsx) or CSV (.csv) file."
            }]

    def _parse_excel(self, file_obj: Any) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        try:
            import openpyxl
        except ImportError:
            return [], [{'row_number': 0, 'field': 'dependency', 'error': 'openpyxl is not installed on the server.'}]

        try:
            wb = openpyxl.load_workbook(file_obj, read_only=True, data_only=True)
            sheet = wb.active
            raw_rows: List[List[Any]] = []
            for row in sheet.iter_rows(values_only=True):
                raw_rows.append(list(row))
            return self.parse_rows(raw_rows)
        except Exception as exc:
            return [], [{'row_number': 0, 'field': 'file', 'error': f'Failed to parse Excel file: {str(exc)}'}]

    def _parse_csv(self, file_obj: Any) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        try:
            raw_content = file_obj.read()
            if isinstance(raw_content, bytes):
                try:
                    text_content = raw_content.decode('utf-8-sig')
                except UnicodeDecodeError:
                    text_content = raw_content.decode('latin1')
            else:
                text_content = str(raw_content)

            f = io.StringIO(text_content)
            # Sniff dialect or default to excel comma-separated
            try:
                sample = text_content[:2048]
                dialect = csv.Sniffer().sniff(sample)
            except Exception:
                dialect = csv.excel

            reader = csv.reader(f, dialect)
            raw_rows = [row for row in reader]
            return self.parse_rows(raw_rows)
        except Exception as exc:
            return [], [{'row_number': 0, 'field': 'file', 'error': f'Failed to parse CSV file: {str(exc)}'}]


_APPROVED_EMAIL_CHANGE_KEYS = frozenset({'student_id', 'current_email', 'new_email'})
_STUDENT_ID_RE = re.compile(r'^\d{4}-\d{5}$')


def _parse_strict_bool(value: Any, field_name: str) -> bool:
    if value is True:
        return True
    if value is False or value is None:
        return False
    if isinstance(value, str):
        if value in ('true', 'True'):
            return True
        if value in ('false', 'False', ''):
            return False
    raise ValidationError(f"Invalid boolean value for '{field_name}'.")


def _has_non_empty_approval_field(request_data: Any) -> bool:
    raw_apply = request_data.get('apply_email_changes')
    raw_confirmed = request_data.get('email_changes_confirmed')
    raw_reason = request_data.get('email_change_reason')
    raw_approved = request_data.get('approved_email_changes')

    def _is_truthy_flag(val: Any) -> bool:
        if val is True:
            return True
        if val is False or val is None:
            return False
        if isinstance(val, str):
            return val.strip() not in ('', 'false', 'False')
        return bool(val)

    if _is_truthy_flag(raw_apply) or _is_truthy_flag(raw_confirmed):
        return True
    if isinstance(raw_reason, str):
        if raw_reason.strip():
            return True
    elif raw_reason is not None and bool(raw_reason):
        return True
    if isinstance(raw_approved, str):
        if raw_approved.strip() not in ('', '[]'):
            return True
    elif isinstance(raw_approved, (list, tuple)):
        if len(raw_approved) > 0:
            return True
    elif raw_approved is not None:
        return True
    return False


def _parse_approved_list(raw_approved: Any) -> List[Any]:
    if raw_approved is None or raw_approved == '':
        return []
    if isinstance(raw_approved, str):
        try:
            parsed = json.loads(raw_approved)
        except json.JSONDecodeError as exc:
            raise ValidationError('Invalid approved_email_changes JSON payload.') from exc
    else:
        parsed = raw_approved
    if not isinstance(parsed, list):
        raise ValidationError('approved_email_changes must be a list of email change approvals.')
    return parsed


def parse_and_validate_email_approvals(request_data: Any, *, is_superuser: bool) -> Dict[str, Any]:
    """Validate and normalize superuser bulk email approval parameters from an import request."""
    if not isinstance(request_data, Mapping):
        raise ValidationError('Expected an import request payload.')
    if not is_superuser and _has_non_empty_approval_field(request_data):
        raise PermissionDenied('Only superusers can approve or apply bulk email changes.')

    apply_email_changes = _parse_strict_bool(request_data.get('apply_email_changes'), 'apply_email_changes')
    email_changes_confirmed = _parse_strict_bool(
        request_data.get('email_changes_confirmed'), 'email_changes_confirmed'
    )
    parsed_approved = _parse_approved_list(request_data.get('approved_email_changes'))

    if not apply_email_changes:
        if parsed_approved or email_changes_confirmed:
            raise ValidationError('Set apply_email_changes to true when submitting email change approvals.')
        return {
            'apply_email_changes': False,
            'confirmed': False,
            'reason': '',
            'approved': [],
        }

    if not email_changes_confirmed:
        raise ValidationError('Confirm the approved email changes before syncing.')

    reason = validate_email_change_reason(request_data.get('email_change_reason'))
    if not parsed_approved:
        raise ValidationError('Select at least one eligible email change to apply.')

    seen_student_ids: Set[str] = set()
    seen_new_emails: Set[str] = set()
    normalized_approved: List[Dict[str, str]] = []

    for entry in parsed_approved:
        if not isinstance(entry, dict) or set(entry.keys()) != _APPROVED_EMAIL_CHANGE_KEYS:
            raise ValidationError(
                'Each approved email change must include only student_id, current_email, and new_email.'
            )
        raw_sid = entry['student_id']
        if not isinstance(raw_sid, str):
            raise ValidationError('Approved student_id must be a string.')
        student_id = normalize_student_id(raw_sid)
        if not _STUDENT_ID_RE.match(student_id):
            raise ValidationError(f"Invalid approved Student ID format: '{raw_sid}'.")

        raw_current = entry['current_email']
        if not isinstance(raw_current, str):
            raise ValidationError('Approved current_email must be a string.')
        current_email = normalize_email(raw_current)
        new_email = validate_new_student_email(entry['new_email'])

        if current_email == new_email:
            raise ValidationError('Approved new_email must differ from current_email.')
        if student_id in seen_student_ids:
            raise ValidationError('Duplicate student_id in approved email changes.')
        if new_email in seen_new_emails:
            raise ValidationError('Duplicate new_email in approved email changes.')

        seen_student_ids.add(student_id)
        seen_new_emails.add(new_email)
        normalized_approved.append({
            'student_id': student_id,
            'current_email': current_email,
            'new_email': new_email,
        })

    return {
        'apply_email_changes': True,
        'confirmed': True,
        'reason': reason,
        'approved': normalized_approved,
    }


def reconcile_email_approvals(
    diff: Dict[str, Any],
    approval_request: Dict[str, Any],
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Match requested email approvals against freshly locked eligible diff candidates."""
    candidates = diff.get('email_changes', [])
    if not approval_request.get('apply_email_changes'):
        return [], list(candidates)

    candidates_by_sid = {item['student_id']: item for item in candidates}
    approved_items: List[Dict[str, Any]] = []
    approved_sids: Set[str] = set()

    for req_item in approval_request.get('approved', []):
        candidate = candidates_by_sid.get(req_item['student_id'])
        if (
            candidate is None
            or normalize_email(candidate['current_email']) != req_item['current_email']
            or normalize_email(candidate['new_email']) != req_item['new_email']
        ):
            raise ValidationError(
                'One or more approved email changes no longer match the uploaded roster or current account state. '
                'Preview the file again before syncing.'
            )
        approved_items.append(candidate)
        approved_sids.add(candidate['student_id'])

    skipped_items = [item for item in candidates if item['student_id'] not in approved_sids]
    return approved_items, skipped_items


def _compute_academic_changes(
    matched_user: User,
    profile: Optional[UserProfile],
    row: Dict[str, Any],
) -> Dict[str, Dict[str, Any]]:
    changes: Dict[str, Dict[str, Any]] = {}

    if row['first_name'] and matched_user.first_name != row['first_name']:
        changes['first_name'] = {'old': matched_user.first_name, 'new': row['first_name']}
    if row['last_name'] and matched_user.last_name != row['last_name']:
        changes['last_name'] = {'old': matched_user.last_name, 'new': row['last_name']}

    if profile:
        if row.get('middle_name') and profile.middle_name != row['middle_name']:
            changes['middle_name'] = {'old': profile.middle_name, 'new': row['middle_name']}
        current_dept_code = profile.department_id or ''
        if row.get('department_code') and current_dept_code != row['department_code']:
            changes['department'] = {'old': current_dept_code, 'new': row['department_code']}

        current_course_code = profile.course_id or ''
        if row.get('course_code') and current_course_code != row['course_code']:
            changes['course'] = {'old': current_course_code, 'new': row['course_code']}

        if row.get('year_level') and profile.year_level != row['year_level']:
            changes['year_level'] = {'old': profile.year_level, 'new': row['year_level']}

        if row.get('section') and profile.section != row['section']:
            changes['section'] = {'old': profile.section, 'new': row['section']}

    return changes


def classify_roster_diff(
    valid_rows,
    error_rows=(),
    *,
    for_update=False,
    deactivate_unlisted=False,
    allow_email_changes=False,
    lock_emails=(),
):
    """
    Compare valid roster rows against current database users and profiles.
    Returns categorized diff containing:
    - to_create: list of student dicts to be added
    - to_update: list of existing students with academic field diffs
    - email_changes: list of eligible student email changes (only when allow_email_changes=True)
    - to_deactivate: list of registered students NOT present in the uploaded active roster
    - stats: summary counts
    """
    rows = [*valid_rows, *error_rows]
    if for_update:
        lock_existing_identities(rows, deactivate_unlisted, lock_emails=lock_emails)
    existing_users = list(User.objects.select_related('profile'))
    identities = AccountIdentityIndex(existing_users, rows, allow_email_changes=allow_email_changes)
    errors = []
    blocked = not valid_rows
    for row in error_rows:
        _, conflict, _ = identities.resolve(row)
        errors.append(conflict or row)
        blocked = blocked or bool(conflict)

    to_create: List[Dict[str, Any]] = []
    to_update: List[Dict[str, Any]] = []
    email_changes: List[Dict[str, Any]] = []
    matched_user_ids: Set[int] = set()

    for row in valid_rows:
        matched_user, conflict, is_email_change = identities.resolve(row)
        if conflict:
            errors.append(conflict)
            blocked = True
            continue

        if matched_user is None:
            to_create.append(row)
        else:
            matched_user_ids.add(matched_user.id)
            profile = getattr(matched_user, 'profile', None)
            changes = _compute_academic_changes(matched_user, profile, row)

            if changes:
                to_update.append({
                    **row,
                    'user_id': matched_user.id,
                    'username': matched_user.username,
                    'changes': changes,
                    'has_email_change': is_email_change,
                })

            if is_email_change:
                email_changes.append({
                    'row_number': row['row_number'],
                    'user_id': matched_user.id,
                    'student_id': row['student_id'],
                    'name': f"{row['first_name']} {row['last_name']}".strip(),
                    'current_email': (matched_user.email or '').strip(),
                    'new_email': row['email'],
                    'eligible': True,
                    'requires_confirmation': True,
                    'has_profile_changes': bool(changes),
                    'profile_changes': changes,
                })

    # Students currently active in the database but omitted from the active roster
    to_deactivate: List[Dict[str, Any]] = []
    for user in existing_users if not errors and valid_rows else ():
        if user.is_active and not user.is_staff and not user.is_superuser and user.id not in matched_user_ids:
            prof = getattr(user, 'profile', None)
            to_deactivate.append({
                'user_id': user.id,
                'username': user.username,
                'name': user.get_full_name() or user.username,
                'email': user.email,
                'student_id': prof.student_id if prof else '',
                'course': prof.course_id if (prof and prof.course_id) else '',
                'year_level': prof.year_level if prof else '',
            })

    email_changes_sorted = sorted(email_changes, key=lambda r: r['row_number'])

    return {
        'errors': sorted(errors, key=lambda row: row['row_number']),
        'import_blocked': blocked,
        'to_create': to_create,
        'to_update': to_update,
        'email_changes': email_changes_sorted,
        'to_deactivate': to_deactivate,
        'stats': {
            'total_valid_rows': len(rows) - len(errors),
            'to_create_count': len(to_create),
            'to_update_count': len(to_update),
            'email_change_count': len(email_changes_sorted),
            'to_deactivate_count': len(to_deactivate),
        }
    }


def execute_roster_sync(
    diff: Dict[str, Any],
    deactivate_unlisted: bool = False,
    actor_user: Optional[User] = None,
    ip_address: str = '',
    *,
    approved_email_changes=(),
    skipped_email_changes=(),
    email_change_reason: str = '',
) -> Dict[str, Any]:
    """
    Executes atomic database synchronization for a classified roster diff.
    Creates new users and profiles, updates continuing students, applies superuser-approved
    email changes, optionally deactivates unlisted accounts, writes mandatory ActivityLog
    entries, and schedules cache invalidation on commit.
    """
    approved_user_ids: Set[int] = {item['user_id'] for item in approved_email_changes}
    skipped_by_user_id: Dict[int, Dict[str, Any]] = {
        item['user_id']: item for item in skipped_email_changes
    }
    for item in diff.get('email_changes', []):
        if item['user_id'] not in approved_user_ids and item['user_id'] not in skipped_by_user_id:
            skipped_by_user_id[item['user_id']] = item
    effective_skipped = list(skipped_by_user_id.values())

    if diff.get('import_blocked') or (deactivate_unlisted and (diff.get('errors') or effective_skipped)):
        raise ValidationError('Resolve roster conflicts before syncing.')

    skipped_user_ids: Set[int] = set(skipped_by_user_id.keys())
    effective_to_update = [
        item for item in diff.get('to_update', [])
        if item['user_id'] not in skipped_user_ids
    ]

    created_user_ids: Set[int] = set()
    profile_updated_user_ids: Set[int] = set()
    email_updated_user_ids: Set[int] = set()
    deactivated_count = 0

    programs_by_code: Dict[str, Program] = {
        p.code.lower(): p for p in Program.objects.filter(is_active=True)
    }

    with transaction.atomic():
        # 1. Create new students
        for item in diff.get('to_create', []):
            email = normalize_email(item['email'])
            sid = item.get('student_id', '').strip()
            first_name = item.get('first_name', '').strip()
            last_name = item.get('last_name', '').strip()
            middle_name = item.get('middle_name', '').strip()

            if sid and not User.objects.filter(username=sid).exists():
                username = sid
            else:
                username = build_unique_username_from_email(email)

            digits = re.sub(r'\D', '', sid)
            default_password = f"Univ@{digits}" if digits else "Univ@Student2026!"

            user = User.objects.create_user(
                username=username,
                email=email,
                password=default_password,
                first_name=first_name,
                last_name=last_name,
                is_active=True,
            )

            dept_obj = programs_by_code.get((item.get('department_code') or '').lower())
            course_obj = programs_by_code.get((item.get('course_code') or '').lower())
            if course_obj and not dept_obj and course_obj.department:
                dept_obj = course_obj.department

            UserProfile.objects.create(
                user=user,
                student_id=sid or None,
                middle_name=middle_name,
                department=dept_obj,
                course=course_obj,
                year_level=item.get('year_level', ''),
                section=item.get('section', ''),
                must_change_password=True,
                is_verified=True,
            )
            created_user_ids.add(user.pk)

        # 2. Update existing students (excluding skipped email-change rows; email-only changes stay untouched)
        for item in effective_to_update:
            user = User.objects.get(id=item['user_id'])
            user_updates = []
            if item.get('first_name') and user.first_name != item['first_name']:
                user.first_name = item['first_name']
                user_updates.append('first_name')
            if item.get('last_name') and user.last_name != item['last_name']:
                user.last_name = item['last_name']
                user_updates.append('last_name')
            if user_updates:
                user.save(update_fields=user_updates)

            profile = getattr(user, 'profile', None)
            if not profile:
                profile = UserProfile.objects.create(user=user)

            if item.get('middle_name') and profile.middle_name != item['middle_name']:
                profile.middle_name = item['middle_name']
            if item.get('department_code'):
                dept_obj = programs_by_code.get(item['department_code'].lower())
                if dept_obj:
                    profile.department = dept_obj
            if item.get('course_code'):
                course_obj = programs_by_code.get(item['course_code'].lower())
                if course_obj:
                    profile.course = course_obj
                    if not item.get('department_code') and course_obj.department:
                        profile.department = course_obj.department
            if item.get('year_level') and profile.year_level != item['year_level']:
                profile.year_level = item['year_level']
            if item.get('section') and profile.section != item['section']:
                profile.section = item['section']

            profile.is_verified = True
            profile.save()
            profile_updated_user_ids.add(user.pk)

        # 3. Apply superuser-approved bulk email changes
        batch_id: Optional[str] = None
        if approved_email_changes:
            batch_id = str(uuid.uuid4())
            updated_email_pks = apply_bulk_student_email_changes(
                actor=actor_user,
                approved_items=approved_email_changes,
                reason=email_change_reason,
                ip_address=ip_address,
                batch_id=batch_id,
            )
            email_updated_user_ids.update(updated_email_pks)

        # 4. Deactivate unlisted students if selected and safe
        if deactivate_unlisted and not diff.get('errors') and not effective_skipped:
            unlisted_ids = [u['user_id'] for u in diff.get('to_deactivate', [])]
            if unlisted_ids:
                deactivated_count = User.objects.filter(
                    id__in=unlisted_ids, is_active=True, is_staff=False, is_superuser=False,
                ).update(is_active=False)

        # 5. Mandatory Audit Log (errors abort and roll back the transaction)
        summary_metadata: Dict[str, Any] = {
            'created_count': len(created_user_ids),
            'updated_count': len(profile_updated_user_ids),
            'email_updated_count': len(email_updated_user_ids),
            'email_skipped_count': len(effective_skipped),
            'deactivated_count': deactivated_count,
            'deactivate_unlisted': deactivate_unlisted,
        }
        if batch_id:
            summary_metadata['batch_id'] = batch_id
            summary_metadata['email_change_reason'] = redact_email_reason(email_change_reason)

        ActivityLog.objects.create(
            user=actor_user,
            action='import',
            resource_type='StudentRoster',
            description=(
                f"Roster synchronized: {len(created_user_ids)} created, "
                f"{len(profile_updated_user_ids)} updated, "
                f"{len(email_updated_user_ids)} email(s) updated, "
                f"{len(effective_skipped)} email(s) skipped, "
                f"{deactivated_count} deactivated."
            ),
            ip_address=ip_address or None,
            metadata=summary_metadata,
        )

        # 6. Clear cache only after transaction commits
        transaction.on_commit(cache.clear)

    return {
        'created_count': len(created_user_ids),
        'updated_count': len(profile_updated_user_ids),
        'email_updated_count': len(email_updated_user_ids),
        'email_skipped_count': len(effective_skipped),
        'deactivated_count': deactivated_count,
        'total_synced': len(created_user_ids | profile_updated_user_ids | email_updated_user_ids),
    }

