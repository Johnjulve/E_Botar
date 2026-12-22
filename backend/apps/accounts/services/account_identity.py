"""Validate account identities for roster sync and reviewed student email changes."""

import re
from collections import Counter, defaultdict

from allauth.account.models import EmailAddress
from allauth.socialaccount.models import SocialAccount
from django.contrib.auth.models import User
from django.core.exceptions import PermissionDenied, ValidationError
from django.core.validators import validate_email
from django.db import connection, transaction
from django.db.models import Q

from apps.accounts.models import UserProfile
from apps.common.models import ActivityLog


EMAIL_CHANGE_REASON_MAX_LENGTH = 250
_ROSTER_SYNC_BATCH_LOCK_KEY = '__ebotar_roster_sync_batch__'


def normalize_student_id(raw) -> str:
    """Normalize nine-digit student numbers to the stored YYYY-NNNNN format."""
    value = '' if raw is None else str(raw).strip()
    digits = re.sub(r'\D', '', value)
    return f'{digits[:4]}-{digits[4:]}' if len(digits) == 9 else value


def normalize_email(raw) -> str:
    return (raw or '').strip().casefold()


def validate_email_change_reason(reason) -> str:
    if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= EMAIL_CHANGE_REASON_MAX_LENGTH:
        raise ValidationError('Enter a reason between 1 and 250 characters.')
    return reason.strip()


def validate_new_student_email(new_email) -> str:
    if not isinstance(new_email, str):
        raise ValidationError('Enter a valid new email address.')
    if not new_email.strip().isascii():
        raise ValidationError('Use only ASCII characters in the new email address.')
    email = normalize_email(new_email)
    if len(email) > User._meta.get_field('email').max_length:
        raise ValidationError('The new email address is too long.')
    validate_email(email)
    return email


def redact_email_reason(reason) -> str:
    return re.sub(r'\S*@\S*', '[email]', reason.strip())


def mask_email(email) -> str:
    local, _, domain = email.partition('@')
    return f'{local[:1]}***@{domain[:1]}***' if email else ''


_masked_email = mask_email


def lock_email_destinations(emails) -> None:
    """Acquire deterministic PostgreSQL advisory xact locks for destination emails."""
    targets = sorted({normalize_email(e) for e in emails if isinstance(e, str) and e.strip()} - {''})
    if not targets or connection.vendor != 'postgresql':
        return
    with connection.cursor() as cursor:
        cursor.execute(
            'SELECT pg_advisory_xact_lock(hashtextextended(email, 0)) FROM unnest(%s::text[]) AS email',
            [targets],
        )


def _validate_email_change(current_email, new_email, reason, confirmed):
    if confirmed is not True:
        raise ValidationError('Confirm the email change before saving.')
    if not isinstance(current_email, str):
        raise ValidationError('The current email is required. Refresh the student record.')
    cleaned_reason = validate_email_change_reason(reason)
    email = validate_new_student_email(new_email)
    return email, cleaned_reason


def _email_in_use(queryset, email, field='email'):
    # DB case-insensitive matching can miss Unicode expansions in legacy addresses.
    # Compare those using the roster identity policy without changing the destination.
    email = normalize_email(email)
    pattern = rf'^\s*{re.escape(email)}\s*$'
    candidates = queryset.filter(
        Q(**{f'{field}__iregex': pattern}) | Q(**{f'{field}__regex': r'[^ -~]'})
    ).values_list(field, flat=True)
    return any(isinstance(value, str) and normalize_email(value) == email for value in candidates.iterator())


def check_email_ownership(email, *, student=None, owner=None):
    """Check all email stores, allowing an explicitly identified owner's existing records."""
    email = normalize_email(email)
    users = User.objects.all()
    addresses = EmailAddress.objects.all()
    google = SocialAccount.objects.filter(provider='google')
    if owner is not None:
        users = users.exclude(pk=owner.pk)
        addresses = addresses.exclude(user_id=owner.pk)
        google = google.exclude(user_id=owner.pk)

    if _email_in_use(users, email):
        raise ValidationError('This email address is already in use.')
    if (student is not None and EmailAddress.objects.filter(user=student).exists()) or _email_in_use(
        addresses, email
    ):
        raise ValidationError('Review the existing sign-in email association before making this change.')
    if (student is not None and SocialAccount.objects.filter(provider='google', user=student).exists()) or _email_in_use(
        google, email, 'extra_data__email'
    ):
        raise ValidationError('Review the linked Google account before making this change.')


@transaction.atomic
def change_student_email(*, profile_id, actor, current_email, new_email, reason, confirmed, ip_address):
    """Apply a reviewed correction without changing passwords, roles, or linked logins."""
    if not actor.is_superuser:
        raise PermissionDenied
    email, cleaned_reason = _validate_email_change(current_email, new_email, reason, confirmed)
    # User.email has no unique constraint. Serialize corrections to the same destination.
    lock_email_destinations([email])
    student = User.objects.select_for_update().get(profile__pk=profile_id)
    if student.is_staff or student.is_superuser:
        raise ValidationError('Only student email addresses can be changed here.')
    previous = student.email.strip().lower()
    if previous != current_email.strip().lower():
        raise ValidationError('The current email has changed. Refresh the student record and try again.')
    if email == previous:
        raise ValidationError('The new email must differ from the current email.')
    check_email_ownership(email, student=student)
    student.email = email
    student.save(update_fields=['email'])
    ActivityLog.objects.create(
        user=actor, action='update', resource_type='User', resource_id=student.pk,
        description='Administrator corrected a student email address.',
        ip_address=ip_address,
        metadata={
            'operation': 'change_email',
            'reason': redact_email_reason(cleaned_reason),
            'old_email': mask_email(previous),
            'new_email': mask_email(email),
        },
    )
    return email


def apply_bulk_student_email_changes(*, actor, approved_items, reason, ip_address, batch_id) -> list[int]:
    """Apply superuser-approved student email changes atomically inside the roster sync transaction."""
    if not actor or not actor.is_superuser:
        raise PermissionDenied
    cleaned_reason = validate_email_change_reason(reason)
    redacted_reason = redact_email_reason(cleaned_reason)

    updated_ids: list[int] = []
    for item in sorted(approved_items, key=lambda entry: entry['user_id']):
        new_email = validate_new_student_email(item['new_email'])
        try:
            # PostgreSQL cannot apply FOR UPDATE to the nullable side of a profile outer join.
            student = User.objects.select_for_update().get(pk=item['user_id'])
        except User.DoesNotExist as exc:
            raise ValidationError(
                'One or more approved student accounts no longer exist. Preview the file again before syncing.'
            ) from exc

        if not student.is_active:
            raise ValidationError('Inactive student accounts cannot be updated through roster email sync.')
        if student.is_staff or student.is_superuser:
            raise ValidationError('Only student email addresses can be changed here.')

        profile = UserProfile.objects.select_for_update().filter(user_id=student.pk).first()
        expected_student_id = normalize_student_id(item['student_id'])
        if not profile or normalize_student_id(profile.student_id) != expected_student_id:
            raise ValidationError(
                'A student identity changed before sync completed. Preview the file again before syncing.'
            )

        previous = normalize_email(student.email)
        if previous != normalize_email(item['current_email']):
            raise ValidationError(
                'The current email has changed. Preview the file again before syncing.'
            )
        if new_email == previous:
            raise ValidationError('The new email must differ from the current email.')

        check_email_ownership(new_email, student=student)
        student.email = new_email
        student.save(update_fields=['email'])
        ActivityLog.objects.create(
            user=actor,
            action='update',
            resource_type='User',
            resource_id=student.pk,
            description='Administrator corrected a student email address via roster sync.',
            ip_address=ip_address or None,
            metadata={
                'operation': 'change_email',
                'source': 'roster_sync',
                'batch_id': batch_id,
                'student_id': expected_student_id,
                'reason': redacted_reason,
                'old_email': mask_email(previous),
                'new_email': mask_email(new_email),
            },
        )
        updated_ids.append(student.pk)

    return updated_ids


_REVIEW_MESSAGES = {
    'duplicate_email': 'Duplicate email address in the uploaded file.',
    'duplicate_student_id': 'Duplicate Student ID in the uploaded file.',
    'ambiguous_identity': 'Multiple accounts match this identity. Review the accounts before syncing.',
    'protected_account': 'This identity cannot be managed through student roster sync.',
    'identity_conflict': 'Student ID and email must identify the same existing student.',
    'email_change_requires_review': 'A change to the registered email requires separate review.',
    'inactive_account': 'Reactivating an account requires separate review.',
    'invalid_email': 'Use a valid ASCII email address.',
    'google_account_requires_review': 'Review the linked Google account before making this change.',
    'allauth_email_requires_review': 'Review the existing sign-in email association before making this change.',
}


def lock_existing_identities(rows, deactivate_unlisted, lock_emails=()):
    """Lock roster batch, destinations, and affected rows in a consistent order before reading the snapshot."""
    if connection.vendor == 'postgresql':
        with connection.cursor() as cursor:
            cursor.execute(
                'SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                [_ROSTER_SYNC_BATCH_LOCK_KEY],
            )
    emails = (
        {normalize_email(row.get('email')) for row in rows}
        | {normalize_email(email) for email in lock_emails if isinstance(email, str)}
    ) - {''}
    lock_email_destinations(emails)
    numbers = {normalize_student_id(row.get('student_id')) for row in rows} - {''}
    candidates = User.objects.values_list(
        'id', 'email', 'profile__student_id', 'is_active', 'is_staff', 'is_superuser',
    )
    ids = [
        pk for pk, email, number, active, staff, admin in candidates.iterator()
        if normalize_email(email) in emails or normalize_student_id(number) in numbers
        or (deactivate_unlisted and active and not staff and not admin)
    ]
    # PostgreSQL cannot lock the nullable side of a profile outer join.
    list(User.objects.filter(pk__in=ids).order_by('pk').select_for_update().values_list('pk', flat=True))
    list(UserProfile.objects.filter(user_id__in=ids).order_by('pk').select_for_update().values_list('pk', flat=True))


class AccountIdentityIndex:
    """Match a batch by both keys. Count invalid rows too so duplicates never partially import."""

    def __init__(self, users, rows, *, allow_email_changes=False):
        self.allow_email_changes = bool(allow_email_changes)
        self.email_counts = Counter(normalize_email(row.get('email')) for row in rows)
        self.number_counts = Counter(normalize_student_id(row.get('student_id')) for row in rows)
        self.by_email = defaultdict(list)
        self.by_number = defaultdict(list)
        self._google_user_ids = None
        self._google_emails = None
        self._allauth_user_ids = None
        self._allauth_emails = None
        for user in users:
            email = normalize_email(user.email)
            number = normalize_student_id(getattr(getattr(user, 'profile', None), 'student_id', None))
            if email:
                self.by_email[email].append(user)
            if number:
                self.by_number[number].append(user)

    def _ensure_linked_identities_loaded(self):
        if self._google_user_ids is not None:
            return
        allauth_user_ids = set()
        allauth_emails = set()
        for user_id, email in EmailAddress.objects.values_list('user_id', 'email'):
            if user_id is not None:
                allauth_user_ids.add(user_id)
            normalized = normalize_email(email)
            if normalized:
                allauth_emails.add(normalized)

        google_user_ids = set()
        google_emails = set()
        for user_id, extra_data in SocialAccount.objects.filter(provider='google').values_list('user_id', 'extra_data'):
            if user_id is not None:
                google_user_ids.add(user_id)
            if isinstance(extra_data, dict):
                raw_google_email = extra_data.get('email')
                if isinstance(raw_google_email, str):
                    normalized = normalize_email(raw_google_email)
                    if normalized:
                        google_emails.add(normalized)

        self._allauth_user_ids = allauth_user_ids
        self._allauth_emails = allauth_emails
        self._google_user_ids = google_user_ids
        self._google_emails = google_emails

    def resolve(self, row):
        """Return (matched_user, blocking_error, is_email_change)."""
        email = normalize_email(row.get('email'))
        number = normalize_student_id(row.get('student_id'))
        email_matches = self.by_email.get(email, [])
        number_matches = self.by_number.get(number, [])
        if email and self.email_counts[email] > 1:
            code = 'duplicate_email'
        elif number and self.number_counts[number] > 1:
            code = 'duplicate_student_id'
        elif len(email_matches) > 1 or len(number_matches) > 1:
            code = 'ambiguous_identity'
        elif any(user.is_staff or user.is_superuser for user in email_matches + number_matches):
            code = 'protected_account'
        elif number_matches and not email_matches:
            matched_user = number_matches[0]
            if not matched_user.is_active:
                code = 'inactive_account'
            elif row.get('errors'):
                code = 'email_change_requires_review'
            else:
                raw_email = row.get('raw_email', row.get('email', ''))
                try:
                    validated_email = validate_new_student_email(raw_email)
                except ValidationError:
                    code = 'invalid_email'
                else:
                    if not self.allow_email_changes:
                        code = 'email_change_requires_review'
                    else:
                        self._ensure_linked_identities_loaded()
                        if matched_user.id in self._google_user_ids or validated_email in self._google_emails:
                            code = 'google_account_requires_review'
                        elif matched_user.id in self._allauth_user_ids or validated_email in self._allauth_emails:
                            code = 'allauth_email_requires_review'
                        else:
                            return matched_user, None, True
        elif email_matches != number_matches:
            code = 'identity_conflict'
        elif email_matches and not email_matches[0].is_active:
            code = 'inactive_account'
        elif email_matches:
            return email_matches[0], None, False
        else:
            raw_email = row.get('raw_email', row.get('email', ''))
            try:
                validated_email = validate_new_student_email(raw_email)
            except ValidationError:
                if row.get('errors') or row.get('error'):
                    return None, None, False
                code = 'invalid_email'
            else:
                self._ensure_linked_identities_loaded()
                if validated_email in self._google_emails:
                    code = 'google_account_requires_review'
                elif validated_email in self._allauth_emails:
                    code = 'allauth_email_requires_review'
                else:
                    return None, None, False

        return None, {
            'row_number': row.get('row_number'),
            'student_id': number,
            'email': email,
            'name': row.get('name') or f"{row.get('first_name', '')} {row.get('last_name', '')}".strip(),
            'code': code,
            'errors': [*row.get('errors', []), _REVIEW_MESSAGES[code]],
        }, False
