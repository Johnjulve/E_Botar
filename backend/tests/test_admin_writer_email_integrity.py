"""Email ownership checks for built-in Django admin and the superuser command."""

from io import StringIO
from unittest.mock import patch

from allauth.account.models import EmailAddress
from allauth.socialaccount.models import SocialAccount
from django.contrib.auth.models import User
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connection
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone


@override_settings(STORAGES={
    'default': {'BACKEND': 'django.core.files.storage.InMemoryStorage'},
    'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'},
})
class AdminWriterEmailIntegrityTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.operator = User.objects.create_superuser('operator', 'operator@example.org')
        cls.owner = User.objects.create_user('owner', 'owner@example.org')
        cls.subject = User.objects.create_user('subject', 'subject@example.org')
        EmailAddress.objects.create(user=cls.owner, email='allauth@example.org', verified=True)
        SocialAccount.objects.create(
            user=cls.owner,
            provider='google',
            uid='synthetic-admin-owner',
            extra_data={'email': 'google@example.org'},
        )

    def edit_subject(self, email):
        self.client.force_login(self.operator)
        joined_at = timezone.localtime(self.subject.date_joined)
        return self.client.post(
            reverse('admin:auth_user_change', args=[self.subject.pk]),
            {
                'username': self.subject.username,
                'first_name': 'Edited',
                'email': email,
                'is_active': 'on',
                'date_joined_0': joined_at.date().isoformat(),
                'date_joined_1': joined_at.time().strftime('%H:%M:%S'),
                '_save': 'Save',
            },
        )

    def enforce_superuser(self, email, username='subject'):
        call_command(
            'superuser',
            username=username,
            email=email,
            password='synthetic-command-password',
            no_input=True,
            stdout=StringIO(),
        )

    def test_admin_rejects_other_accounts_primary_and_linked_addresses(self):
        for email in ('OWNER@example.org', 'allauth@example.org', 'google@example.org'):
            with self.subTest(email=email):
                response = self.edit_subject(email)
                self.assertEqual(response.status_code, 200)
                self.assertIn('email', response.context['adminform'].form.errors)
                self.subject.refresh_from_db()
                self.assertEqual(self.subject.email, 'subject@example.org')
                self.assertEqual(self.subject.first_name, '')

    def test_admin_allows_own_linked_address_and_preserves_unchanged_legacy_email(self):
        # An unrelated admin edit should remain possible for a legacy duplicate.
        User.objects.filter(pk=self.subject.pk).update(email=self.owner.email)
        response = self.edit_subject(self.owner.email)
        self.assertEqual(response.status_code, 302, response.context and response.context['adminform'].form.errors)
        self.subject.refresh_from_db()
        self.assertEqual(self.subject.email, self.owner.email)
        self.assertEqual(self.subject.first_name, 'Edited')

        EmailAddress.objects.create(user=self.subject, email='own-alias@example.org', verified=True)
        response = self.edit_subject('own-alias@example.org')
        self.assertEqual(response.status_code, 302, response.context and response.context['adminform'].form.errors)
        self.subject.refresh_from_db()
        self.assertEqual(self.subject.email, 'own-alias@example.org')

    def test_admin_preserves_padded_legacy_email_during_unrelated_edit(self):
        padded = f' {self.owner.email} '
        User.objects.filter(pk=self.subject.pk).update(email=padded)

        response = self.edit_subject(padded)
        self.assertEqual(response.status_code, 302, response.context and response.context['adminform'].form.errors)
        self.subject.refresh_from_db()
        self.assertEqual(self.subject.email, padded)
        self.assertEqual(self.subject.first_name, 'Edited')

    def test_admin_locks_user_without_blocking_foreign_key_checks_when_supported(self):
        for supports_no_key in (False, True):
            with self.subTest(supports_no_key=supports_no_key):
                locked_users = User.objects.all()
                with (
                    patch.object(connection.features, 'has_select_for_no_key_update', supports_no_key),
                    patch.object(User.objects, 'select_for_update', return_value=locked_users) as lock,
                ):
                    self.assertEqual(self.edit_subject('subject@example.org').status_code, 302)
                lock.assert_called_once_with(no_key=supports_no_key)

    def test_command_rejects_other_accounts_addresses_without_elevating_subject(self):
        for email in ('OWNER@example.org', 'allauth@example.org', 'google@example.org'):
            with self.subTest(email=email):
                with self.assertRaises(CommandError):
                    self.enforce_superuser(email)
                self.subject.refresh_from_db()
                self.assertEqual(self.subject.email, 'subject@example.org')
                self.assertFalse(self.subject.is_superuser)
                self.assertFalse(self.subject.is_staff)

    def test_command_blocks_linked_email_for_creation_and_allows_unused_email(self):
        with self.assertRaises(CommandError):
            self.enforce_superuser('allauth@example.org', username='newoperator')
        self.assertFalse(User.objects.filter(username='newoperator').exists())
        self.enforce_superuser('newoperator@example.org', username='newoperator')
        self.assertTrue(User.objects.get(username='newoperator').is_superuser)

    def test_command_preserves_exact_email_lookup_for_same_owner(self):
        self.enforce_superuser(self.owner.email, username='renamedowner')
        self.owner.refresh_from_db()
        self.assertEqual(self.owner.username, 'renamedowner')
        self.assertEqual(self.owner.email, 'owner@example.org')
        self.assertTrue(self.owner.is_superuser)
