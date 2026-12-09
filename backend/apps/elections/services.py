"""
Election Services
Provides caching and optimization for election-related database operations
"""

from django.core.cache import cache
from django.db.models import Count, IntegerField, OuterRef, Subquery
from django.db.models.functions import Coalesce
from django.utils import timezone
from functools import wraps

from .models import SchoolElection, Party, ElectionPosition
from apps.common.core.algorithms import CryptographicAlgorithm
from apps.voting.models import VoteReceipt


def annotate_election_list_metrics(queryset):
    """Add vote receipt and linked-position counts so list/detail serializers avoid N+1 COUNT queries."""
    return queryset.select_related('created_by', 'allowed_department').annotate(
        _vote_receipt_count=Coalesce(Subquery(
            VoteReceipt.objects.filter(
                election_id=OuterRef('pk'),
            )
            .order_by()
            .values('election_id').annotate(
                total=Count('id')
            ).values('total')[:1],
            output_field=IntegerField(),
        ), 0),
        _election_position_count=Coalesce(Subquery(
            ElectionPosition.objects.filter(
                election_id=OuterRef('pk'),
            )
            .order_by()
            .values('election_id').annotate(
                total=Count('id')
            ).values('total')[:1],
            output_field=IntegerField(),
        ), 0),
    )


def cache_result(timeout):
    """
    Decorator to cache function results with specified timeout

    Args:
        timeout (int): Cache timeout in seconds

    Example:
        @cache_result(60)
        def expensive_operation():
            return some_data
    """
    def decorator(func):
        @wraps(func)
        def wrapper(*args, **kwargs):
            # Create cache key from function name and arguments
            key_parts = [func.__name__]

            # Add positional arguments
            key_parts.extend([str(arg) for arg in args])

            # Add keyword arguments
            key_parts.extend([f"{k}:{v}" for k, v in sorted(kwargs.items())])

            # Generate hash for cache key using SHA-256
            key_string = '|'.join(key_parts)
            cache_key = f"election_service_{CryptographicAlgorithm.sha256_hash(key_string)}"

            # Try to get from cache
            result = cache.get(cache_key)

            if result is None:
                # Execute function and cache result
                result = func(*args, **kwargs)
                cache.set(cache_key, result, timeout=timeout)

            return result
        return wrapper
    return decorator


class ElectionDataService:
    """Service class for election data operations with caching"""

    @staticmethod
    @cache_result(120)  # Cache for 2 minutes
    def get_all_active_elections():
        """
        Get elections that are currently within the voting period (start_date <= now <= end_date).
        Only these should be returned as "active" so users cannot access "Cast your vote" after the election ends.
        """
        now = timezone.now()
        base = SchoolElection.objects.filter(
            is_active=True,
            is_paused=False,
            start_date__lte=now,
            end_date__gte=now,
        ).order_by('-start_date')
        return list(annotate_election_list_metrics(base))

    @staticmethod
    @cache_result(180)  # Cache for 3 minutes
    def get_upcoming_elections():
        """
        Get upcoming elections

        Returns:
            QuerySet of upcoming elections
        """
        now = timezone.now()
        base = SchoolElection.objects.filter(
            is_active=True,
            start_date__gt=now,
        ).order_by('start_date')
        return list(annotate_election_list_metrics(base))

    @staticmethod
    @cache_result(300)  # Cache for 5 minutes
    def get_all_parties():
        """
        Get all active parties

        Returns:
            QuerySet of active parties
        """
        return Party.objects.filter(
            is_active=True
        ).order_by('name')

    @staticmethod
    def invalidate_election_cache(election_id):
        """
        Drop cached reads after election-linked data changes.

        The project uses Django's LocMem backend with hashed keys, so keyed deletion is not
        implemented here — the whole cache is cleared. Callers passing ``election_id`` document
        intent for a future keyed backend (Redis) or finer invalidation.
        """
        cache.clear()

    @staticmethod
    def invalidate_all_election_cache():
        """
        Invalidate all election-related cached data
        """
        cache.clear()
