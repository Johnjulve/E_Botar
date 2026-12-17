from django.urls import path, include
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView
from . import views
from .api.roster import student_roster_export

app_name = 'accounts'

router = DefaultRouter()
router.register(r'profiles', views.UserProfileViewSet, basename='profile')
router.register(r'departments', views.DepartmentViewSet, basename='department')
router.register(r'courses', views.CourseViewSet, basename='course')
router.register(r'programs', views.ProgramViewSet, basename='program')

urlpatterns = [
    # Current user
    path('me/', views.current_user, name='current-user'),
    # Student count
    path('student-count/', views.student_count, name='student-count'),
    # User count (staff/admin only)
    path('user-count/', views.user_count, name='user-count'),
    # Unified user directory (students + staff/admin)
    path('directory/', views.UserDirectoryView.as_view(), name='user-directory'),
    # Registration
    path('register/', views.UserRegistrationView.as_view(), name='register'),
    # JWT Token endpoints - using custom view that accepts email or username
    path('token/', views.CustomTokenObtainPairView.as_view(), name='token-obtain'),
    path('token/refresh/', TokenRefreshView.as_view(), name='token-refresh'),
    path('google/', views.google_login, name='google-login'),
    # Student Roster Synchronization
    path('students/roster-export/', student_roster_export, name='student-roster-export'),
    path('students/roster-preview/', views.student_roster_preview, name='student-roster-preview'),
    path('students/roster-import/', views.student_roster_import, name='student-roster-import'),
    # ViewSet routes
    path('', include(router.urls)),
]

