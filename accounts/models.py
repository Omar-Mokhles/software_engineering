from django.contrib.auth.models import User
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


class UserSettings(models.Model):
    """Personal preferences. One row per user, created the first time it is needed."""

    class WeekStart(models.IntegerChoices):
        # The numbers match Python's date.weekday(): Monday is 0 ... Sunday is 6
        SATURDAY = 5, 'Saturday'
        SUNDAY = 6, 'Sunday'
        MONDAY = 0, 'Monday'

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='preferences')
    focus_minutes = models.PositiveSmallIntegerField(
        default=25,
        validators=[MinValueValidator(5), MaxValueValidator(120)],
    )
    week_start = models.PositiveSmallIntegerField(
        choices=WeekStart.choices,
        default=WeekStart.SATURDAY,
    )

    class Meta:
        verbose_name = 'User settings'
        verbose_name_plural = 'User settings'

    def __str__(self):
        return f'Settings of {self.user}'

    @classmethod
    def for_user(cls, user):
        """Returns the user's settings, creating them with the defaults if needed."""
        return cls.objects.get_or_create(user=user)[0]
