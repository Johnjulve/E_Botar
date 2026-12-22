"""Regression tests for Checkpoint 2.4 — Controlled Bulk Email Updates via Roster Sync."""

import base64
import csv
import io
import json
from unittest.mock import patch

import openpyxl
from allauth.account.models import EmailAddress
from allauth.socialaccount.models import SocialAccount
from django.contrib.auth.models import User
from django.core import signing
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection, transaction
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APITestCase

from apps.accounts.models import Program, UserProfile
from apps.accounts.services.account_identity import (
    change_student_email,
    check_email_ownership,
    lock_existing_identities,
)
from apps.accounts.services.roster_sync import (
    ROSTER_PREVIEW_TOKEN_SALT,
    classify_roster_diff,
    execute_roster_sync,
)
from apps.common.models import ActivityLog


@override_settings(CACHES={'default': {
    'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
    'LOCATION': 'roster-email-changes-tests',
}})
class BulkRosterEmailChangesTests(APITestCase):
    header = 'Student ID,Email,First Name,Last Name,Course,Year Level,Section'

    @classmethod
    def setUpTestData(cls):
        cls.dept = Program.objects.create(
            name='College of Computing and Information Sciences',
            code='CCIS',
            program_type=Program.ProgramType.DEPARTMENT,
            is_active=True,
        )
        cls.course = Program.objects.create(
            name='Bachelor of Science in Computer Science',
            code='BSCS',
            program_type=Program.ProgramType.COURSE,
            department=cls.dept,
            is_active=True,
        )
        cls.admin = User.objects.create_user(
            username='superadmin',
            email='superadmin@snsu.edu.ph',
            password='AdminPassword123!',
            is_superuser=True,
            is_staff=True,
        )
        UserProfile.objects.create(user=cls.admin, student_id='2026-00001')

        cls.staff = User.objects.create_user(
            username='staffuser',
            email='staff@snsu.edu.ph',
            password='StaffPassword123!',
            is_staff=True,
        )
        UserProfile.objects.create(user=cls.staff, student_id='2026-00002')

        cls.ana = User.objects.create_user(
            username='2026-10001',
            email='Ana.Old@snsu.edu.ph',
            password='StudentPassword123!',
            first_name='Ana',
            last_name='Cruz',
        )
        cls.ana_profile = UserProfile.objects.create(
            user=cls.ana,
            student_id='2026-10001',
            department=cls.dept,
            course=cls.course,
            year_level='1st Year',
            section='A',
            is_verified=False,
        )

        cls.ben = User.objects.create_user(
            username='2026-10002',
            email='ben.old@snsu.edu.ph',
            password='BenPassword123!',
            first_name='Ben',
            last_name='Diaz',
        )
        cls.ben_profile = UserProfile.objects.create(
            user=cls.ben,
            student_id='2026-10002',
            department=cls.dept,
            course=cls.course,
            year_level='2nd Year',
            section='B',
            is_verified=True,
        )

        cls.inactive = User.objects.create_user(
            username='2026-10003',
            email='inactive@snsu.edu.ph',
            password='InactivePassword123!',
            first_name='Ina',
            last_name='Ctive',
            is_active=False,
        )
        UserProfile.objects.create(
            user=cls.inactive,
            student_id='2026-10003',
            department=cls.dept,
            course=cls.course,
            year_level='1st Year',
            section='A',
        )

    def setUp(self):
        cache.clear()
        self.client.force_authenticate(user=self.admin)

    def _build_upload(self, *rows, excel=False):
        if excel:
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.append(self.header.split(','))
            for line in rows:
                ws.append(line.split(','))
            buf = io.BytesIO()
            wb.save(buf)
            return SimpleUploadedFile('roster.xlsx', buf.getvalue())
        content = '\n'.join((self.header, *rows)).encode('utf-8')
        return SimpleUploadedFile('roster.csv', content, content_type='text/csv')

    def _post_roster(self, action, *rows, prefix='/api/v1/auth/', excel=False, extra=None):
        cache.clear()
        data = {'file': self._build_upload(*rows, excel=excel)}
        if extra:
            data.update(extra)
        return self.client.post(f'{prefix}students/roster-{action}/', data)

    def _approval_payload(
        self,
        items,
        reason='Registrar email correction batch',
        confirmed='true',
        apply_flag='true',
        preview_token=None,
    ):
        payload = {
            'apply_email_changes': apply_flag,
            'email_changes_confirmed': confirmed,
            'email_change_reason': reason,
            'approved_email_changes': json.dumps(items),
        }
        if preview_token is not None:
            payload['preview_token'] = preview_token
        return payload

    def _get_preview_token(self, *rows, prefix='/api/v1/auth/', excel=False):
        preview = self._post_roster('preview', *rows, prefix=prefix, excel=excel)
        self.assertEqual(preview.status_code, 200)
        token = preview.data.get('preview_token')
        self.assertTrue(isinstance(token, str) and token)
        return token

    @staticmethod
    def _account_snapshot():
        return list(
            User.objects.order_by('pk').values_list(
                'pk', 'username', 'email', 'password', 'first_name', 'last_name',
                'is_active', 'is_staff', 'is_superuser',
                'profile__student_id', 'profile__year_level', 'profile__section', 'profile__is_verified',
            )
        )

    # ------------------------------------------------------------------
    # 1-15: Preview & Classification
    # ------------------------------------------------------------------

    def test_preview_classifies_eligible_unchanged_and_case_normalized_emails(self):
        # 1. Eligible email change (also verifies case normalization of incoming new email)
        row_change = '2026-10001,  Ana.New@SNSU.EDU.PH ,Ana,Cruz,BSCS,1,A'
        # 2 & 3. Unchanged email with different casing
        row_same_case = '2026-10002,BEN.OLD@SNSU.EDU.PH,Ben,Diaz,BSCS,2,B'

        res = self._post_roster('preview', row_change, row_same_case)
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.data['import_blocked'])
        self.assertTrue(res.data['requires_email_approval'])
        self.assertTrue(res.data['can_approve_email_changes'])
        self.assertEqual(res.data['stats']['email_change_count'], 1)
        self.assertEqual(res.data['stats']['to_update_count'], 0)
        self.assertEqual(res.data['stats']['to_deactivate_count'], 0)

        change = res.data['preview']['email_changes'][0]
        self.assertNotIn('user_id', change)
        self.assertEqual(change['row_number'], 2)
        self.assertEqual(change['student_id'], '2026-10001')
        self.assertEqual(change['name'], 'Ana Cruz')
        self.assertEqual(change['current_email'], 'Ana.Old@snsu.edu.ph')
        self.assertEqual(change['new_email'], 'ana.new@snsu.edu.ph')
        self.assertTrue(change['eligible'])
        self.assertTrue(change['requires_confirmation'])
        self.assertFalse(change['has_profile_changes'])
        self.assertEqual(change['profile_changes'], {})

        # Unchanged-only upload produces email_change_count == 0
        res_same = self._post_roster('preview', '2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,1,A')
        self.assertEqual(res_same.status_code, 200)
        self.assertFalse(res_same.data['requires_email_approval'])
        self.assertEqual(res_same.data['stats']['email_change_count'], 0)
        self.assertEqual(res_same.data['preview']['email_changes'], [])

    def test_preview_blocks_ownership_conflicts_protected_inactive_duplicates_and_swaps(self):
        cases = [
            ('owned_by_another_student', ('2026-10001,ben.old@snsu.edu.ph,Ana,Cruz,BSCS,1,A',), 'identity_conflict'),
            ('owned_by_staff', ('2026-10001,staff@snsu.edu.ph,Ana,Cruz,BSCS,1,A',), 'protected_account'),
            ('owned_by_admin', ('2026-10001,superadmin@snsu.edu.ph,Ana,Cruz,BSCS,1,A',), 'protected_account'),
            ('owned_by_inactive', ('2026-10001,inactive@snsu.edu.ph,Ana,Cruz,BSCS,1,A',), 'identity_conflict'),
            ('inactive_student_email_change', ('2026-10003,fresh@snsu.edu.ph,Ina,Ctive,BSCS,1,A',), 'inactive_account'),
            ('duplicate_incoming_emails', (
                '2026-10001,shared@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
                '2026-10002,SHARED@snsu.edu.ph,Ben,Diaz,BSCS,2,B',
            ), 'duplicate_email'),
            ('duplicate_student_ids', (
                '2026-10001,ana1@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
                '202610001,ana2@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
            ), 'duplicate_student_id'),
            ('missing_id_existing_email', (',ana.old@snsu.edu.ph,Ana,Cruz,BSCS,1,A',), 'identity_conflict'),
            ('two_students_swapping_emails', (
                '2026-10001,ben.old@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
                '2026-10002,ana.old@snsu.edu.ph,Ben,Diaz,BSCS,2,B',
            ), 'identity_conflict'),
        ]
        for label, rows, expected_code in cases:
            with self.subTest(case=label):
                res = self._post_roster('preview', *rows)
                self.assertEqual(res.status_code, 200)
                self.assertTrue(res.data['import_blocked'])
                self.assertEqual(res.data['stats']['email_change_count'], 0)
                self.assertTrue(any(err.get('code') == expected_code for err in res.data['errors']))

    def test_preview_blocks_google_and_allauth_linked_accounts_and_destinations(self):
        # Google linked to student
        SocialAccount.objects.create(
            user=self.ana, provider='google', uid='ana-google-uid', extra_data={'email': 'ana.old@snsu.edu.ph'}
        )
        res = self._post_roster('preview', '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A')
        self.assertTrue(res.data['import_blocked'])
        self.assertEqual(res.data['errors'][0]['code'], 'google_account_requires_review')
        SocialAccount.objects.all().delete()

        # Destination reserved by another user's Google extra_data email
        SocialAccount.objects.create(
            user=self.staff, provider='google', uid='staff-google-uid', extra_data={'email': 'Reserved@snsu.edu.ph'}
        )
        res = self._post_roster('preview', '2026-10001,reserved@snsu.edu.ph,Ana,Cruz,BSCS,1,A')
        self.assertTrue(res.data['import_blocked'])
        self.assertEqual(res.data['errors'][0]['code'], 'google_account_requires_review')
        SocialAccount.objects.all().delete()

        # allauth EmailAddress on student
        EmailAddress.objects.create(user=self.ana, email='ana.old@snsu.edu.ph', verified=True)
        res = self._post_roster('preview', '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A')
        self.assertTrue(res.data['import_blocked'])
        self.assertEqual(res.data['errors'][0]['code'], 'allauth_email_requires_review')
        EmailAddress.objects.all().delete()

        # allauth EmailAddress reserving destination email on another user
        EmailAddress.objects.create(user=self.staff, email='Taken@snsu.edu.ph', verified=True)
        res = self._post_roster('preview', '2026-10001,taken@snsu.edu.ph,Ana,Cruz,BSCS,1,A')
        self.assertTrue(res.data['import_blocked'])
        self.assertEqual(res.data['errors'][0]['code'], 'allauth_email_requires_review')

    def test_student_with_both_academic_and_email_changes_counts_once_in_total_synced(self):
        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,2,C'
        preview = self._post_roster('preview', row)
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.data['stats']['email_change_count'], 1)
        self.assertEqual(preview.data['stats']['to_update_count'], 1)
        email_item = preview.data['preview']['email_changes'][0]
        self.assertTrue(email_item['has_profile_changes'])
        self.assertIn('year_level', email_item['profile_changes'])
        self.assertIn('section', email_item['profile_changes'])
        self.assertTrue(preview.data['preview']['to_update'][0]['has_email_change'])

        imp = self._post_roster(
            'import',
            row,
            extra=self._approval_payload(
                [{
                    'student_id': '2026-10001',
                    'current_email': 'Ana.Old@snsu.edu.ph',
                    'new_email': 'ana.new@snsu.edu.ph',
                }],
                preview_token=preview.data['preview_token'],
            ),
        )
        self.assertEqual(imp.status_code, 200)
        self.assertEqual(imp.data['updated_count'], 1)
        self.assertEqual(imp.data['email_updated_count'], 1)
        self.assertEqual(imp.data['total_synced'], 1)

        self.ana.refresh_from_db()
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana.email, 'ana.new@snsu.edu.ph')
        self.assertEqual(self.ana_profile.year_level, '2nd Year')
        self.assertEqual(self.ana_profile.section, 'C')

    def test_preview_returns_all_over_100_proposed_email_changes_and_rejects_non_ascii(self):
        users = []
        for idx in range(105):
            sid = f'2025-{idx:05d}'
            users.append(User(
                username=sid,
                email=f'old{idx}@snsu.edu.ph',
                first_name=f'First{idx}',
                last_name=f'Last{idx}',
            ))
        created = User.objects.bulk_create(users)
        UserProfile.objects.bulk_create([
            UserProfile(user=u, student_id=u.username, department=self.dept, course=self.course, year_level='1st Year')
            for u in created
        ])

        rows = [
            f'2025-{idx:05d},new{idx}@snsu.edu.ph,First{idx},Last{idx},BSCS,1,'
            for idx in range(105)
        ]
        res = self._post_roster('preview', *rows)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['stats']['email_change_count'], 105)
        self.assertEqual(len(res.data['preview']['email_changes']), 105)

        # Non-ASCII email rejected by parser and blocked in preview
        non_ascii_res = self._post_roster('preview', '2026-10001,ana@straße.de,Ana,Cruz,BSCS,1,A')
        self.assertEqual(non_ascii_res.status_code, 200)
        self.assertTrue(non_ascii_res.data['import_blocked'])
        self.assertEqual(non_ascii_res.data['stats']['email_change_count'], 0)
        self.assertIn('ASCII', ' '.join(non_ascii_res.data['errors'][0]['errors']))

        # Direct service call bypassing parser still catches invalid non-ASCII email with invalid_email code
        direct_diff = classify_roster_diff(
            [{
                'row_number': 2,
                'student_id': '2026-10001',
                'email': 'ana@straße.de',
                'raw_email': 'ana@straße.de',
                'first_name': 'Ana',
                'last_name': 'Cruz',
            }],
            allow_email_changes=True,
        )
        self.assertTrue(direct_diff['import_blocked'])
        self.assertEqual(direct_diff['errors'][0]['code'], 'invalid_email')

    # ------------------------------------------------------------------
    # 16-31: Authorization, Validation & Execution
    # ------------------------------------------------------------------

    def test_authorization_boundaries_for_anonymous_student_and_regular_staff(self):
        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        approval = self._approval_payload([{
            'student_id': '2026-10001',
            'current_email': 'Ana.Old@snsu.edu.ph',
            'new_email': 'ana.new@snsu.edu.ph',
        }])

        # Anonymous -> 401
        self.client.force_authenticate(user=None)
        self.assertEqual(self._post_roster('preview', row).status_code, 401)
        self.assertEqual(self._post_roster('import', row).status_code, 401)

        # Student -> 403
        self.client.force_authenticate(user=self.ana)
        self.assertEqual(self._post_roster('preview', row).status_code, 403)
        self.assertEqual(self._post_roster('import', row).status_code, 403)

        # Regular staff preview: blocked, cannot approve, current_email NEVER exposed
        self.client.force_authenticate(user=self.staff)
        prev = self._post_roster('preview', row)
        self.assertEqual(prev.status_code, 200)
        self.assertTrue(prev.data['import_blocked'])
        self.assertFalse(prev.data['can_approve_email_changes'])
        self.assertEqual(prev.data['preview']['email_changes'], [])
        self.assertNotIn('ana.old@snsu.edu.ph', json.dumps(prev.data).lower())

        # Regular staff import without approval fields -> 400 blocked
        imp_plain = self._post_roster('import', row)
        self.assertEqual(imp_plain.status_code, 400)

        # Regular staff import with ANY email approval field -> 403
        for extra in (
            approval,
            {'apply_email_changes': 'true'},
            {'email_changes_confirmed': 'true'},
            {'email_change_reason': 'Trying to bypass'},
            {'approved_email_changes': json.dumps([{'student_id': '2026-10001'}])},
        ):
            with self.subTest(extra=extra):
                res = self._post_roster('import', row, extra=extra)
                self.assertEqual(res.status_code, 403)

    def test_validation_rejects_invalid_confirmation_reason_and_tampered_payloads(self):
        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        valid_item = {
            'student_id': '2026-10001',
            'current_email': 'Ana.Old@snsu.edu.ph',
            'new_email': 'ana.new@snsu.edu.ph',
        }
        before = self._account_snapshot()

        bad_payloads = [
            ('missing_confirmed', {
                'apply_email_changes': 'true',
                'email_change_reason': 'Registrar update',
                'approved_email_changes': json.dumps([valid_item]),
            }),
            ('false_confirmed', self._approval_payload([valid_item], confirmed='false')),
            ('numeric_confirmed', self._approval_payload([valid_item], confirmed='1')),
            ('yes_confirmed', self._approval_payload([valid_item], confirmed='yes')),
            ('numeric_apply', self._approval_payload([valid_item], apply_flag='1')),
            ('missing_reason', {
                'apply_email_changes': 'true',
                'email_changes_confirmed': 'true',
                'approved_email_changes': json.dumps([valid_item]),
            }),
            ('blank_reason', self._approval_payload([valid_item], reason='   ')),
            ('too_long_reason', self._approval_payload([valid_item], reason='x' * 251)),
            ('extra_key', self._approval_payload([{**valid_item, 'user_id': self.ana.pk}])),
            ('missing_key', self._approval_payload([{'student_id': '2026-10001', 'new_email': 'ana.new@snsu.edu.ph'}])),
            ('malformed_json', {
                'apply_email_changes': 'true',
                'email_changes_confirmed': 'true',
                'email_change_reason': 'Fix',
                'approved_email_changes': '{bad-json',
            }),
            ('non_list_json', {
                'apply_email_changes': 'true',
                'email_changes_confirmed': 'true',
                'email_change_reason': 'Fix',
                'approved_email_changes': json.dumps(valid_item),
            }),
            ('empty_approved_list', self._approval_payload([])),
            ('apply_false_with_items', self._approval_payload([valid_item], apply_flag='false', confirmed='false')),
            ('apply_false_with_confirmed', {
                'apply_email_changes': 'false',
                'email_changes_confirmed': 'true',
                'approved_email_changes': '[]',
            }),
            ('unrelated_student', self._approval_payload([{
                'student_id': '2026-10002',
                'current_email': 'ben.old@snsu.edu.ph',
                'new_email': 'ben.new@snsu.edu.ph',
            }])),
            ('mismatched_new_email', self._approval_payload([{
                'student_id': '2026-10001',
                'current_email': 'Ana.Old@snsu.edu.ph',
                'new_email': 'other@snsu.edu.ph',
            }])),
            ('stale_current_email', self._approval_payload([{
                'student_id': '2026-10001',
                'current_email': 'wrong.old@snsu.edu.ph',
                'new_email': 'ana.new@snsu.edu.ph',
            }])),
            ('duplicate_student_id_entry', self._approval_payload([valid_item, valid_item])),
            ('duplicate_new_email_entry', self._approval_payload([
                valid_item,
                {
                    'student_id': '2026-10002',
                    'current_email': 'ben.old@snsu.edu.ph',
                    'new_email': 'ANA.NEW@snsu.edu.ph',
                },
            ])),
            ('non_ascii_new_email', self._approval_payload([{
                'student_id': '2026-10001',
                'current_email': 'Ana.Old@snsu.edu.ph',
                'new_email': 'ana@straße.de',
            }])),
        ]

        preview_token = self._get_preview_token(row)
        for label, extra in bad_payloads:
            with self.subTest(case=label):
                res = self._post_roster('import', row, extra={**extra, 'preview_token': preview_token})
                self.assertEqual(res.status_code, 400)
                self.assertTrue(res.data.get('error'))
                self.assertEqual(self._account_snapshot(), before)
                self.assertFalse(ActivityLog.objects.filter(action='import').exists())
                self.assertFalse(ActivityLog.objects.filter(action='update', resource_type='User').exists())

        # Exact 250-char reason succeeds
        ok_res = self._post_roster(
            'import',
            row,
            extra=self._approval_payload([valid_item], reason='r' * 250, preview_token=preview_token),
        )
        self.assertEqual(ok_res.status_code, 200)
        self.assertEqual(ok_res.data['email_updated_count'], 1)

    def test_destination_taken_after_preview_and_repeated_execution_are_rejected(self):
        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        preview = self._post_roster('preview', row)
        self.assertFalse(preview.data['import_blocked'])
        approval = self._approval_payload(
            [{
                'student_id': '2026-10001',
                'current_email': 'Ana.Old@snsu.edu.ph',
                'new_email': 'ana.new@snsu.edu.ph',
            }],
            preview_token=preview.data['preview_token'],
        )

        # Destination becomes unavailable after preview -> stale preview rejected with 409
        squatter = User.objects.create_user(username='squatter', email='ana.new@snsu.edu.ph')
        before = self._account_snapshot()
        rejected = self._post_roster('import', row, extra=approval)
        self.assertEqual(rejected.status_code, 409)
        self.assertEqual(rejected.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before)
        squatter.delete()

        # First execution succeeds with matching preview token
        first = self._post_roster('import', row, extra=approval)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.data['email_updated_count'], 1)
        audit_count = ActivityLog.objects.count()

        # Repeated execution with same approval payload & preview token is rejected (409 stale, no duplicate audits)
        repeat = self._post_roster('import', row, extra=approval)
        self.assertEqual(repeat.status_code, 409)
        self.assertEqual(repeat.data.get('code'), 'roster_preview_stale')
        self.assertEqual(ActivityLog.objects.count(), audit_count)

    def test_unchecked_email_changes_are_skipped_unchanged_and_block_deactivation(self):
        rows = (
            '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
            '2026-10002,ben.new@snsu.edu.ph,Ben,Diaz,BSCS,3,C',
        )
        # Only approve Ana; leave Ben unchecked
        preview_token = self._get_preview_token(*rows)
        partial_approval = self._approval_payload(
            [{
                'student_id': '2026-10001',
                'current_email': 'Ana.Old@snsu.edu.ph',
                'new_email': 'ana.new@snsu.edu.ph',
            }],
            preview_token=preview_token,
        )

        # Deactivation blocked when any proposed email change is skipped
        deact_res = self._post_roster('import', *rows, extra={**partial_approval, 'deactivate_unlisted': 'true'})
        self.assertEqual(deact_res.status_code, 400)
        self.ana.refresh_from_db()
        self.assertEqual(self.ana.email, 'Ana.Old@snsu.edu.ph')

        # Without deactivation: Ana updates, Ben is skipped (neither email nor academic fields modified!)
        res = self._post_roster('import', *rows, extra=partial_approval)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['email_updated_count'], 1)
        self.assertEqual(res.data['email_skipped_count'], 1)
        self.assertEqual(res.data['updated_count'], 0)
        self.assertEqual(res.data['total_synced'], 1)

        self.ana.refresh_from_db()
        self.ben.refresh_from_db()
        self.ben_profile.refresh_from_db()
        self.assertEqual(self.ana.email, 'ana.new@snsu.edu.ph')
        self.assertEqual(self.ben.email, 'ben.old@snsu.edu.ph')
        self.assertEqual(self.ben_profile.year_level, '2nd Year')
        self.assertEqual(self.ben_profile.section, 'B')
        self.assertTrue(self.ben.is_active)

    def test_mid_batch_failure_and_audit_failure_roll_back_all_writes(self):
        rows = (
            '2026-90001,brandnew@snsu.edu.ph,Brand,New,BSCS,1,A',
            '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
            '2026-10002,ben.new@snsu.edu.ph,Ben,Diaz,BSCS,3,C',
        )
        preview_token = self._get_preview_token(*rows)
        approval = self._approval_payload(
            [
                {
                    'student_id': '2026-10001',
                    'current_email': 'Ana.Old@snsu.edu.ph',
                    'new_email': 'ana.new@snsu.edu.ph',
                },
                {
                    'student_id': '2026-10002',
                    'current_email': 'ben.old@snsu.edu.ph',
                    'new_email': 'ben.new@snsu.edu.ph',
                },
            ],
            preview_token=preview_token,
        )
        before = self._account_snapshot()

        # Fail on the 2nd ActivityLog.objects.create call (mid-batch during 2nd email change)
        real_create = ActivityLog.objects.create
        call_count = {'n': 0}

        def fail_second_audit(*args, **kwargs):
            call_count['n'] += 1
            if call_count['n'] == 2:
                raise RuntimeError('Audit store unavailable mid-batch')
            return real_create(*args, **kwargs)

        with patch.object(ActivityLog.objects, 'create', side_effect=fail_second_audit):
            with self.assertRaisesRegex(RuntimeError, 'Audit store unavailable mid-batch'):
                self._post_roster('import', *rows, extra=approval)

        # ALL prior writes rolled back: new user, profile update, 1st email change, and 1st ActivityLog
        self.assertEqual(self._account_snapshot(), before)
        self.assertFalse(User.objects.filter(email='brandnew@snsu.edu.ph').exists())
        self.assertFalse(ActivityLog.objects.exists())

    # ------------------------------------------------------------------
    # 32-44: Data Preservation, Audit Redaction & Login Switch
    # ------------------------------------------------------------------

    def test_data_preservation_audit_redaction_and_jwt_login_switch(self):
        before_pk = self.ana.pk
        before_password = self.ana.password
        before_username = self.ana.username
        before_user_count = User.objects.count()

        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        preview_token = self._get_preview_token(row)
        res = self._post_roster(
            'import',
            row,
            extra=self._approval_payload(
                [{
                    'student_id': '2026-10001',
                    'current_email': 'Ana.Old@snsu.edu.ph',
                    'new_email': 'ana.new@snsu.edu.ph',
                }],
                reason='Fix Ana.Old@snsu.edu.ph -> ana.new@snsu.edu.ph per registrar memo',
                preview_token=preview_token,
            ),
        )
        self.assertEqual(res.status_code, 200)

        # Identity & role invariants preserved; no duplicate accounts; is_verified stays False for email-only edit
        self.ana.refresh_from_db()
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana.pk, before_pk)
        self.assertEqual(self.ana.password, before_password)
        self.assertEqual(self.ana.username, before_username)
        self.assertEqual(self.ana.email, 'ana.new@snsu.edu.ph')
        self.assertEqual(self.ana_profile.student_id, '2026-10001')
        self.assertFalse(self.ana.is_staff)
        self.assertFalse(self.ana.is_superuser)
        self.assertTrue(self.ana.is_active)
        self.assertFalse(self.ana_profile.is_verified)
        self.assertEqual(User.objects.count(), before_user_count)

        # Individual and summary audit entries exist, share batch_id, and redact raw emails
        user_log = ActivityLog.objects.get(action='update', resource_type='User', resource_id=self.ana.pk)
        roster_log = ActivityLog.objects.get(action='import', resource_type='StudentRoster')
        self.assertEqual(user_log.user_id, self.admin.pk)
        self.assertEqual(user_log.metadata['operation'], 'change_email')
        self.assertEqual(user_log.metadata['source'], 'roster_sync')
        self.assertEqual(user_log.metadata['student_id'], '2026-10001')
        self.assertEqual(user_log.metadata['batch_id'], roster_log.metadata['batch_id'])
        self.assertEqual(user_log.metadata['old_email'], 'a***@s***')
        self.assertEqual(user_log.metadata['new_email'], 'a***@s***')
        self.assertEqual(roster_log.metadata['email_updated_count'], 1)
        self.assertEqual(roster_log.metadata['email_skipped_count'], 0)

        for log in (user_log, roster_log):
            blob = f'{log.description} {json.dumps(log.metadata)}'.lower()
            self.assertNotIn('ana.old@snsu.edu.ph', blob)
            self.assertNotIn('ana.new@snsu.edu.ph', blob)
            self.assertIn('[email]', blob)

        # JWT login switches to new email and fails on old email
        self.client.force_authenticate(user=None)
        old_login = self.client.post('/api/auth/token/', {
            'email': 'Ana.Old@snsu.edu.ph', 'password': 'StudentPassword123!',
        }, format='json')
        new_login = self.client.post('/api/auth/token/', {
            'email': 'ana.new@snsu.edu.ph', 'password': 'StudentPassword123!',
        }, format='json')
        self.assertEqual(old_login.status_code, 400)
        self.assertEqual(new_login.status_code, 200)
        self.assertIn('access', new_login.data)

    def test_invalid_rows_prevent_unsafe_deactivation_with_approved_email_change(self):
        rows = (
            '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
            '2026-10002,ben.old@snsu.edu.ph,,Diaz,BSCS,2,B',
        )
        preview_token = self._get_preview_token(*rows)
        approval = self._approval_payload(
            [{
                'student_id': '2026-10001',
                'current_email': 'Ana.Old@snsu.edu.ph',
                'new_email': 'ana.new@snsu.edu.ph',
            }],
            preview_token=preview_token,
        )
        res = self._post_roster('import', *rows, extra={**approval, 'deactivate_unlisted': 'true'})
        self.assertEqual(res.status_code, 400)
        self.ben.refresh_from_db()
        self.assertTrue(self.ben.is_active)

    # ------------------------------------------------------------------
    # 45-50: Compatibility & Query Efficiency
    # ------------------------------------------------------------------

    def test_compatibility_across_formats_routes_export_manual_change_and_ordinary_sync(self):
        # CSV + /api/auth/ route
        csv_row = '2026-10001,ana.csv@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        csv_token = self._get_preview_token(csv_row, prefix='/api/auth/', excel=False)
        res_csv = self._post_roster(
            'import',
            csv_row,
            prefix='/api/auth/',
            excel=False,
            extra=self._approval_payload(
                [{
                    'student_id': '2026-10001',
                    'current_email': 'Ana.Old@snsu.edu.ph',
                    'new_email': 'ana.csv@snsu.edu.ph',
                }],
                preview_token=csv_token,
            ),
        )
        self.assertEqual(res_csv.status_code, 200)
        self.assertEqual(res_csv.data['email_updated_count'], 1)

        # XLSX + /api/v1/auth/ route
        xlsx_row = '2026-10002,ben.xlsx@snsu.edu.ph,Ben,Diaz,BSCS,2,B'
        xlsx_token = self._get_preview_token(xlsx_row, prefix='/api/v1/auth/', excel=True)
        res_xlsx = self._post_roster(
            'import',
            xlsx_row,
            prefix='/api/v1/auth/',
            excel=True,
            extra=self._approval_payload(
                [{
                    'student_id': '2026-10002',
                    'current_email': 'ben.old@snsu.edu.ph',
                    'new_email': 'ben.xlsx@snsu.edu.ph',
                }],
                preview_token=xlsx_token,
            ),
        )
        self.assertEqual(res_xlsx.status_code, 200)
        self.assertEqual(res_xlsx.data['email_updated_count'], 1)

        # Active roster export reflects updated emails and previews cleanly with 0 changes
        export = self.client.get('/api/auth/students/roster-export/')
        self.assertEqual(export.status_code, 200)
        export_bytes = b''.join(export.streaming_content)
        exported_rows = list(csv.DictReader(io.StringIO(export_bytes.decode('utf-8-sig'))))
        emails_by_sid = {r['Student ID']: r['Email'] for r in exported_rows}
        self.assertEqual(emails_by_sid['2026-10001'], 'ana.csv@snsu.edu.ph')
        self.assertEqual(emails_by_sid['2026-10002'], 'ben.xlsx@snsu.edu.ph')

        roundtrip = self.client.post('/api/v1/auth/students/roster-preview/', {
            'file': SimpleUploadedFile('active_student_roster.csv', export_bytes, content_type='text/csv'),
        })
        self.assertEqual(roundtrip.status_code, 200)
        self.assertEqual(roundtrip.data['stats']['email_change_count'], 0)
        self.assertEqual(roundtrip.data['stats']['to_update_count'], 0)

        # Manual change_email endpoint continues working cleanly
        manual = self.client.post(
            f'/api/v1/auth/profiles/{self.ana_profile.pk}/change_email/',
            {
                'current_email': 'ana.csv@snsu.edu.ph',
                'new_email': 'ana.manual@snsu.edu.ph',
                'reason': 'Manual follow-up correction',
                'confirmed': True,
            },
            format='json',
        )
        self.assertEqual(manual.status_code, 200)
        self.assertEqual(manual.data['email'], 'ana.manual@snsu.edu.ph')

        # Ordinary roster sync by staff (no email changes) continues working cleanly with preview_token
        self.client.force_authenticate(user=self.staff)
        ordinary_row = '2026-10002,ben.xlsx@snsu.edu.ph,Ben,Diaz,BSCS,3,C'
        ordinary_token = self._get_preview_token(ordinary_row, prefix='/api/auth/')
        ordinary = self._post_roster(
            'import',
            ordinary_row,
            prefix='/api/auth/',
            extra={'preview_token': ordinary_token},
        )
        self.assertEqual(ordinary.status_code, 200)
        self.assertEqual(ordinary.data['updated_count'], 1)
        self.assertEqual(ordinary.data['email_updated_count'], 0)

    def test_bulk_classification_query_count_is_constant_with_no_n_plus_1(self):
        users = []
        for idx in range(40):
            sid = f'2024-{idx:05d}'
            users.append(User(
                username=sid,
                email=f'qold{idx}@snsu.edu.ph',
                first_name='Student',
                last_name=f'Num{idx}',
            ))
        created = User.objects.bulk_create(users)
        UserProfile.objects.bulk_create([
            UserProfile(user=u, student_id=u.username, department=self.dept, course=self.course)
            for u in created
        ])

        # Non-email roster: only 1 query (User + profile select_related), zero allauth/socialaccount queries
        unchanged_rows = [
            {
                'row_number': idx + 2,
                'student_id': f'2024-{idx:05d}',
                'email': f'qold{idx}@snsu.edu.ph',
                'first_name': 'Student',
                'last_name': f'Num{idx}',
            }
            for idx in range(40)
        ]
        with CaptureQueriesContext(connection) as ctx_plain:
            diff_plain = classify_roster_diff(unchanged_rows, allow_email_changes=True)
        self.assertEqual(diff_plain['stats']['email_change_count'], 0)
        self.assertEqual(len(ctx_plain), 1)

        # 40 bulk email changes: strictly 3 flat queries (User+profile, EmailAddress, SocialAccount) — O(1), no N+1!
        changed_rows = [
            {
                'row_number': idx + 2,
                'student_id': f'2024-{idx:05d}',
                'email': f'qnew{idx}@snsu.edu.ph',
                'first_name': 'Student',
                'last_name': f'Num{idx}',
            }
            for idx in range(40)
        ]
        with CaptureQueriesContext(connection) as ctx_email:
            diff_email = classify_roster_diff(changed_rows, allow_email_changes=True)
        self.assertEqual(diff_email['stats']['email_change_count'], 40)
        self.assertEqual(len(ctx_email), 3)

    def test_non_object_json_import_body_returns_400_and_direct_execute_skips_unapproved_emails(self):
        # F-01: Non-object JSON bodies sent to roster-import/ return HTTP 400 (not 500)
        for bad_body in ([], 'invalid'):
            with self.subTest(body=bad_body):
                cache.clear()
                res = self.client.post('/api/v1/auth/students/roster-import/', bad_body, format='json')
                self.assertEqual(res.status_code, 400)
                self.assertTrue(res.data.get('error'))

        # F-03: Direct service call omitting skipped_email_changes still skips unapproved email rows and blocks deactivation
        diff = classify_roster_diff(
            [{
                'row_number': 2,
                'student_id': '2026-10001',
                'email': 'ana.direct@snsu.edu.ph',
                'first_name': 'Ana',
                'last_name': 'Cruz',
                'department_code': 'CCIS',
                'course_code': 'BSCS',
                'year_level': '3rd Year',
                'section': 'Z',
            }],
            allow_email_changes=True,
        )
        self.assertEqual(diff['stats']['email_change_count'], 1)

        with self.assertRaises(ValidationError):
            execute_roster_sync(diff, deactivate_unlisted=True, actor_user=self.admin)

        result = execute_roster_sync(diff, deactivate_unlisted=False, actor_user=self.admin)
        self.assertEqual(result['email_updated_count'], 0)
        self.assertEqual(result['email_skipped_count'], 1)
        self.assertEqual(result['updated_count'], 0)
        self.ana.refresh_from_db()
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana.email, 'Ana.Old@snsu.edu.ph')
        self.assertEqual(self.ana_profile.year_level, '1st Year')
        self.assertEqual(self.ana_profile.section, 'A')
        self.ben.refresh_from_db()
        self.assertTrue(self.ben.is_active)

    # ------------------------------------------------------------------
    # Section 6A (1-15): Preview Consistency Token & Stale Snapshot Guard (F-01)
    # ------------------------------------------------------------------

    def test_6a_preview_token_has_zero_pii_and_hides_internal_matched_accounts(self):
        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        res = self._post_roster('preview', row)
        self.assertEqual(res.status_code, 200)
        token = res.data.get('preview_token')
        self.assertIsInstance(token, str)
        self.assertTrue(token.strip())

        # Internal _matched_accounts is NEVER exposed in preview HTTP response
        self.assertNotIn('_matched_accounts', res.data)
        self.assertNotIn('_matched_accounts', res.data.get('preview', {}))
        self.assertNotIn('_matched_accounts', json.dumps(res.data))

        # Decoded signed token payload contains ONLY minimal non-PII metadata and digests
        payload = signing.loads(token, salt=ROSTER_PREVIEW_TOKEN_SALT)
        self.assertEqual(set(payload.keys()), {'v', 'u', 's', 'h', 'd'})
        self.assertEqual(payload['v'], 1)
        self.assertEqual(payload['u'], self.admin.pk)
        self.assertTrue(payload['s'])
        self.assertEqual(len(payload['h']), 64)
        self.assertEqual(len(payload['d']), 64)

        # Raw token segment decoded without verifying signature also contains zero PII
        raw_segment = token.split(':', 1)[0]
        padded = raw_segment + '=' * (-len(raw_segment) % 4)
        decoded_text = base64.urlsafe_b64decode(padded.encode('ascii')).decode('utf-8', errors='ignore').lower()
        for sensitive in ('ana.old@snsu.edu.ph', 'ana.new@snsu.edu.ph', '2026-10001', 'cruz', 'superadmin'):
            self.assertNotIn(sensitive, token.lower())
            self.assertNotIn(sensitive, decoded_text)

    def test_6a_missing_preview_token_rules_for_all_imports(self):
        # Missing / blank preview_token when apply_email_changes=True -> 400 roster_preview_stale
        email_row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        approval_no_token = self._approval_payload([{
            'student_id': '2026-10001',
            'current_email': 'Ana.Old@snsu.edu.ph',
            'new_email': 'ana.new@snsu.edu.ph',
        }])
        before = self._account_snapshot()

        for extra in (
            approval_no_token,
            {**approval_no_token, 'preview_token': ''},
        ):
            with self.subTest(case='apply_email_changes_no_token', extra=extra):
                res = self._post_roster('import', email_row, extra=extra)
                self.assertEqual(res.status_code, 400)
                self.assertEqual(res.data.get('code'), 'roster_preview_stale')
                self.assertEqual(self._account_snapshot(), before)
                self.assertFalse(ActivityLog.objects.exists())

        # Missing preview_token when diff has email_changes (even with apply_email_changes=False + other new row)
        mixed_rows = (
            email_row,
            '2026-90010,fresh.new@snsu.edu.ph,Fresh,Student,BSCS,1,A',
        )
        res_skip = self._post_roster('import', *mixed_rows)
        self.assertEqual(res_skip.status_code, 400)
        self.assertEqual(res_skip.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before)

        # Missing preview_token when deactivate_unlisted=True (clean diff, no conflicts) -> 400 roster_preview_stale
        plain_row = '2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,2,B'
        res_deact = self._post_roster('import', plain_row, extra={'deactivate_unlisted': 'true'})
        self.assertEqual(res_deact.status_code, 400)
        self.assertEqual(res_deact.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before)

        # Missing preview_token when updating existing student profiles (to_update) -> 400 roster_preview_stale (F-06)
        res_update_no_token = self._post_roster('import', plain_row)
        self.assertEqual(res_update_no_token.status_code, 400)
        self.assertEqual(res_update_no_token.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before)
        self.assertFalse(ActivityLog.objects.exists())

        # R-01: Pure new-student creation (to_create only) without a valid token -> 400 roster_preview_stale
        create_only_row = '2026-90011,pure.create@snsu.edu.ph,Pure,Create,BSCS,1,A'
        for token_label, token_extra in (
            ('omitted', None),
            ('blank', {'preview_token': ''}),
            ('whitespace', {'preview_token': '   '}),
        ):
            with self.subTest(case='create_only_no_token', token=token_label):
                res_create_no_token = self._post_roster('import', create_only_row, extra=token_extra)
                self.assertEqual(res_create_no_token.status_code, 400)
                self.assertEqual(res_create_no_token.data.get('code'), 'roster_preview_stale')
                self.assertEqual(self._account_snapshot(), before)
                self.assertFalse(ActivityLog.objects.exists())

        # R-01: No-change import (unchanged existing student) without a token -> 400 roster_preview_stale
        unchanged_row = '2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        res_noop_no_token = self._post_roster('import', unchanged_row)
        self.assertEqual(res_noop_no_token.status_code, 400)
        self.assertEqual(res_noop_no_token.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before)
        self.assertFalse(ActivityLog.objects.exists())

        # R-01: No-change import WITH a valid preview_token -> 200 with zero mutations
        noop_token = self._get_preview_token(unchanged_row)
        res_noop_ok = self._post_roster('import', unchanged_row, extra={'preview_token': noop_token})
        self.assertEqual(res_noop_ok.status_code, 200)
        self.assertEqual(res_noop_ok.data['created_count'], 0)
        self.assertEqual(res_noop_ok.data['updated_count'], 0)
        self.assertEqual(res_noop_ok.data['email_updated_count'], 0)
        self.assertEqual(self._account_snapshot(), before)

        # R-01: Creation-only import rejected without token and succeeds with valid token across CSV/XLSX & aliases
        for idx, (prefix, excel) in enumerate((
            ('/api/v1/auth/', False),
            ('/api/v1/auth/', True),
            ('/api/auth/', False),
            ('/api/auth/', True),
        ), start=1):
            row = f'2026-9010{idx},create.{idx}@snsu.edu.ph,Pure{idx},Create,BSCS,1,A'
            snapshot_before = self._account_snapshot()
            with self.subTest(case='create_only_matrix', prefix=prefix, excel=excel):
                res_reject = self._post_roster('import', row, prefix=prefix, excel=excel)
                self.assertEqual(res_reject.status_code, 400)
                self.assertEqual(res_reject.data.get('code'), 'roster_preview_stale')
                self.assertEqual(self._account_snapshot(), snapshot_before)

                create_token = self._get_preview_token(row, prefix=prefix, excel=excel)
                res_ok = self._post_roster(
                    'import',
                    row,
                    prefix=prefix,
                    excel=excel,
                    extra={'preview_token': create_token},
                )
                self.assertEqual(res_ok.status_code, 200)
                self.assertEqual(res_ok.data['created_count'], 1)

        # Updating existing student profiles WITH valid preview_token succeeds
        plain_token = self._get_preview_token(plain_row)
        res_ordinary = self._post_roster('import', plain_row, extra={'preview_token': plain_token})
        self.assertEqual(res_ordinary.status_code, 200)
        self.assertEqual(res_ordinary.data['updated_count'], 1)
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana_profile.year_level, '2nd Year')
        self.assertEqual(self.ana_profile.section, 'B')

    def test_6a_malformed_tampered_expired_and_wrong_actor_or_role_tokens(self):
        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        valid_item = [{
            'student_id': '2026-10001',
            'current_email': 'Ana.Old@snsu.edu.ph',
            'new_email': 'ana.new@snsu.edu.ph',
        }]
        token = self._get_preview_token(row)
        before = self._account_snapshot()

        # Malformed, whitespace, wrong salt, tampered signature, bad schema -> 400
        wrong_salt = signing.dumps({'v': 1, 'u': self.admin.pk, 's': True, 'h': 'a' * 64, 'd': 'b' * 64}, salt='wrong')
        bad_schema = signing.dumps({'v': 2, 'u': self.admin.pk}, salt=ROSTER_PREVIEW_TOKEN_SALT)
        bool_uid = signing.dumps({'v': 1, 'u': True, 's': True, 'h': 'a' * 64, 'd': 'b' * 64}, salt=ROSTER_PREVIEW_TOKEN_SALT)
        tampered = token[:-1] + ('A' if token[-1] != 'A' else 'B')

        for label, bad_token in (
            ('whitespace', '   '),
            ('garbage', 'not-a-signed-token'),
            ('tampered_signature', tampered),
            ('wrong_salt', wrong_salt),
            ('bad_schema', bad_schema),
            ('bool_uid', bool_uid),
        ):
            with self.subTest(bad_token=label):
                res = self._post_roster(
                    'import',
                    row,
                    extra=self._approval_payload(valid_item, preview_token=bad_token),
                )
                self.assertEqual(res.status_code, 400)
                self.assertEqual(res.data.get('code'), 'roster_preview_stale')
                self.assertEqual(self._account_snapshot(), before)

        # Bad token supplied on an ordinary import is also rejected (400)
        res_plain_bad = self._post_roster(
            'import',
            '2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,2,B',
            extra={'preview_token': tampered},
        )
        self.assertEqual(res_plain_bad.status_code, 400)
        self.assertEqual(res_plain_bad.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before)

        # Expired token -> 409 roster_preview_stale
        with override_settings(ROSTER_PREVIEW_MAX_AGE_SECONDS=-1):
            res_expired = self._post_roster(
                'import',
                row,
                extra=self._approval_payload(valid_item, preview_token=token),
            )
        self.assertEqual(res_expired.status_code, 409)
        self.assertEqual(res_expired.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before)

        # Different superuser cannot reuse another admin's preview token -> 403
        other_admin = User.objects.create_user(
            username='other_superadmin',
            email='other.admin@snsu.edu.ph',
            password='AdminPassword123!',
            is_superuser=True,
            is_staff=True,
        )
        self.client.force_authenticate(user=other_admin)
        res_other_actor = self._post_roster(
            'import',
            row,
            extra=self._approval_payload(valid_item, preview_token=token),
        )
        self.assertEqual(res_other_actor.status_code, 403)
        self.assertEqual(res_other_actor.data.get('code'), 'roster_preview_stale')
        other_admin.delete()

        # Permission-level change (staff promoted to superuser after preview) -> 403
        plain_row = '2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,2,B'
        self.client.force_authenticate(user=self.staff)
        staff_token = self._get_preview_token(plain_row)
        User.objects.filter(pk=self.staff.pk).update(is_superuser=True)
        self.staff.refresh_from_db()
        self.client.force_authenticate(user=self.staff)
        res_promoted = self._post_roster('import', plain_row, extra={'preview_token': staff_token})
        self.assertEqual(res_promoted.status_code, 403)
        self.assertEqual(res_promoted.data.get('code'), 'roster_preview_stale')
        User.objects.filter(pk=self.staff.pk).update(is_superuser=False)
        self.staff.refresh_from_db()
        self.assertEqual(self._account_snapshot(), before)

    def test_6a_file_or_db_mutation_after_preview_rejects_with_409_and_repreview_succeeds(self):
        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        valid_item = [{
            'student_id': '2026-10001',
            'current_email': 'Ana.Old@snsu.edu.ph',
            'new_email': 'ana.new@snsu.edu.ph',
        }]
        token = self._get_preview_token(row)
        before = self._account_snapshot()

        # Different file / modified row uploaded with previous token -> 409
        altered_row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,2,B'
        res_diff_file = self._post_roster(
            'import',
            altered_row,
            extra=self._approval_payload(valid_item, preview_token=token),
        )
        self.assertEqual(res_diff_file.status_code, 409)
        self.assertEqual(res_diff_file.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before)

        # Matched student DB state mutated after preview (e.g. section or is_verified changed) -> 409
        UserProfile.objects.filter(pk=self.ana_profile.pk).update(section='Z')
        res_db_mutated = self._post_roster(
            'import',
            row,
            extra=self._approval_payload(valid_item, preview_token=token),
        )
        self.assertEqual(res_db_mutated.status_code, 409)
        self.assertEqual(res_db_mutated.data.get('code'), 'roster_preview_stale')
        UserProfile.objects.filter(pk=self.ana_profile.pk).update(section='A')

        # Unrelated unlisted student added after preview:
        # - With deactivate_unlisted=False -> STILL succeeds (200)
        # - With deactivate_unlisted=True -> fails (409)
        new_unlisted = User.objects.create_user(
            username='2026-88888',
            email='unlisted.new@snsu.edu.ph',
            first_name='Late',
            last_name='Comer',
        )
        UserProfile.objects.create(user=new_unlisted, student_id='2026-88888', department=self.dept, course=self.course)

        res_deact_stale = self._post_roster(
            'import',
            row,
            extra={**self._approval_payload(valid_item, preview_token=token), 'deactivate_unlisted': 'true'},
        )
        self.assertEqual(res_deact_stale.status_code, 409)
        self.assertEqual(res_deact_stale.data.get('code'), 'roster_preview_stale')
        self.ben.refresh_from_db()
        new_unlisted.refresh_from_db()
        self.assertTrue(self.ben.is_active)
        self.assertTrue(new_unlisted.is_active)

        # Without deactivation, unrelated unlisted student does NOT invalidate preview_token
        res_no_deact_ok = self._post_roster(
            'import',
            row,
            extra=self._approval_payload(valid_item, preview_token=token),
        )
        self.assertEqual(res_no_deact_ok.status_code, 200)
        self.assertEqual(res_no_deact_ok.data['email_updated_count'], 1)

        # Re-previewing after stale rejection produces a fresh token that succeeds with deactivation
        row_updated = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        fresh_token = self._get_preview_token(row_updated)
        res_repreview = self._post_roster(
            'import',
            row_updated,
            extra={'deactivate_unlisted': 'true', 'preview_token': fresh_token},
        )
        self.assertEqual(res_repreview.status_code, 200)
        self.assertEqual(res_repreview.data['deactivated_count'], 2)
        self.ben.refresh_from_db()
        new_unlisted.refresh_from_db()
        self.assertFalse(self.ben.is_active)
        self.assertFalse(new_unlisted.is_active)

    # ------------------------------------------------------------------
    # Section 6B (16-23): Deactivation Target Integrity & Concurrency Locking (F-02)
    # ------------------------------------------------------------------

    def test_6b_deactivation_digest_covers_all_targets_beyond_100_and_detects_target_changes(self):
        # Create 105 unlisted active students so total unlisted > 100 preview slice
        extra_users = [
            User(
                username=f'2023-{idx:05d}',
                email=f'unlisted{idx}@snsu.edu.ph',
                first_name='Unlisted',
                last_name=f'Num{idx}',
                is_active=True,
            )
            for idx in range(105)
        ]
        created = User.objects.bulk_create(extra_users)
        UserProfile.objects.bulk_create([
            UserProfile(user=u, student_id=u.username, department=self.dept, course=self.course)
            for u in created
        ])

        keep_row = '2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        preview = self._post_roster('preview', keep_row)
        self.assertEqual(preview.status_code, 200)
        # Ben + 105 extra = 106 total unlisted; HTTP preview returns FULL unsliced list (F-07)
        self.assertEqual(preview.data['stats']['to_deactivate_count'], 106)
        self.assertEqual(len(preview.data['preview']['to_deactivate']), 106)
        token = preview.data['preview_token']

        # Mutate the 105th unlisted student (beyond 100 entries) -> still invalidates deactivation_digest
        tail_student = created[-1]
        User.objects.filter(pk=tail_student.pk).update(is_active=False)
        res_stale = self._post_roster(
            'import',
            keep_row,
            extra={'deactivate_unlisted': 'true', 'preview_token': token},
        )
        self.assertEqual(res_stale.status_code, 409)
        self.assertEqual(res_stale.data.get('code'), 'roster_preview_stale')
        self.ben.refresh_from_db()
        self.assertTrue(self.ben.is_active)

        # Re-previewing after deactivation target change succeeds and deactivates exact 105 remaining active students
        fresh_token = self._get_preview_token(keep_row)
        res_ok = self._post_roster(
            'import',
            keep_row,
            extra={'deactivate_unlisted': 'true', 'preview_token': fresh_token},
        )
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(res_ok.data['deactivated_count'], 105)
        # Protected staff/admin remain active; already-inactive remains inactive
        self.admin.refresh_from_db()
        self.staff.refresh_from_db()
        self.inactive.refresh_from_db()
        self.assertTrue(self.admin.is_active)
        self.assertTrue(self.staff.is_active)
        self.assertFalse(self.inactive.is_active)

    def test_6b_execute_roster_sync_aborts_on_deactivation_count_mismatch_and_never_touches_new_unlisted(self):
        # Classify diff with Ana present (Ben is in to_deactivate) and a new student to create
        valid_rows = [
            {
                'row_number': 2,
                'student_id': '2026-10001',
                'email': 'ana.old@snsu.edu.ph',
                'first_name': 'Ana',
                'last_name': 'Cruz',
                'department_code': 'CCIS',
                'course_code': 'BSCS',
                'year_level': '2nd Year',
                'section': 'B',
            },
            {
                'row_number': 3,
                'student_id': '2026-90099',
                'email': 'new.student@snsu.edu.ph',
                'first_name': 'New',
                'last_name': 'Student',
                'department_code': 'CCIS',
                'course_code': 'BSCS',
                'year_level': '1st Year',
                'section': 'A',
            },
        ]
        diff = classify_roster_diff(valid_rows, deactivate_unlisted=True, allow_email_changes=True)
        self.assertEqual([u['user_id'] for u in diff['to_deactivate']], [self.ben.pk])

        # Simulate Ben becoming inactive before step 4 runs -> count mismatch rolls back ALL writes
        User.objects.filter(pk=self.ben.pk).update(is_active=False)
        before = self._account_snapshot()
        with self.assertRaises(ValidationError):
            execute_roster_sync(diff, deactivate_unlisted=True, actor_user=self.admin)
        self.assertEqual(self._account_snapshot(), before)
        self.assertFalse(User.objects.filter(email='new.student@snsu.edu.ph').exists())
        self.assertFalse(ActivityLog.objects.exists())

        # Restore Ben, add a brand-new unlisted student NOT in diff['to_deactivate']
        User.objects.filter(pk=self.ben.pk).update(is_active=True)
        bystander = User.objects.create_user(
            username='2026-77777',
            email='bystander@snsu.edu.ph',
            first_name='By',
            last_name='Stander',
            is_active=True,
        )
        UserProfile.objects.create(user=bystander, student_id='2026-77777', department=self.dept, course=self.course)

        # Direct execute_roster_sync deactivates ONLY diff['to_deactivate'] (Ben), NEVER bystander
        res = execute_roster_sync(diff, deactivate_unlisted=True, actor_user=self.admin)
        self.assertEqual(res['deactivated_count'], 1)
        self.ben.refresh_from_db()
        bystander.refresh_from_db()
        self.assertFalse(self.ben.is_active)
        self.assertTrue(bystander.is_active)

    def test_6b_postgresql_lock_ordering_for_roster_batch_and_manual_email_change(self):
        if connection.vendor != 'postgresql':
            self.skipTest('PostgreSQL advisory lock test requires PostgreSQL.')

        rows = [
            {'student_id': '2026-10001', 'email': 'ana.new@snsu.edu.ph'},
            {'student_id': '2026-10002', 'email': 'ben.old@snsu.edu.ph'},
        ]
        with transaction.atomic():
            with CaptureQueriesContext(connection) as roster_ctx:
                lock_existing_identities(rows, deactivate_unlisted=True, lock_emails=['ana.new@snsu.edu.ph'])

        sqls = [q['sql'] for q in roster_ctx]
        batch_idx = next(
            (i for i, sql in enumerate(sqls) if 'pg_advisory_xact_lock' in sql and '__ebotar_roster_sync_batch__' in sql),
            None,
        )
        email_idx = next(
            (i for i, sql in enumerate(sqls) if 'pg_advisory_xact_lock' in sql and 'unnest' in sql),
            None,
        )
        user_lock_idx = next(
            (i for i, sql in enumerate(sqls) if '"auth_user"' in sql and 'FOR UPDATE' in sql),
            None,
        )
        profile_lock_idx = next(
            (i for i, sql in enumerate(sqls) if '"accounts_userprofile"' in sql and 'FOR UPDATE' in sql),
            None,
        )
        self.assertIsNotNone(batch_idx)
        self.assertIsNotNone(email_idx)
        self.assertIsNotNone(user_lock_idx)
        self.assertIsNotNone(profile_lock_idx)
        self.assertLess(batch_idx, email_idx)
        self.assertLess(email_idx, user_lock_idx)
        self.assertLess(user_lock_idx, profile_lock_idx)

        # Manual change_student_email never acquires the batch lock and acquires email lock before User FOR UPDATE
        with CaptureQueriesContext(connection) as manual_ctx:
            change_student_email(
                profile_id=self.ana_profile.pk,
                actor=self.admin,
                current_email='Ana.Old@snsu.edu.ph',
                new_email='ana.locktest@snsu.edu.ph',
                reason='Lock order check',
                confirmed=True,
                ip_address='127.0.0.1',
            )
        manual_sqls = [q['sql'] for q in manual_ctx]
        self.assertFalse(any('__ebotar_roster_sync_batch__' in sql for sql in manual_sqls))
        manual_email_idx = next(
            (i for i, sql in enumerate(manual_sqls) if 'pg_advisory_xact_lock' in sql and 'unnest' in sql),
            None,
        )
        manual_user_idx = next(
            (i for i, sql in enumerate(manual_sqls) if '"auth_user"' in sql and 'FOR UPDATE' in sql),
            None,
        )
        self.assertIsNotNone(manual_email_idx)
        self.assertIsNotNone(manual_user_idx)
        self.assertLess(manual_email_idx, manual_user_idx)

    # ------------------------------------------------------------------
    # Section 6C (24-34): Linked Email Ownership for New Student Creation (F-03)
    # ------------------------------------------------------------------

    def test_6c_new_student_creation_blocked_by_google_and_allauth_for_both_superuser_and_staff(self):
        SocialAccount.objects.create(
            user=self.staff,
            provider='google',
            uid='google-reserved-new',
            extra_data={'email': '  Google.Reserved@SNSU.EDU.PH  '},
        )
        EmailAddress.objects.create(
            user=self.staff,
            email='Allauth.Reserved@SNSU.EDU.PH',
            verified=True,
        )
        # Non-Google SocialAccount should NOT block new student creation
        SocialAccount.objects.create(
            user=self.staff,
            provider='github',
            uid='github-other',
            extra_data={'email': 'github.only@snsu.edu.ph'},
        )

        before = self._account_snapshot()
        google_before = list(SocialAccount.objects.order_by('pk').values_list('pk', 'provider', 'uid', 'extra_data'))
        allauth_before = list(EmailAddress.objects.order_by('pk').values_list('pk', 'user_id', 'email', 'verified'))

        for actor_name, actor in (('superuser', self.admin), ('staff', self.staff)):
            self.client.force_authenticate(user=actor)
            for excel in (False, True):
                for row, expected_code in (
                    ('2026-91001,google.reserved@snsu.edu.ph,New,One,BSCS,1,A', 'google_account_requires_review'),
                    ('2026-91002,allauth.reserved@snsu.edu.ph,New,Two,BSCS,1,A', 'allauth_email_requires_review'),
                ):
                    with self.subTest(actor=actor_name, excel=excel, expected_code=expected_code):
                        # Preview blocks and never leaks owning account's private details
                        prev = self._post_roster(
                            'preview',
                            row,
                            '2026-91099,clean.valid@snsu.edu.ph,Clean,Row,BSCS,1,A',
                            excel=excel,
                        )
                        self.assertEqual(prev.status_code, 200)
                        self.assertTrue(prev.data['import_blocked'])
                        self.assertEqual(prev.data['errors'][0]['code'], expected_code)
                        blob = json.dumps(prev.data).lower()
                        self.assertNotIn('staffuser', blob)
                        self.assertNotIn('staff@snsu.edu.ph', blob)
                        self.assertNotIn('2026-00002', blob)

                        # Import is rejected atomically (even the clean row is NOT created)
                        imp = self._post_roster(
                            'import',
                            row,
                            '2026-91099,clean.valid@snsu.edu.ph,Clean,Row,BSCS,1,A',
                            excel=excel,
                        )
                        self.assertEqual(imp.status_code, 400)
                        self.assertEqual(self._account_snapshot(), before)

        # Parse-error row with a linked Google email also blocks the batch
        self.client.force_authenticate(user=self.admin)
        parse_err_linked = self._post_roster(
            'preview',
            '2026-91003,google.reserved@snsu.edu.ph,,MissingFirst,BSCS,1,A',
            '2026-91099,clean.valid@snsu.edu.ph,Clean,Row,BSCS,1,A',
        )
        self.assertEqual(parse_err_linked.status_code, 200)
        self.assertTrue(parse_err_linked.data['import_blocked'])
        self.assertEqual(parse_err_linked.data['errors'][0]['code'], 'google_account_requires_review')

        # Parse-error row with an invalid/blank email preserves ordinary parse error without blocking valid rows
        parse_err_plain = self._post_roster(
            'preview',
            '2026-91004,not-an-email,Bad,Email,BSCS,1,A',
            '2026-91099,clean.valid@snsu.edu.ph,Clean,Row,BSCS,1,A',
        )
        self.assertEqual(parse_err_plain.status_code, 200)
        self.assertFalse(parse_err_plain.data['import_blocked'])
        self.assertEqual(parse_err_plain.data['stats']['to_create_count'], 1)

        # Non-Google SocialAccount does NOT block new student creation
        github_row = '2026-91050,github.only@snsu.edu.ph,Git,Hub,BSCS,1,A'
        github_token = self._get_preview_token(github_row)
        github_ok = self._post_roster('import', github_row, extra={'preview_token': github_token})
        self.assertEqual(github_ok.status_code, 200)
        self.assertEqual(github_ok.data['created_count'], 1)

        # Linked SocialAccount and EmailAddress records were NEVER modified or deleted
        self.assertEqual(
            list(SocialAccount.objects.order_by('pk').values_list('pk', 'provider', 'uid', 'extra_data')),
            google_before,
        )
        self.assertEqual(
            list(EmailAddress.objects.order_by('pk').values_list('pk', 'user_id', 'email', 'verified')),
            allauth_before,
        )

    def test_6c_malformed_socialaccount_extra_data_and_toctou_and_direct_defense_in_depth(self):
        # Malformed SocialAccount.extra_data shapes must never crash PostgreSQL queries or Python index loading
        malformed_shapes = [
            ('empty_dict', {}),
            ('null_email', {'email': None}),
            ('int_email', {'email': 123}),
            ('list_email', {'email': ['clean.new@snsu.edu.ph']}),
            ('unicode_list_email', {'email': ['ü@snsu.edu.ph']}),
            ('nested_dict_email', {'email': {'address': 'clean.new@snsu.edu.ph'}}),
        ]
        for uid_suffix, extra_data in malformed_shapes:
            SocialAccount.objects.create(
                user=self.staff,
                provider='google',
                uid=f'malformed-{uid_suffix}',
                extra_data=extra_data,
            )

        # Clean email passes check_email_ownership, preview, and import without error
        check_email_ownership('clean.new@snsu.edu.ph')
        new_row = '2026-92001,clean.new@snsu.edu.ph,Clean,Student,BSCS,1,A'
        preview = self._post_roster('preview', new_row)
        self.assertEqual(preview.status_code, 200)
        self.assertFalse(preview.data['import_blocked'])
        token = preview.data['preview_token']

        # TOCTOU: another user links clean.new@snsu.edu.ph via Google after preview -> 409 stale with error code
        google_link = SocialAccount.objects.create(
            user=self.staff,
            provider='google',
            uid='toctou-google',
            extra_data={'email': 'clean.new@snsu.edu.ph'},
        )
        before = self._account_snapshot()
        toctou_res = self._post_roster('import', new_row, extra={'preview_token': token})
        self.assertEqual(toctou_res.status_code, 409)
        self.assertEqual(toctou_res.data.get('code'), 'roster_preview_stale')
        self.assertEqual(toctou_res.data['errors'][0]['code'], 'google_account_requires_review')
        self.assertEqual(self._account_snapshot(), before)

        # Public check_email_ownership rejects Google, EmailAddress, and User ownership
        # including direct calls with mixed-case and whitespace-padded emails (CR-01)
        allauth_link = EmailAddress.objects.create(user=self.staff, email='direct.allauth@snsu.edu.ph')
        for owned_email in (
            'clean.new@snsu.edu.ph',
            '  Clean.New@SNSU.EDU.PH  ',
            'ana.old@snsu.edu.ph',
            '  Ana.Old@SNSU.EDU.PH  ',
            'direct.allauth@snsu.edu.ph',
            '  Direct.Allauth@SNSU.EDU.PH  ',
        ):
            with self.subTest(owned_email=owned_email):
                with self.assertRaises(ValidationError):
                    check_email_ownership(owned_email)

        # Direct execute_roster_sync defense-in-depth rolls back entire batch when to_create hits linked/invalid email
        for bad_email in ('clean.new@snsu.edu.ph', 'direct.allauth@snsu.edu.ph', 'ana.old@snsu.edu.ph', 'bad@straße.de'):
            with self.subTest(direct_bad_email=bad_email):
                synthetic_diff = {
                    'errors': [],
                    'import_blocked': False,
                    'to_create': [
                        {
                            'row_number': 2,
                            'student_id': '2026-92010',
                            'email': 'rollback.check@snsu.edu.ph',
                            'first_name': 'Roll',
                            'last_name': 'Back',
                            'department_code': 'CCIS',
                            'course_code': 'BSCS',
                            'year_level': '1st Year',
                            'section': 'A',
                        },
                        {
                            'row_number': 3,
                            'student_id': '2026-92011',
                            'email': bad_email,
                            'raw_email': bad_email,
                            'first_name': 'Conflict',
                            'last_name': 'Row',
                            'department_code': 'CCIS',
                            'course_code': 'BSCS',
                            'year_level': '1st Year',
                            'section': 'A',
                        },
                    ],
                    'to_update': [],
                    'email_changes': [],
                    'to_deactivate': [],
                }
                with self.assertRaises(ValidationError):
                    execute_roster_sync(synthetic_diff, actor_user=self.admin)
                self.assertFalse(User.objects.filter(email='rollback.check@snsu.edu.ph').exists())
                self.assertEqual(self._account_snapshot(), before)

        # Direct classify_roster_diff preserves file/header error dicts ('error' key) without misclassifying as invalid_email (CR-03)
        file_err_diff = classify_roster_diff(
            [{
                'row_number': 2,
                'student_id': '2026-92088',
                'email': 'clean.valid2@snsu.edu.ph',
                'first_name': 'Clean',
                'last_name': 'Valid',
            }],
            error_rows=[{'row_number': 0, 'field': 'file', 'error': 'Sample file warning'}],
            allow_email_changes=False,
        )
        self.assertFalse(file_err_diff['import_blocked'])
        self.assertEqual(file_err_diff['errors'][0].get('field'), 'file')
        self.assertNotIn('code', file_err_diff['errors'][0])

        # Direct classify_roster_diff catches invalid non-ASCII new-student email with invalid_email code
        invalid_direct = classify_roster_diff(
            [{
                'row_number': 2,
                'student_id': '2026-92099',
                'email': 'new@straße.de',
                'raw_email': 'new@straße.de',
                'first_name': 'New',
                'last_name': 'Ascii',
            }],
            allow_email_changes=False,
        )
        self.assertTrue(invalid_direct['import_blocked'])
        self.assertEqual(invalid_direct['errors'][0]['code'], 'invalid_email')

        google_link.delete()
        allauth_link.delete()

        # After removing conflicting links, clean.new@snsu.edu.ph imports cleanly despite malformed SocialAccounts
        ok_imp = self._post_roster('import', new_row, extra={'preview_token': token})
        self.assertEqual(ok_imp.status_code, 200)
        self.assertEqual(ok_imp.data['created_count'], 1)

    def test_6c_large_new_student_roster_query_count_is_constant_o1(self):
        new_rows = [
            {
                'row_number': idx + 2,
                'student_id': f'2027-{idx:05d}',
                'email': f'bulknew{idx}@snsu.edu.ph',
                'first_name': 'Bulk',
                'last_name': f'Student{idx}',
            }
            for idx in range(40)
        ]
        # 40 new students: strictly 3 flat queries (User+profile, EmailAddress, SocialAccount) — O(1), zero N+1!
        with CaptureQueriesContext(connection) as ctx_new:
            diff_new = classify_roster_diff(new_rows, allow_email_changes=False)
        self.assertFalse(diff_new['import_blocked'])
        self.assertEqual(diff_new['stats']['to_create_count'], 40)
        self.assertEqual(len(ctx_new), 3)

    # ------------------------------------------------------------------
    # Section 6D (35-43): Preserve Verification Status on Email-Only Corrections (F-04)
    # ------------------------------------------------------------------

    def test_6d_export_edit_email_only_roundtrip_preserves_shorthand_year_and_unverified_status(self):
        # Set Ana to shorthand year_level='1' and is_verified=False (typical legacy/registered account)
        UserProfile.objects.filter(pk=self.ana_profile.pk).update(year_level='1', is_verified=False)
        self.ana_profile.refresh_from_db()

        # 1. Export via actual /api/v1/auth/students/roster-export/ endpoint
        export_res = self.client.get('/api/v1/auth/students/roster-export/')
        self.assertEqual(export_res.status_code, 200)
        csv_text = b''.join(export_res.streaming_content).decode('utf-8-sig')
        reader = csv.DictReader(io.StringIO(csv_text))
        fieldnames = reader.fieldnames
        exported_rows = list(reader)

        # Verify unchanged export previews with 0 updates and 0 email changes
        unchanged_preview = self.client.post('/api/v1/auth/students/roster-preview/', {
            'file': SimpleUploadedFile('export.csv', csv_text.encode('utf-8'), content_type='text/csv'),
        })
        self.assertEqual(unchanged_preview.status_code, 200)
        self.assertEqual(unchanged_preview.data['stats']['to_update_count'], 0)
        self.assertEqual(unchanged_preview.data['stats']['email_change_count'], 0)

        # 2. Edit ONLY Ana's Email in the exported CSV
        for r in exported_rows:
            if r['Student ID'] == '2026-10001':
                self.assertEqual(r['Year Level'], '1')
                r['Email'] = 'ana.corrected@snsu.edu.ph'
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(exported_rows)
        edited_bytes = buf.getvalue().encode('utf-8')

        # 3. Preview edited export -> email_change_count=1, to_update_count=0, has_profile_changes=False
        cache.clear()
        preview = self.client.post('/api/v1/auth/students/roster-preview/', {
            'file': SimpleUploadedFile('edited_export.csv', edited_bytes, content_type='text/csv'),
        })
        self.assertEqual(preview.status_code, 200)
        self.assertFalse(preview.data['import_blocked'])
        self.assertEqual(preview.data['stats']['email_change_count'], 1)
        self.assertEqual(preview.data['stats']['to_update_count'], 0)
        change = preview.data['preview']['email_changes'][0]
        self.assertFalse(change['has_profile_changes'])
        self.assertEqual(change['profile_changes'], {})

        # 4. Import with preview_token and approval -> email_updated_count=1, updated_count=0, year_level='1', is_verified=False
        cache.clear()
        imp = self.client.post(
            '/api/v1/auth/students/roster-import/',
            {
                'file': SimpleUploadedFile('edited_export.csv', edited_bytes, content_type='text/csv'),
                **self._approval_payload(
                    [{
                        'student_id': '2026-10001',
                        'current_email': 'Ana.Old@snsu.edu.ph',
                        'new_email': 'ana.corrected@snsu.edu.ph',
                    }],
                    preview_token=preview.data['preview_token'],
                ),
            },
        )
        self.assertEqual(imp.status_code, 200)
        self.assertEqual(imp.data['email_updated_count'], 1)
        self.assertEqual(imp.data['updated_count'], 0)
        self.assertEqual(imp.data['total_synced'], 1)

        self.ana.refresh_from_db()
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana.email, 'ana.corrected@snsu.edu.ph')
        self.assertEqual(self.ana_profile.year_level, '1')
        self.assertFalse(self.ana_profile.is_verified)

    def test_6d_canonical_year_level_equivalences_genuine_changes_and_direct_noop_guard(self):
        # Equivalent shorthand/alias forms produce ZERO spurious academic updates
        for stored, incoming in (
            ('1', '1st Year'),
            ('1st', '1'),
            ('Year 1', 'first'),
            ('2', '2nd Year'),
            ('3', 'Year 3'),
            ('4', 'fourth'),
            ('1', ''),
        ):
            with self.subTest(stored=stored, incoming=incoming):
                UserProfile.objects.filter(pk=self.ana_profile.pk).update(year_level=stored, is_verified=False)
                row = f'2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,{incoming},A'
                prev = self._post_roster('preview', row)
                self.assertEqual(prev.status_code, 200)
                self.assertEqual(prev.data['stats']['to_update_count'], 0)

        # Blank stored year_level -> '1' IS a genuine academic change and sets is_verified=True
        UserProfile.objects.filter(pk=self.ana_profile.pk).update(year_level='', is_verified=False)
        blank_to_1_row = '2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        blank_to_1_token = self._get_preview_token(blank_to_1_row)
        res_blank_to_1 = self._post_roster('import', blank_to_1_row, extra={'preview_token': blank_to_1_token})
        self.assertEqual(res_blank_to_1.status_code, 200)
        self.assertEqual(res_blank_to_1.data['updated_count'], 1)
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana_profile.year_level, '1st Year')
        self.assertTrue(self.ana_profile.is_verified)

        # Genuine year-level change ('1' -> '2') combined with email change sets is_verified=True and updates both
        UserProfile.objects.filter(pk=self.ana_profile.pk).update(year_level='1', is_verified=False)
        combo_row = '2026-10001,ana.combo@snsu.edu.ph,Ana,Cruz,BSCS,2,A'
        combo_preview = self._post_roster('preview', combo_row)
        self.assertEqual(combo_preview.status_code, 200)
        self.assertEqual(combo_preview.data['stats']['to_update_count'], 1)
        self.assertEqual(combo_preview.data['stats']['email_change_count'], 1)
        self.assertEqual(
            combo_preview.data['preview']['email_changes'][0]['profile_changes']['year_level'],
            {'old': '1', 'new': '2nd Year'},
        )
        combo_imp = self._post_roster(
            'import',
            combo_row,
            extra=self._approval_payload(
                [{
                    'student_id': '2026-10001',
                    'current_email': 'Ana.Old@snsu.edu.ph',
                    'new_email': 'ana.combo@snsu.edu.ph',
                }],
                preview_token=combo_preview.data['preview_token'],
            ),
        )
        self.assertEqual(combo_imp.status_code, 200)
        self.assertEqual(combo_imp.data['updated_count'], 1)
        self.assertEqual(combo_imp.data['email_updated_count'], 1)
        self.assertEqual(combo_imp.data['total_synced'], 1)
        self.ana.refresh_from_db()
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana.email, 'ana.combo@snsu.edu.ph')
        self.assertEqual(self.ana_profile.year_level, '2nd Year')
        self.assertTrue(self.ana_profile.is_verified)

        # Genuine non-year academic change (section A -> B) on unverified student sets is_verified=True
        UserProfile.objects.filter(pk=self.ana_profile.pk).update(year_level='2', is_verified=False)
        sec_row = '2026-10001,ana.combo@snsu.edu.ph,Ana,Cruz,BSCS,2,B'
        sec_token = self._get_preview_token(sec_row)
        sec_imp = self._post_roster('import', sec_row, extra={'preview_token': sec_token})
        self.assertEqual(sec_imp.status_code, 200)
        self.assertEqual(sec_imp.data['updated_count'], 1)
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana_profile.section, 'B')
        self.assertEqual(self.ana_profile.year_level, '2')
        self.assertTrue(self.ana_profile.is_verified)

        # Direct execute_roster_sync defense-in-depth: synthetic no-op to_update item does NOT flip is_verified
        UserProfile.objects.filter(pk=self.ana_profile.pk).update(year_level='2', is_verified=False)
        synthetic_noop_diff = {
            'errors': [],
            'import_blocked': False,
            'to_create': [],
            'to_update': [{
                'user_id': self.ana.pk,
                'row_number': 2,
                'student_id': '2026-10001',
                'email': 'ana.combo@snsu.edu.ph',
                'first_name': 'Ana',
                'last_name': 'Cruz',
                'department_code': 'CCIS',
                'course_code': 'BSCS',
                'year_level': '2nd Year',
                'section': 'B',
                'changes': {},
            }],
            'email_changes': [],
            'to_deactivate': [],
        }
        noop_result = execute_roster_sync(synthetic_noop_diff, actor_user=self.admin)
        self.assertEqual(noop_result['updated_count'], 0)
        self.assertEqual(noop_result['total_synced'], 0)
        self.ana_profile.refresh_from_db()
        self.assertEqual(self.ana_profile.year_level, '2')
        self.assertFalse(self.ana_profile.is_verified)

    # ------------------------------------------------------------------
    # Checkpoint 2.4.2: F-06 (Tokenless Profile Updates) & F-07 (Unsliced Deactivation Preview)
    # ------------------------------------------------------------------

    def test_f06_tokenless_import_after_external_email_change_rejects_profile_mutation(self):
        # Exact F-06 reproduction (two students: Ana email change + Ben email change & first-name change)
        two_student_rows = (
            '2026-10001,ana.proposed@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
            '2026-10002,ben.proposed@snsu.edu.ph,Benjamin,Diaz,BSCS,2,B',
        )
        preview = self._post_roster('preview', *two_student_rows)
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.data['stats']['email_change_count'], 2)

        # Another admin updates Ben's email to the proposed email before import
        User.objects.filter(pk=self.ben.pk).update(email='ben.proposed@snsu.edu.ph')
        before_two = self._account_snapshot()

        # Tokenless import (apply_email_changes=False, deactivate_unlisted=False, no preview_token) -> 400
        res_two = self._post_roster(
            'import',
            *two_student_rows,
            extra={'apply_email_changes': 'false', 'deactivate_unlisted': 'false'},
        )
        self.assertEqual(res_two.status_code, 400)
        self.assertEqual(res_two.data.get('code'), 'roster_preview_stale')
        self.ben.refresh_from_db()
        self.assertEqual(self.ben.first_name, 'Ben')
        self.assertEqual(self._account_snapshot(), before_two)
        self.assertFalse(ActivityLog.objects.exists())

        # Reset Ben's email for single-student F-06 reproduction
        User.objects.filter(pk=self.ben.pk).update(email='ben.old@snsu.edu.ph')
        single_ben_row = '2026-10002,ben.proposed@snsu.edu.ph,Benjamin,Diaz,BSCS,2,B'
        single_preview = self._post_roster('preview', single_ben_row)
        self.assertEqual(single_preview.status_code, 200)
        self.assertEqual(single_preview.data['stats']['email_change_count'], 1)
        self.assertEqual(single_preview.data['stats']['to_update_count'], 1)

        # Externally update Ben's email so diff['email_changes'] becomes [] while diff['to_update'] still has Ben
        User.objects.filter(pk=self.ben.pk).update(email='ben.proposed@snsu.edu.ph')
        before_single = self._account_snapshot()

        res_single = self._post_roster(
            'import',
            single_ben_row,
            extra={'apply_email_changes': 'false', 'deactivate_unlisted': 'false'},
        )
        self.assertEqual(res_single.status_code, 400)
        self.assertEqual(res_single.data.get('code'), 'roster_preview_stale')
        self.ben.refresh_from_db()
        self.assertEqual(self.ben.first_name, 'Ben')
        self.assertEqual(self._account_snapshot(), before_single)
        self.assertFalse(ActivityLog.objects.exists())

        # Direct tokenless profile update import is rejected for BOTH staff and superuser;
        # supplying a valid preview_token succeeds (200).
        for actor_label, actor, new_section in (
            ('staff', self.staff, 'S1'),
            ('superuser', self.admin, 'S2'),
        ):
            with self.subTest(actor=actor_label):
                self.client.force_authenticate(user=actor)
                update_row = f'2026-10002,ben.proposed@snsu.edu.ph,Ben,Diaz,BSCS,2,{new_section}'
                before_actor = self._account_snapshot()
                log_count_before = ActivityLog.objects.count()

                rejected = self._post_roster('import', update_row)
                self.assertEqual(rejected.status_code, 400)
                self.assertEqual(rejected.data.get('code'), 'roster_preview_stale')
                self.assertEqual(self._account_snapshot(), before_actor)
                self.assertEqual(ActivityLog.objects.count(), log_count_before)

                token = self._get_preview_token(update_row)
                accepted = self._post_roster('import', update_row, extra={'preview_token': token})
                self.assertEqual(accepted.status_code, 200)
                self.assertEqual(accepted.data['updated_count'], 1)
                self.ben_profile.refresh_from_db()
                self.assertEqual(self.ben_profile.section, new_section)

    def test_f07_preview_exposes_all_101_deactivation_candidates_unsliced_and_guards_102nd(self):
        # Create 100 additional active unlisted students -> together with Ben = exact 101 unlisted active students
        extra_users = [
            User(
                username=f'2022-{idx:05d}',
                email=f'deact101_{idx}@snsu.edu.ph',
                first_name='Deact',
                last_name=f'Student{idx}',
                is_active=True,
            )
            for idx in range(100)
        ]
        created = User.objects.bulk_create(extra_users)
        UserProfile.objects.bulk_create([
            UserProfile(user=u, student_id=u.username, department=self.dept, course=self.course)
            for u in created
        ])

        expected_sids = {'2026-10002', *{u.username for u in created}}
        expected_emails = {'ben.old@snsu.edu.ph', *{u.email for u in created}}
        self.assertEqual(len(expected_sids), 101)

        keep_row = '2026-10001,ana.old@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        preview = self._post_roster('preview', keep_row)
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.data['stats']['to_deactivate_count'], 101)

        preview_deact = preview.data['preview']['to_deactivate']
        self.assertEqual(len(preview_deact), 101)
        returned_sids = {item['student_id'] for item in preview_deact}
        returned_emails = {item['email'] for item in preview_deact}
        self.assertEqual(returned_sids, expected_sids)
        self.assertEqual(returned_emails, expected_emails)
        # Specifically verify the 101st student (last created) is visible in preview
        self.assertIn(created[-1].username, returned_sids)
        self.assertIn(created[-1].email, returned_emails)

        token_101 = preview.data['preview_token']

        # Adding a 102nd active student after preview invalidates the 101-student token -> 409, 0 deactivated
        student_102 = User.objects.create_user(
            username='2022-99999',
            email='deact102@snsu.edu.ph',
            first_name='Late',
            last_name='HundredSecond',
            is_active=True,
        )
        UserProfile.objects.create(user=student_102, student_id='2022-99999', department=self.dept, course=self.course)
        before_stale = self._account_snapshot()

        stale_res = self._post_roster(
            'import',
            keep_row,
            extra={'deactivate_unlisted': 'true', 'preview_token': token_101},
        )
        self.assertEqual(stale_res.status_code, 409)
        self.assertEqual(stale_res.data.get('code'), 'roster_preview_stale')
        self.assertEqual(self._account_snapshot(), before_stale)
        self.assertFalse(ActivityLog.objects.filter(action='import').exists())

        # Remove the 102nd student so the exact 101 reviewed candidates match token_101 -> HTTP 200, 101 deactivated
        student_102.delete()
        imp = self._post_roster(
            'import',
            keep_row,
            extra={'deactivate_unlisted': 'true', 'preview_token': token_101},
        )
        self.assertEqual(imp.status_code, 200)
        self.assertEqual(imp.data['deactivated_count'], 101)

        # Verify exact 101 reviewed accounts are inactive while listed Ana stays active
        self.ana.refresh_from_db()
        self.assertTrue(self.ana.is_active)
        self.ben.refresh_from_db()
        self.assertFalse(self.ben.is_active)
        inactive_extra_count = User.objects.filter(
            pk__in=[u.pk for u in created],
            is_active=False,
        ).count()
        self.assertEqual(inactive_extra_count, 100)
