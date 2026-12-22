"""Account identity checks shared by roster preview and import."""

import io

import openpyxl
from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.accounts.models import UserProfile
from apps.common.models import ActivityLog


@override_settings(CACHES={'default': {
    'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
    'LOCATION': 'roster-identity-tests',
}})
class RosterIdentityTests(APITestCase):
    header = 'Student ID,Email,First Name,Last Name'
    new_row = '2026-90000,new@example.org,New,Student'

    @classmethod
    def setUpTestData(cls):
        def account(name, number, **flags):
            user = User.objects.create_user(username=name, email=f'{name}@example.org', **flags)
            UserProfile.objects.create(user=user, student_id=f'2026-{number}')
            return user

        cls.admin = account('admin', '10000', is_superuser=True)
        cls.ana = account('ana', '10001')
        account('ben', '10002')
        cls.staff = account('staff', '10003', is_staff=True)
        account('inactive', '10004', is_active=False)

    def setUp(self):
        self.client.force_authenticate(user=self.admin)

    def upload(self, action, *rows, deactivate=False, excel=False, preview_token=None):
        cache.clear()  # Isolate request throttles across the conflict matrix.
        if excel:
            book = openpyxl.Workbook()
            for line in (self.header, *rows):
                book.active.append(line.split(','))
            buffer = io.BytesIO()
            book.save(buffer)
            upload = SimpleUploadedFile('roster.xlsx', buffer.getvalue())
        else:
            upload = SimpleUploadedFile('roster.csv', '\n'.join((self.header, *rows)).encode())
        prefix = '/api/v1/auth/' if action == 'preview' else '/api/auth/'
        payload = {'file': upload, 'deactivate_unlisted': str(deactivate)}
        if preview_token is not None:
            payload['preview_token'] = preview_token
        return self.client.post(f'{prefix}students/roster-{action}/', payload)

    @staticmethod
    def account_state():
        return list(User.objects.order_by('pk').values_list(
            'pk', 'email', 'first_name', 'last_name', 'is_active',
            'profile__student_id', 'profile__is_verified',
        ))

    def assert_rejected(self, *rows, **options):
        before = self.account_state()
        response = self.upload('import', *rows, **options)
        self.assertEqual(response.status_code, 400)
        self.assertTrue(response.data['error'])
        self.assertTrue(response.data['errors'])
        self.assertEqual(self.account_state(), before)
        self.assertFalse(ActivityLog.objects.filter(action='import').exists())

    def test_excel_email_change_requires_review_and_blocks_other_rows(self):
        rows = (self.new_row, '2026-10001,changed@example.org,Ana,Cruz')
        # Staff users cannot review or approve bulk email changes; the batch remains blocked without exposing current_email.
        self.client.force_authenticate(user=self.staff)
        response = self.upload('preview', *rows, excel=True)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['import_blocked'])
        self.assertFalse(response.data['can_approve_email_changes'])
        self.assertFalse(response.data['requires_email_approval'])
        self.assertEqual(response.data['stats']['valid_count'], 1)
        self.assertEqual(response.data['stats']['error_count'], 1)
        self.assertEqual(response.data['stats']['to_update_count'], 0)
        self.assertEqual(response.data['stats']['email_change_count'], 0)
        self.assertEqual(response.data['preview']['to_deactivate'], [])
        error = response.data['errors'][0]
        self.assertEqual(error['row_number'], 3)
        self.assertEqual(error['name'], 'Ana Cruz')
        self.assertEqual(error['email'], 'changed@example.org')
        self.assertNotIn(self.ana.email, str(error))
        self.assertEqual(error['code'], 'email_change_requires_review')
        self.assertTrue(error['errors'])
        self.assert_rejected(*rows, excel=True)

        # Superusers see eligible email changes for explicit review; importing without approval skips Ana completely.
        self.client.force_authenticate(user=self.admin)
        admin_preview = self.upload('preview', *rows, excel=True)
        self.assertEqual(admin_preview.status_code, 200)
        self.assertFalse(admin_preview.data['import_blocked'])
        self.assertTrue(admin_preview.data['can_approve_email_changes'])
        self.assertTrue(admin_preview.data['requires_email_approval'])
        self.assertEqual(admin_preview.data['stats']['email_change_count'], 1)
        self.assertEqual(admin_preview.data['preview']['email_changes'][0]['current_email'], self.ana.email)
        self.assertEqual(admin_preview.data['preview']['email_changes'][0]['new_email'], 'changed@example.org')
        self.assertNotIn('user_id', admin_preview.data['preview']['email_changes'][0])

        unapproved_only = self.upload('import', '2026-10001,changed@example.org,Ana,Cruz', excel=True)
        self.assertEqual(unapproved_only.status_code, 400)
        self.ana.refresh_from_db()
        self.assertEqual(self.ana.email, 'ana@example.org')
        self.assertEqual(self.ana.first_name, '')

    def test_direct_import_never_picks_an_owner_or_reactivates_accounts(self):
        for student_id, email in (
            ('2026-10001', 'ben@example.org'),
            ('2026-99999', 'ana@example.org'),
            ('', 'ana@example.org'),
            ('2026-10003', 'other@example.org'),
            ('2026-99999', 'ADMIN@example.org'),
            ('2026-10004', 'inactive@example.org'),
        ):
            with self.subTest(student_id=student_id, email=email):
                self.assert_rejected(self.new_row, f'{student_id},{email},Edited,Student')

    def test_import_rechecks_email_ownership_after_preview(self):
        row = '202610001,ANA@example.org,Ana,Cruz'
        preview = self.upload('preview', row)
        self.assertFalse(preview.data['import_blocked'])
        self.assertEqual(preview.data['stats']['to_update_count'], 1)
        User.objects.create_user(username='other', email='Ana@example.org')
        self.assert_rejected(row, deactivate=True)

    def test_duplicate_identity_blocks_entire_upload(self):
        for duplicate in ('202690000,other@example.org,A,B', '2026-90001,NEW@example.org,A,B'):
            with self.subTest(duplicate=duplicate):
                preview = self.upload('preview', self.new_row, duplicate)
                self.assertTrue(preview.data['import_blocked'])
                self.assert_rejected(self.new_row, duplicate)

    def test_invalid_name_disables_deactivation_but_allows_valid_rows(self):
        rows = ('202610001,ANA@example.org,Ana,Cruz', '2026-10002,ben@example.org,,Lee', self.new_row)
        preview = self.upload('preview', *rows)
        self.assertFalse(preview.data['import_blocked'])
        self.assertEqual(preview.data['stats']['to_deactivate_count'], 0)
        self.assertEqual(preview.data['preview']['to_deactivate'], [])
        self.assert_rejected(*rows, deactivate=True)
        response = self.upload('import', *rows, preview_token=preview.data['preview_token'])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['created_count'], 1)
        self.assertEqual(response.data['updated_count'], 1)
        self.assertEqual(response.data['errors_count'], 1)
        self.ana.refresh_from_db()
        self.assertEqual(self.ana.first_name, 'Ana')
        self.assertEqual(self.ana.email, 'ana@example.org')
        self.assertTrue(User.objects.get(username='ben').is_active)
