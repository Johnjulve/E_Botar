from unittest.mock import patch

from allauth.account.models import EmailAddress
from allauth.socialaccount.models import SocialAccount
from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.test import override_settings
from django.urls import reverse
from rest_framework import serializers
from rest_framework.test import APITestCase

from apps.accounts.models import UserProfile
from apps.accounts.serializers import UserRegistrationSerializer
from apps.accounts.services.account_identity import check_email_ownership


@override_settings(
    REGISTRATION_ALLOWED_EMAIL_DOMAINS=('example.org',),
    CACHES={'default': {
        'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
        'LOCATION': 'registration-email-integrity-tests',
    }},
)
class RegistrationEmailIntegrityTests(APITestCase):
    @staticmethod
    def payload(username, email):
        return {
            'username': username,
            'email': email,
            'password': 'synthetic-password',
            'password_confirm': 'synthetic-password',
            'middle_name': 'Fixture',
        }

    def test_staff_registration_rejects_addresses_owned_in_each_store(self):
        staff = User.objects.create_user('staff', is_staff=True)
        self.client.force_authenticate(staff)
        owner = User.objects.create_user('owner', email='primary@example.org')
        EmailAddress.objects.create(user=owner, email='alias@example.org', verified=True)
        SocialAccount.objects.create(
            user=owner, provider='google', uid='fixture',
            extra_data={'email': 'google@example.org'},
        )

        for email in ('PRIMARY@EXAMPLE.ORG', 'ALIAS@EXAMPLE.ORG', 'GOOGLE@EXAMPLE.ORG'):
            with self.subTest(email=email):
                cache.clear()
                response = self.client.post(
                    reverse('accounts:register'), self.payload('new-student', email)
                )
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.data['email'], ['An account with this email already exists.'],
                )
                self.assertFalse(User.objects.filter(username='new-student').exists())

    def test_second_save_rechecks_ownership_after_overlapping_validation(self):
        first = UserRegistrationSerializer(
            data=self.payload('first', ' Overlap@Example.org ')
        )
        second = UserRegistrationSerializer(
            data=self.payload('second', 'overlap@example.org')
        )
        self.assertTrue(first.is_valid(), first.errors)
        self.assertTrue(second.is_valid(), second.errors)

        user = first.save()
        with self.assertRaises(serializers.ValidationError) as error:
            second.save()
        self.assertIn('email', error.exception.detail)
        self.assertEqual(User.objects.filter(email__iexact=user.email).count(), 1)
        self.assertEqual(user.email, 'overlap@example.org')
        self.assertEqual(UserProfile.objects.get(user=user).middle_name, 'Fixture')

    def test_profile_failure_rolls_back_account_creation(self):
        # The inner registration transaction must roll back within the test transaction.
        signup = UserRegistrationSerializer(data=self.payload('new-student', 'new@example.org'))
        self.assertTrue(signup.is_valid(), signup.errors)
        with patch.object(UserProfile.objects, 'create', side_effect=RuntimeError('profile write')):
            with self.assertRaisesMessage(RuntimeError, 'profile write'):
                signup.save()
        self.assertFalse(User.objects.filter(username='new-student').exists())

    def test_owner_exception_preserves_own_links_and_checks_other_owners(self):
        owner = User.objects.create_user('owner', email='primary@example.org')
        EmailAddress.objects.create(user=owner, email='alias@example.org', verified=True)
        SocialAccount.objects.create(
            user=owner, provider='google', uid='fixture',
            extra_data={'email': 'google@example.org'},
        )
        for email in ('primary@example.org', 'alias@example.org', 'google@example.org'):
            with self.subTest(email=email):
                check_email_ownership(email, owner=owner)
                with self.assertRaises(ValidationError):
                    check_email_ownership(email)

        other = User.objects.create_user('other')
        EmailAddress.objects.create(user=other, email='google@example.org', verified=True)
        with self.assertRaises(ValidationError):
            check_email_ownership('google@example.org', owner=owner)
        with self.assertRaises(ValidationError):
            check_email_ownership('different@example.org', student=owner)

    def test_current_user_rejects_blank_initialization_with_occupied_addresses(self):
        owner = User.objects.create_user('owner', email='primary@example.org')
        EmailAddress.objects.create(user=owner, email='alias@example.org', verified=True)
        SocialAccount.objects.create(
            user=owner, provider='google', uid='fixture',
            extra_data={'email': 'google@example.org'},
        )
        student = User.objects.create_user('student')
        UserProfile.objects.create(user=student)
        self.client.force_authenticate(student)
        for email in ('PRIMARY@EXAMPLE.ORG', 'ALIAS@EXAMPLE.ORG', 'GOOGLE@EXAMPLE.ORG'):
            with self.subTest(email=email):
                cache.clear()
                response = self.client.patch(
                    reverse('accounts:current-user'), {'email': email, 'first_name': 'Fixture'}
                )
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.data['email'], ['An account with this email already exists.'],
                )
                student.refresh_from_db()
                self.assertEqual(student.email, '')
                self.assertEqual(student.first_name, '')

    def test_current_user_initializes_only_blank_email_and_returns_saved_value(self):
        student = User.objects.create_user('student')
        UserProfile.objects.create(user=student)
        EmailAddress.objects.create(user=student, email='own-link@example.org', verified=True)
        self.client.force_authenticate(student)
        url = reverse('accounts:current-user')

        response = self.client.put(url, {'email': 'own-link@example.org'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['user']['email'], 'own-link@example.org')
        response = self.client.patch(url, {'email': 'replacement@example.org'})
        self.assertEqual(response.status_code, 200)
        student.refresh_from_db()
        self.assertEqual(student.email, 'own-link@example.org')

    def test_current_user_update_keeps_email_added_after_user_was_loaded(self):
        student = User.objects.create_user('student')
        UserProfile.objects.create(user=student)
        self.client.force_authenticate(student)
        User.objects.filter(pk=student.pk).update(email='first@example.org')

        response = self.client.patch(
            reverse('accounts:current-user'),
            {'email': 'second@example.org', 'first_name': 'Fixture'},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['user']['email'], 'first@example.org')
        student.refresh_from_db()
        self.assertEqual(student.email, 'first@example.org')
        self.assertEqual(student.first_name, 'Fixture')
