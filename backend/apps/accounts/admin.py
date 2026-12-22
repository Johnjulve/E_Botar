from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.forms import UserChangeForm
from django.contrib.auth.models import User
from django.db import connection

from .models import Program, UserProfile
from .services.account_identity import check_email_ownership, lock_email_destinations


class EmailCheckedUserChangeForm(UserChangeForm):
    def clean_email(self):
        email = self.cleaned_data['email']
        # EmailField trims the submitted value. Treat matching legacy whitespace as unchanged.
        changed = email != (self.initial.get('email') or '').strip()
        # Django admin wraps the change form POST, including validation and save, in one transaction.
        if changed and email:
            lock_email_destinations([email])
        if self.instance.pk:
            # Keep the row available for the foreign key check on another admin's audit entry.
            owner = User.objects.select_for_update(
                no_key=connection.features.has_select_for_no_key_update
            ).get(pk=self.instance.pk)
            if not changed:
                self._preserved_email = owner.email
                return email
        else:
            owner = None
        if email:
            check_email_ownership(email, owner=owner)
        return email

    def save(self, commit=True):
        # Restore the persisted value after ModelForm has validated the trimmed email.
        if hasattr(self, '_preserved_email'):
            self.instance.email = self._preserved_email
        return super().save(commit=commit)


admin.site.unregister(User)


@admin.register(User)
class EmailCheckedUserAdmin(UserAdmin):
    form = EmailCheckedUserChangeForm


@admin.register(Program)
class ProgramAdmin(admin.ModelAdmin):
    list_display = ['name', 'code', 'program_type', 'department', 'is_active', 'created_at']
    list_filter = ['program_type', 'is_active', 'created_at']
    search_fields = ['name', 'code', 'description']
    ordering = ['program_type', 'name']


@admin.register(UserProfile)
class UserProfileAdmin(admin.ModelAdmin):
    list_display = ['user', 'middle_name', 'student_id', 'department', 'course', 'year_level', 'section', 'is_verified', 'created_at']
    list_filter = ['is_verified', 'department', 'course', 'created_at']
    search_fields = ['user__username', 'user__email', 'user__first_name', 'user__last_name', 'middle_name', 'student_id', 'section']
    ordering = ['-created_at']
    readonly_fields = ['student_id', 'created_at', 'updated_at']
