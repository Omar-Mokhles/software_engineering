from urllib.parse import urlparse

from django.core.exceptions import ValidationError
from django.db import models
from django.contrib.auth.models import User


def validate_web_url(value):
    """Only normal web links are allowed (blocks javascript:, ftp:, data: ...)."""
    if urlparse(value).scheme.lower() not in ('http', 'https'):
        raise ValidationError('Only http and https links are allowed.')


class Subject(models.Model):
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name='subjects')
    name = models.CharField(max_length=100)
    description = models.TextField(blank=True, null=True)
    color = models.CharField(max_length=7, default='#3357FF')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'Subject'
        verbose_name_plural = 'Subjects'

    def __str__(self):
        return self.name


class Task(models.Model):

    class StatusChoices(models.TextChoices):
        PENDING = 'pending', 'Pending'
        IN_PROGRESS = 'in_progress', 'In Progress'
        COMPLETED = 'completed', 'Completed'
        CANCELLED = 'cancelled', 'Cancelled'

    subject = models.ForeignKey(Subject, on_delete=models.CASCADE, related_name='tasks')
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True, null=True)
    due_date = models.DateField(blank=True, null=True)
    status = models.CharField(max_length=20, choices=StatusChoices.choices, default=StatusChoices.PENDING)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at']
        verbose_name = 'Task'
        verbose_name_plural = 'Tasks'

    def __str__(self):
        return self.title


class TaskLink(models.Model):
    """A reference attached to a task: a lecture, a Drive folder, a file, a website."""
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name='links')
    title = models.CharField(max_length=100, blank=True)
    url = models.URLField(max_length=500, validators=[validate_web_url])
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return self.title or self.url

    @property
    def domain(self):
        host = urlparse(self.url).hostname or ''
        return host[4:] if host.startswith('www.') else host

    @property
    def label(self):
        return self.title or self.domain or self.url


class AssistantResult(models.Model):
    """One saved answer of the study assistant, kept with the task it was made for."""
    MODE_LABELS = {
        'summarize': 'Summary',
        'explain': 'Explanation',
        'quiz': 'Quiz',
        'keywords': 'Keywords',
        'ask': 'Answer',
    }

    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name='ai_results')
    mode = models.CharField(max_length=20)
    filename = models.CharField(max_length=255, blank=True)
    question = models.CharField(max_length=1000, blank=True)
    # One of {"text": "..."}, {"quiz": [...]} or {"keywords": [...]}
    content = models.JSONField(default=dict)
    truncated = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-pk']

    def __str__(self):
        return f'{self.label} for {self.task}'

    @property
    def label(self):
        return self.MODE_LABELS.get(self.mode, self.mode.title())

    def as_dict(self):
        """What the page needs to show this result again."""
        return {
            'id': self.pk,
            'mode': self.mode,
            'label': self.label,
            'filename': self.filename,
            'question': self.question,
            'truncated': self.truncated,
            'created': self.created_at.isoformat(),
            **self.content,
        }

