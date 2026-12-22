"""Regression coverage for shared email ownership in Google API sign-in."""

from unittest.mock import patch

from allauth.account.models import EmailAddress
from allauth.socialaccount.models import SocialAccount
from django.contrib.auth.models import User
from django.db import IntegrityError
from django.test import TestCase

from apps.accounts.models import UserProfile
from apps.accounts.oauth import authenticate_or_link_google_user


class GoogleEmailIntegrityTests(TestCase):
    email = 'destination@example.org'
    subject = 'synthetic-google-subject'

    def sign_in(self, email=None, password=''):
        return authenticate_or_link_google_user(
            {'email': email or self.email, 'email_verified': True, 'sub': self.subject},
            existing_account_password=password,
        )

    @patch('apps.accounts.oauth.load_feature_flags', return_value={'user_registration': True})
    def test_new_signup_rejects_another_accounts_allauth_email(self, _flags):
        owner = User.objects.create_user('owner', email='primary@example.org')
        EmailAddress.objects.create(user=owner, email=self.email.upper(), verified=True)

        user, error, status = self.sign_in()

        self.assertIsNone(user)
        self.assertEqual(status, 409)
        self.assertEqual(error['code'], 'email_ownership_conflict')
        self.assertFalse(User.objects.filter(email__iexact=self.email).exists())
        self.assertFalse(SocialAccount.objects.filter(uid=self.subject).exists())

    @patch('apps.accounts.oauth.load_feature_flags', return_value={'user_registration': True})
    def test_new_signup_rejects_another_accounts_google_email(self, _flags):
        owner = User.objects.create_user('owner', email='primary@example.org')
        SocialAccount.objects.create(
            user=owner, provider='google', uid='different-subject', extra_data={'email': self.email}
        )

        user, error, status = self.sign_in()

        self.assertIsNone(user)
        self.assertEqual(status, 409)
        self.assertEqual(error['code'], 'email_ownership_conflict')
        self.assertFalse(User.objects.filter(email__iexact=self.email).exists())
        self.assertFalse(SocialAccount.objects.filter(uid=self.subject).exists())

    def test_preimported_link_rejects_another_owner_without_clearing_first_login(self):
        owner = User.objects.create_user('owner', email='primary@example.org')
        student = User.objects.create_user('student', email=self.email)
        profile = UserProfile.objects.create(user=student, must_change_password=True)
        EmailAddress.objects.create(user=owner, email=self.email, verified=True)

        user, error, status = self.sign_in()

        profile.refresh_from_db()
        self.assertIsNone(user)
        self.assertEqual(status, 409)
        self.assertEqual(error['code'], 'email_ownership_conflict')
        self.assertTrue(profile.must_change_password)
        self.assertFalse(SocialAccount.objects.filter(uid=self.subject).exists())

    def test_preimported_link_allows_own_allauth_email_with_registration_closed(self):
        student = User.objects.create_user('student', email=self.email)
        profile = UserProfile.objects.create(user=student, must_change_password=True)
        EmailAddress.objects.create(user=student, email=self.email, verified=True)

        with patch('apps.accounts.oauth.load_feature_flags', return_value={'user_registration': False}):
            user, error, status = self.sign_in()

        profile.refresh_from_db()
        self.assertEqual((user, error, status), (student, None, 200))
        self.assertFalse(profile.must_change_password)
        self.assertEqual(SocialAccount.objects.get(uid=self.subject).user, student)

    def test_password_link_allows_own_allauth_email_after_confirmation(self):
        password = 'synthetic-student-password'
        student = User.objects.create_user('student', email=self.email, password=password)
        EmailAddress.objects.create(user=student, email=self.email, verified=True)

        user, error, status = self.sign_in()
        self.assertIsNone(user)
        self.assertEqual(status, 409)
        self.assertTrue(error['requires_password'])
        self.assertFalse(SocialAccount.objects.filter(uid=self.subject).exists())
        self.assertEqual(self.sign_in(password=password), (student, None, 200))
        self.assertEqual(SocialAccount.objects.get(uid=self.subject).user, student)

    def test_existing_subject_keeps_its_link_if_google_email_has_changed(self):
        linked = User.objects.create_user('linked', email='original@example.org')
        User.objects.create_user('other', email=self.email)
        social = SocialAccount.objects.create(
            user=linked, provider='google', uid=self.subject, extra_data={'email': linked.email}
        )

        self.assertEqual(self.sign_in(), (linked, None, 200))
        social.refresh_from_db()
        self.assertEqual(social.extra_data['email'], linked.email)

    def test_unused_email_creates_a_google_account_only_when_registration_is_enabled(self):
        with patch('apps.accounts.oauth.load_feature_flags', return_value={'user_registration': False}):
            user, error, status = self.sign_in()
        self.assertIsNone(user)
        self.assertEqual(status, 403)
        self.assertEqual(error['code'], 'unlisted_roster_email')
        self.assertFalse(User.objects.filter(email=self.email).exists())

        with patch('apps.accounts.oauth.load_feature_flags', return_value={'user_registration': True}):
            user, error, status = self.sign_in()
        self.assertEqual((error, status), (None, 200))
        self.assertEqual(user.email, self.email)
        self.assertFalse(user.has_usable_password())
        self.assertTrue(UserProfile.objects.filter(user=user).exists())
        self.assertEqual(SocialAccount.objects.get(uid=self.subject).user, user)

    @patch('apps.accounts.oauth.load_feature_flags', return_value={'user_registration': True})
    @patch('apps.accounts.oauth.SocialAccount.objects.create', side_effect=IntegrityError('synthetic'))
    @patch('apps.accounts.oauth.logger.exception')
    def test_failed_google_signup_rolls_back_user_and_profile(self, _log, _create, _flags):
        user, _, status = self.sign_in()

        self.assertIsNone(user)
        self.assertEqual(status, 503)
        self.assertFalse(User.objects.filter(email__iexact=self.email).exists())
        self.assertFalse(UserProfile.objects.exists())
        self.assertFalse(SocialAccount.objects.filter(uid=self.subject).exists())
