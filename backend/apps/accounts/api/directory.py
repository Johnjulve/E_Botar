"""Read-only endpoints for the user directory and account counts."""

from django.contrib.auth.models import User
from django.db.models import Q
from rest_framework import generics
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.common.http.pagination import StandardResultsSetPagination
from apps.common.http.permissions import IsStaffOrSuperUser

from ..models import UserProfile
from ..profile_list_filters import apply_profile_list_filters
from ..serializers import UserProfileListSerializer


class UserDirectoryView(generics.ListAPIView):
    serializer_class = UserProfileListSerializer
    permission_classes = [IsAuthenticated, IsStaffOrSuperUser]
    pagination_class = StandardResultsSetPagination

    def get_queryset(self):
        query_params = self.request.query_params
        queryset = UserProfile.objects.select_related('user', 'department', 'course')

        directory_type = (query_params.get('type') or 'students').lower()
        if directory_type == 'staff':
            queryset = queryset.filter(Q(user__is_staff=True) | Q(user__is_superuser=True))
        else:
            queryset = queryset.filter(user__is_staff=False, user__is_superuser=False)

        queryset = apply_profile_list_filters(
            queryset,
            query_params,
            include_email_search=True,
        )
        return queryset.order_by('user__last_name', 'user__first_name', 'user__username')


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def student_count(request):
    total_students = User.objects.filter(
        is_staff=False,
        is_superuser=False,
        is_active=True,
    ).count()
    return Response({'total_students': total_students})


@api_view(['GET'])
@permission_classes([IsAuthenticated, IsStaffOrSuperUser])
def user_count(request):
    total_users = User.objects.count()
    total_active_users = User.objects.filter(is_active=True).count()
    return Response({
        'total_users': total_users,
        'total_active_users': total_active_users,
        'total_inactive_users': total_users - total_active_users,
    })
