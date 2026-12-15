from django.contrib import admin
from .models import AssistantResult, Subject, Task, TaskLink

@admin.register(Subject)
class SubjectAdmin(admin.ModelAdmin):
    list_display = ('name', 'owner', 'color')
    search_fields = ('name',)

@admin.register(Task)
class TaskAdmin(admin.ModelAdmin):
    list_display = ('title', 'subject', 'due_date', 'status')
    list_filter = ('status', 'due_date')
    search_fields = ('title',)

@admin.register(TaskLink)
class TaskLinkAdmin(admin.ModelAdmin):
    list_display = ('label', 'task', 'url')


@admin.register(AssistantResult)
class AssistantResultAdmin(admin.ModelAdmin):
    list_display = ('label', 'task', 'filename', 'created_at')
