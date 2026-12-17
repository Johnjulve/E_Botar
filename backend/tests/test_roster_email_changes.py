"""Regression tests for Checkpoint 2.4 — Controlled Bulk Email Updates via Roster Sync."""

import csv
import io
import json
from unittest.mock import patch

import openpyxl
from allauth.account.models import EmailAddress
from allauth.socialaccount.models import SocialAccount
from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APITestCase

from apps.accounts.models import Program, UserProfile
from apps.accounts.services.roster_sync import classify_roster_diff, execute_roster_sync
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

    def _approval_payload(self, items, reason='Registrar email correction batch', confirmed='true', apply_flag='true'):
        return {
            'apply_email_changes': apply_flag,
            'email_changes_confirmed': confirmed,
            'email_change_reason': reason,
            'approved_email_changes': json.dumps(items),
        }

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
            extra=self._approval_payload([{
                'student_id': '2026-10001',
                'current_email': 'Ana.Old@snsu.edu.ph',
                'new_email': 'ana.new@snsu.edu.ph',
            }]),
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

        for label, extra in bad_payloads:
            with self.subTest(case=label):
                res = self._post_roster('import', row, extra=extra)
                self.assertEqual(res.status_code, 400)
                self.assertTrue(res.data.get('error'))
                self.assertEqual(self._account_snapshot(), before)
                self.assertFalse(ActivityLog.objects.filter(action='import').exists())
                self.assertFalse(ActivityLog.objects.filter(action='update', resource_type='User').exists())

        # Exact 250-char reason succeeds
        ok_res = self._post_roster('import', row, extra=self._approval_payload([valid_item], reason='r' * 250))
        self.assertEqual(ok_res.status_code, 200)
        self.assertEqual(ok_res.data['email_updated_count'], 1)

    def test_destination_taken_after_preview_and_repeated_execution_are_rejected(self):
        row = '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A'
        approval = self._approval_payload([{
            'student_id': '2026-10001',
            'current_email': 'Ana.Old@snsu.edu.ph',
            'new_email': 'ana.new@snsu.edu.ph',
        }])

        preview = self._post_roster('preview', row)
        self.assertFalse(preview.data['import_blocked'])

        # Destination becomes unavailable after preview
        squatter = User.objects.create_user(username='squatter', email='ana.new@snsu.edu.ph')
        before = self._account_snapshot()
        rejected = self._post_roster('import', row, extra=approval)
        self.assertEqual(rejected.status_code, 400)
        self.assertEqual(self._account_snapshot(), before)
        squatter.delete()

        # First execution succeeds
        first = self._post_roster('import', row, extra=approval)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.data['email_updated_count'], 1)
        audit_count = ActivityLog.objects.count()

        # Repeated execution with same approval payload is rejected (no duplicate changes or audits)
        repeat = self._post_roster('import', row, extra=approval)
        self.assertEqual(repeat.status_code, 400)
        self.assertEqual(ActivityLog.objects.count(), audit_count)

    def test_unchecked_email_changes_are_skipped_unchanged_and_block_deactivation(self):
        rows = (
            '2026-10001,ana.new@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
            '2026-10002,ben.new@snsu.edu.ph,Ben,Diaz,BSCS,3,C',
        )
        # Only approve Ana; leave Ben unchecked
        partial_approval = self._approval_payload([{
            'student_id': '2026-10001',
            'current_email': 'Ana.Old@snsu.edu.ph',
            'new_email': 'ana.new@snsu.edu.ph',
        }])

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
        approval = self._approval_payload([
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
        ])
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
        approval = self._approval_payload([{
            'student_id': '2026-10001',
            'current_email': 'Ana.Old@snsu.edu.ph',
            'new_email': 'ana.new@snsu.edu.ph',
        }])
        res = self._post_roster('import', *rows, extra={**approval, 'deactivate_unlisted': 'true'})
        self.assertEqual(res.status_code, 400)
        self.ben.refresh_from_db()
        self.assertTrue(self.ben.is_active)

    # ------------------------------------------------------------------
    # 45-50: Compatibility & Query Efficiency
    # ------------------------------------------------------------------

    def test_compatibility_across_formats_routes_export_manual_change_and_ordinary_sync(self):
        # CSV + /api/auth/ route
        res_csv = self._post_roster(
            'import',
            '2026-10001,ana.csv@snsu.edu.ph,Ana,Cruz,BSCS,1,A',
            prefix='/api/auth/',
            excel=False,
            extra=self._approval_payload([{
                'student_id': '2026-10001',
                'current_email': 'Ana.Old@snsu.edu.ph',
                'new_email': 'ana.csv@snsu.edu.ph',
            }]),
        )
        self.assertEqual(res_csv.status_code, 200)
        self.assertEqual(res_csv.data['email_updated_count'], 1)

        # XLSX + /api/v1/auth/ route
        res_xlsx = self._post_roster(
            'import',
            '2026-10002,ben.xlsx@snsu.edu.ph,Ben,Diaz,BSCS,2,B',
            prefix='/api/v1/auth/',
            excel=True,
            extra=self._approval_payload([{
                'student_id': '2026-10002',
                'current_email': 'ben.old@snsu.edu.ph',
                'new_email': 'ben.xlsx@snsu.edu.ph',
            }]),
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

        # Ordinary roster sync by staff (no email changes) continues working cleanly
        self.client.force_authenticate(user=self.staff)
        ordinary = self._post_roster(
            'import',
            '2026-10002,ben.xlsx@snsu.edu.ph,Ben,Diaz,BSCS,3,C',
            prefix='/api/auth/',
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
