"""Admin corrections to student sign-in email addresses."""

from unittest.mock import patch

from allauth.account.models import EmailAddress
from allauth.socialaccount.models import SocialAccount
from django.contrib.auth.models import User
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.accounts.models import UserProfile
from apps.common.models import ActivityLog


@override_settings(CACHES={'default': {
    'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
    'LOCATION': 'admin-email-tests',
}})
class AdminEmailTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_user('admin', 'admin@snsu.edu.ph', is_superuser=True)
        cls.staff = User.objects.create_user('staff', 'Staff@snsu.edu.ph', is_staff=True)
        cls.student = User.objects.create_user('ana', 'old@snsu.edu.ph', password='test-only-pass')
        cls.profile = UserProfile.objects.create(user=cls.student, student_id='2026-00001')
        User.objects.create_user('inactive', 'Inactive@snsu.edu.ph', is_active=False)

    def setUp(self):
        self.client.force_authenticate(user=self.admin)
        self.payload = {
            'current_email': self.student.email,
            'new_email': '  Ana@SNSU.EDU.PH ',
            'reason': 'Registrar correction',
            'confirmed': True,
        }

    def submit(self, profile=None, prefix='/api/v1/auth/'):
        profile = profile or self.profile
        url = f'{prefix}profiles/{profile.pk}/change_email/'
        return self.client.post(url, self.payload, format='json')

    def assert_rejected(self, profile=None, status=400):
        before = list(User.objects.order_by('pk').values_list('pk', 'email'))
        response = self.submit(profile)
        self.assertEqual(response.status_code, status)
        if status == 400:
            self.assertTrue(response.data['error'])
        self.assertEqual(list(User.objects.order_by('pk').values_list('pk', 'email')), before)
        self.assertFalse(ActivityLog.objects.filter(action='update', resource_type='User').exists())

    def test_change_preserves_account_and_switches_email_login(self):
        password_hash = self.student.password
        response = self.submit()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['email'], 'ana@snsu.edu.ph')
        self.student.refresh_from_db()
        self.profile.refresh_from_db()
        self.assertEqual(self.student.email, 'ana@snsu.edu.ph')
        self.assertEqual(self.student.password, password_hash)
        self.assertEqual(self.student.username, 'ana')
        self.assertEqual(self.profile.user_id, self.student.pk)
        self.assertEqual(self.profile.student_id, '2026-00001')

        self.assertEqual(self.submit().status_code, 400)
        log = ActivityLog.objects.get(action='update', resource_type='User')
        self.assertEqual(log.user_id, self.admin.pk)
        self.assertEqual(log.resource_id, self.student.pk)
        self.assertEqual(log.metadata['operation'], 'change_email')
        self.assertEqual(log.metadata['reason'], self.payload['reason'])
        self.assert_redacted(log)

        self.client.force_authenticate(user=None)
        for email, expected in (('old@snsu.edu.ph', 400), ('ana@snsu.edu.ph', 200)):
            with self.subTest(email=email):
                login = self.client.post('/api/auth/token/', {
                    'email': email, 'password': 'test-only-pass',
                }, format='json')
                self.assertEqual(login.status_code, expected)

    def assert_redacted(self, log):
        audit = f'{log.description} {log.metadata}'.lower()
        self.assertNotIn('old@snsu.edu.ph', audit)
        self.assertNotIn('ana@snsu.edu.ph', audit)

    def test_reason_cannot_expose_addresses_in_audit(self):
        self.payload['reason'] = 'Correct OLD@snsu.edu.ph to ana@snsu.edu.ph'
        self.assertEqual(self.submit().status_code, 200)
        self.assert_redacted(ActivityLog.objects.get(action='update', resource_type='User'))

    def test_missing_current_email_is_distinct_from_explicit_blank(self):
        User.objects.filter(pk=self.student.pk).update(email='')
        del self.payload['current_email']
        self.assert_rejected()
        self.payload['current_email'] = ''
        self.assertEqual(self.submit(prefix='/api/auth/').status_code, 200)
        self.student.refresh_from_db()
        self.assertEqual(self.student.email, 'ana@snsu.edu.ph')

    def test_requires_explicit_confirmation_reason_and_fresh_valid_addresses(self):
        original = self.payload
        for field, values in (
            ('confirmed', (False, 'true', 1)),
            ('reason', (' ', 'x' * 251)),
            ('current_email', ('stale@snsu.edu.ph',)),
            ('new_email', (
                'invalid', 'ana@straße.de', 'OLD@snsu.edu.ph', 'staff@snsu.edu.ph', 'inactive@snsu.edu.ph',
            )),
        ):
            for value in (None, *values):
                with self.subTest(field=field, value=value):
                    self.payload = original.copy()
                    if value is None:
                        del self.payload[field]
                    else:
                        self.payload[field] = value
                    self.assert_rejected()

    def test_only_superusers_can_change_student_email(self):
        for actor, expected in ((None, 401), (self.staff, 403), (self.student, 403)):
            with self.subTest(actor=actor):
                self.client.force_authenticate(user=actor)
                self.assert_rejected(status=expected)

    def test_cannot_change_staff_or_admin_addresses(self):
        for user in (self.staff, self.admin):
            with self.subTest(user=user):
                self.payload['current_email'] = user.email
                self.assert_rejected(UserProfile.objects.create(user=user))

    def test_google_link_requires_separate_review(self):
        link = SocialAccount.objects.create(provider='google', uid='test-id', user=self.student)
        self.assert_rejected()
        link.refresh_from_db()
        self.assertEqual(link.user_id, self.student.pk)

    def test_addresses_reserved_by_other_sign_in_methods_are_rejected(self):
        EmailAddress.objects.create(user=self.staff, email='Ana@snsu.edu.ph', verified=True)
        SocialAccount.objects.create(
            user=self.staff, provider='google', uid='staff-id',
            extra_data={'email': 'Other@snsu.edu.ph'},
        )
        for address in ('ana@snsu.edu.ph', 'other@snsu.edu.ph'):
            with self.subTest(address=address):
                self.payload['new_email'] = address
                self.assert_rejected()

    def test_failed_audit_write_rolls_back_email_change(self):
        with patch.object(ActivityLog.objects, 'create', side_effect=RuntimeError('Audit unavailable')):
            with self.assertRaisesRegex(RuntimeError, 'Audit unavailable'):
                self.submit()
        self.student.refresh_from_db()
        self.assertEqual(self.student.email, self.payload['current_email'])
