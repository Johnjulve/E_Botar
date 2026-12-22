"""HTTP endpoints for student roster exports, previews and imports."""

from itertools import chain

from django.contrib.auth.models import User
from django.core.exceptions import (
    PermissionDenied as DjangoPermissionDenied,
    ValidationError as DjangoValidationError,
)
from django.db import transaction
from django.views.decorators.cache import cache_control
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.common.core.utils import get_client_ip
from apps.common.http.permissions import IsStaffOrSuperUser, IsSuperUser
from apps.common.http.streaming import stream_csv_response
from apps.common.http.throttling import enforce_scope_throttle
from apps.common.models import ActivityLog

from ..services.roster_sync import (
    RosterPreviewError,
    StudentRosterParser,
    build_roster_preview_token,
    classify_roster_diff,
    execute_roster_sync,
    parse_and_validate_email_approvals,
    reconcile_email_approvals,
    validate_roster_preview_token,
)


_ROSTER_COLUMNS = (
    ('Student ID', 'profile__student_id'),
    ('Email', 'email'),
    ('First Name', 'first_name'),
    ('Middle Name', 'profile__middle_name'),
    ('Last Name', 'last_name'),
    ('Department', 'profile__department_id'),
    ('Course', 'profile__course_id'),
    ('Year Level', 'profile__year_level'),
    ('Section', 'profile__section'),
)


def _spreadsheet_text(value):
    """Prevent student-supplied text from being interpreted as a formula."""
    if value and value.lstrip().startswith(('=', '+', '-', '@')):
        return "'" + value
    return value


@api_view(['GET'])
@permission_classes([IsAuthenticated, IsSuperUser])
@cache_control(private=True, no_store=True)
def student_roster_export(request):
    """Export every active student, including accounts with missing profile fields."""
    headers, fields = zip(*_ROSTER_COLUMNS)
    students = (
        User.objects.filter(is_active=True, is_staff=False, is_superuser=False)
        .order_by('pk')
        .values_list(*fields)
        .iterator()
    )
    first = next(students, None)
    if first is None:
        return Response(status=status.HTTP_204_NO_CONTENT)

    ActivityLog.objects.create(
        user=request.user,
        action='read',
        resource_type='StudentRoster',
        description='Requested active student roster CSV export.',
        ip_address=get_client_ip(request),
        metadata={'operation': 'export'},
    )
    rows = (map(_spreadsheet_text, row) for row in chain((first,), students))
    return stream_csv_response(chain((headers,), rows), 'active_student_roster.csv')


def _parse_roster_upload(request):
    uploaded_file = request.FILES.get('file')
    if not uploaded_file:
        raise ValidationError({'error': 'A valid spreadsheet file (.xlsx or .csv) is required.'})

    valid_rows, error_rows = StudentRosterParser().parse_file(uploaded_file, uploaded_file.name)
    return uploaded_file.name, valid_rows, error_rows


def _validation_error_message(exc: DjangoValidationError) -> str:
    if hasattr(exc, 'messages') and exc.messages:
        return exc.messages[0]
    return str(exc)


@api_view(['POST'])
@permission_classes([IsAuthenticated, IsStaffOrSuperUser])
def student_roster_preview(request):
    """
    Dry-run endpoint for student roster synchronization.
    Parses uploaded .xlsx or .csv, validates formatting, and calculates diffs
    without mutating the database.
    """
    enforce_scope_throttle(
        request,
        student_roster_preview,
        scope='roster_preview',
        message='Too many roster preview requests. Please wait a moment before trying again.',
    )

    filename, valid_rows, error_rows = _parse_roster_upload(request)

    if not valid_rows and error_rows and error_rows[0].get('field') in ('format', 'dependency', 'file', 'header'):
        return Response(
            {
                'error': error_rows[0]['error'],
                'errors': error_rows,
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    can_approve_emails = bool(request.user.is_superuser)
    diff = classify_roster_diff(
        valid_rows,
        error_rows,
        allow_email_changes=can_approve_emails,
    )

    email_changes_preview = [
        {
            'row_number': item['row_number'],
            'student_id': item['student_id'],
            'name': item['name'],
            'current_email': item['current_email'],
            'new_email': item['new_email'],
            'eligible': item['eligible'],
            'requires_confirmation': item['requires_confirmation'],
            'has_profile_changes': item['has_profile_changes'],
            'profile_changes': item['profile_changes'],
        }
        for item in diff['email_changes']
    ]

    preview_token = build_roster_preview_token(
        actor=request.user,
        valid_rows=valid_rows,
        error_rows=error_rows,
        diff=diff,
    )

    return Response(
        {
            'filename': filename,
            'preview_token': preview_token,
            'import_blocked': diff['import_blocked'],
            'requires_email_approval': bool(diff['email_changes']),
            'can_approve_email_changes': can_approve_emails,
            'stats': {
                'total_rows': len(valid_rows) + len(error_rows),
                'valid_count': diff['stats']['total_valid_rows'],
                'error_count': len(diff['errors']),
                'to_create_count': diff['stats']['to_create_count'],
                'to_update_count': diff['stats']['to_update_count'],
                'email_change_count': diff['stats']['email_change_count'],
                'to_deactivate_count': diff['stats']['to_deactivate_count'],
            },
            'errors': diff['errors'],
            'preview': {
                'to_create': diff['to_create'][:100],
                'to_update': diff['to_update'][:100],
                'email_changes': email_changes_preview,
                'to_deactivate': diff['to_deactivate'],
            },
        },
        status=status.HTTP_200_OK,
    )


@api_view(['POST'])
@permission_classes([IsAuthenticated, IsStaffOrSuperUser])
def student_roster_import(request):
    """
    Atomic execution endpoint for student roster synchronization.
    Parses uploaded file, executes creates/updates/approved email changes within a single
    database transaction, flags must_change_password=True for new accounts, writes mandatory
    ActivityLog entries, and clears cache on commit.
    """
    enforce_scope_throttle(
        request,
        student_roster_import,
        scope='roster_import',
        message='A roster import was recently processed or is currently running. Please wait a moment.',
    )

    try:
        approval_request = parse_and_validate_email_approvals(
            request.data,
            is_superuser=bool(request.user.is_superuser),
        )
    except DjangoPermissionDenied as exc:
        return Response(
            {'error': str(exc) or 'Only superusers can approve or apply bulk email changes.'},
            status=status.HTTP_403_FORBIDDEN,
        )
    except DjangoValidationError as exc:
        return Response({'error': _validation_error_message(exc)}, status=status.HTTP_400_BAD_REQUEST)

    _, valid_rows, error_rows = _parse_roster_upload(request)

    deactivate_unlisted_raw = request.data.get('deactivate_unlisted', 'false')
    deactivate_unlisted = str(deactivate_unlisted_raw).lower() in ('true', '1', 'yes')
    raw_preview_token = request.data.get('preview_token')

    if not valid_rows:
        return Response(
            {
                'error': 'No valid student records were found in the uploaded file.',
                'errors': error_rows,
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    response_errors = error_rows
    try:
        with transaction.atomic():
            lock_emails = [item['new_email'] for item in approval_request['approved']]
            diff = classify_roster_diff(
                valid_rows,
                error_rows,
                for_update=True,
                deactivate_unlisted=deactivate_unlisted,
                allow_email_changes=bool(request.user.is_superuser),
                lock_emails=lock_emails,
            )
            response_errors = diff['errors']

            has_token = 'preview_token' in request.data and raw_preview_token not in (None, '')
            if has_token:
                validate_roster_preview_token(
                    token=raw_preview_token,
                    actor=request.user,
                    valid_rows=valid_rows,
                    error_rows=error_rows,
                    diff=diff,
                    check_deactivation=deactivate_unlisted,
                )
            else:
                if diff['import_blocked']:
                    return Response(
                        {
                            'error': 'Resolve identity conflicts before syncing the roster.',
                            'errors': diff['errors'],
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if deactivate_unlisted and diff['errors']:
                    return Response(
                        {
                            'error': 'Correct all invalid rows before deactivating unlisted students.',
                            'errors': diff['errors'],
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                return Response(
                    {
                        'code': 'roster_preview_stale',
                        'error': (
                            'A current roster preview is required before importing student records. '
                            'Please preview the roster before continuing.'
                        ),
                        'errors': diff['errors'],
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if diff['import_blocked']:
                return Response(
                    {
                        'error': 'Resolve identity conflicts before syncing the roster.',
                        'errors': diff['errors'],
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            approved_items, skipped_items = reconcile_email_approvals(diff, approval_request)

            if deactivate_unlisted and (diff['errors'] or skipped_items):
                message = (
                    'Approve all proposed email changes before deactivating unlisted students.'
                    if skipped_items and not diff['errors']
                    else 'Correct all invalid rows before deactivating unlisted students.'
                )
                return Response({'error': message, 'errors': diff['errors']}, status=status.HTTP_400_BAD_REQUEST)

            skipped_user_ids = {item['user_id'] for item in skipped_items}
            effective_to_update = [
                item for item in diff['to_update']
                if item['user_id'] not in skipped_user_ids
            ]
            has_deactivations = bool(deactivate_unlisted and diff['to_deactivate'])
            if (
                skipped_items
                and not diff['to_create']
                and not effective_to_update
                and not approved_items
                and not has_deactivations
            ):
                return Response(
                    {
                        'error': (
                            'No permitted roster changes were selected. '
                            'Approve at least one email change or include other valid updates.'
                        ),
                        'errors': diff['errors'],
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            result = execute_roster_sync(
                diff=diff,
                deactivate_unlisted=deactivate_unlisted,
                actor_user=request.user,
                ip_address=get_client_ip(request),
                approved_email_changes=approved_items,
                skipped_email_changes=skipped_items,
                email_change_reason=approval_request['reason'],
            )
    except RosterPreviewError as exc:
        return Response(
            {'code': exc.code, 'error': exc.message, 'errors': response_errors},
            status=exc.http_status,
        )
    except DjangoPermissionDenied as exc:
        return Response(
            {'error': str(exc) or 'Only superusers can approve or apply bulk email changes.'},
            status=status.HTTP_403_FORBIDDEN,
        )
    except DjangoValidationError as exc:
        return Response(
            {'error': _validation_error_message(exc), 'errors': response_errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    return Response(
        {
            'message': 'Student roster synchronized successfully.',
            'created_count': result['created_count'],
            'updated_count': result['updated_count'],
            'email_updated_count': result['email_updated_count'],
            'email_skipped_count': result['email_skipped_count'],
            'deactivated_count': result['deactivated_count'],
            'total_synced': result['total_synced'],
            'errors_count': len(error_rows),
            'errors': error_rows,
        },
        status=status.HTTP_200_OK,
    )
