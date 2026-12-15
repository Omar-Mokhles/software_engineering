from datetime import date, timedelta

from django.shortcuts import render, redirect, get_object_or_404
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db.models import Count, F, Q
from django.http import JsonResponse
from django.utils import timezone
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_POST

from accounts.models import UserSettings
from . import assistant
from .models import AssistantResult, Subject, Task, TaskLink
from .forms import SubjectForm, TaskForm, TaskLinkForm


MAX_LINKS_PER_TASK = 20
MAX_SAVED_RESULTS_PER_TASK = 30


def _is_ajax(request):
    return request.headers.get('x-requested-with') == 'XMLHttpRequest'


def _client_today(request):
    """
    The user's own "today". The browser stores its local date in a cookie
    (see base.html), so grouping is right even when the server runs in UTC.
    Falls back to the server date on the very first visit.
    """
    server_today = timezone.localdate()
    try:
        client_today = date.fromisoformat(request.COOKIES.get('taskat_today', ''))
    except ValueError:
        return server_today
    # Ignore anything that is not plausibly "today" (time zones differ by under 2 days)
    if abs((client_today - server_today).days) <= 1:
        return client_today
    return server_today


def _with_progress(subjects):
    """Adds task_total and task_done to each subject in a single query."""
    return subjects.annotate(
        task_total=Count('tasks'),
        task_done=Count('tasks', filter=Q(tasks__status=Task.StatusChoices.COMPLETED)),
    )


@login_required
def home_view(request):
    today = _client_today(request)
    prefs = UserSettings.for_user(request.user)
    # The calendar week that contains today, starting on the user's chosen day
    week_start = today - timedelta(days=(today.weekday() - prefs.week_start) % 7)
    week_end = week_start + timedelta(days=6)

    subjects = _with_progress(Subject.objects.filter(owner=request.user))

    open_tasks = list(
        Task.objects
        .filter(subject__owner=request.user,
                status__in=[Task.StatusChoices.PENDING, Task.StatusChoices.IN_PROGRESS])
        .select_related('subject')
        .order_by(F('due_date').asc(nulls_last=True), 'created_at')
    )

    # Group open tasks by when they are due
    buckets = {'late': [], 'today': [], 'week': [], 'later': [], 'none': []}
    for task in open_tasks:
        d = task.due_date
        if d is None:
            buckets['none'].append(task)
        elif d < today:
            buckets['late'].append(task)
        elif d == today:
            buckets['today'].append(task)
        elif d <= week_end:
            buckets['week'].append(task)
        else:
            buckets['later'].append(task)

    labels = [('late', 'Late'), ('today', 'Today'), ('week', 'This week'),
              ('later', 'Later'), ('none', 'No date')]
    groups = [{'key': key, 'label': label, 'tasks': buckets[key]}
              for key, label in labels if buckets[key]]

    # The whole calendar week, with the number of open tasks due on each day
    per_day = {}
    for task in open_tasks:
        if task.due_date and week_start <= task.due_date <= week_end:
            per_day[task.due_date] = per_day.get(task.due_date, 0) + 1
    week = []
    for i in range(7):
        day = week_start + timedelta(days=i)
        week.append({'date': day, 'count': per_day.get(day, 0),
                     'is_today': day == today, 'is_past': day < today})

    context = {
        'subjects': subjects,
        'groups': groups,
        'up_next': open_tasks[0] if open_tasks else None,
        'has_tasks': Task.objects.filter(subject__owner=request.user).exists(),
        'week': week,
        'late_count': len(buckets['late']),
        'today': today,
    }
    return render(request, 'planner/home.html', context)


@login_required
def subject_list(request):
    subjects = _with_progress(Subject.objects.filter(owner=request.user))
    return render(request, 'planner/subject_list.html', {'subjects': subjects})

@login_required
def subject_detail(request, pk):
    subject = get_object_or_404(Subject, pk=pk, owner=request.user)
    tasks = subject.tasks.all()
    return render(request, 'planner/subject_detail.html', {'subject': subject, 'tasks': tasks})

@login_required
def subject_create(request):
    if request.method == 'POST':
        form = SubjectForm(request.POST)
        if form.is_valid():
            subject = form.save(commit=False)
            subject.owner = request.user
            subject.save()
            return redirect('planner:subject_list')
    else:
        form = SubjectForm()
    return render(request, 'planner/subject_form.html', {'form': form, 'title': 'Add a new subject'})

@login_required
def subject_update(request, pk):
    subject = get_object_or_404(Subject, pk=pk, owner=request.user)
    if request.method == 'POST':
        form = SubjectForm(request.POST, instance=subject)
        if form.is_valid():
            form.save()
            return redirect('planner:subject_detail', pk=subject.pk)
    else:
        form = SubjectForm(instance=subject)
    return render(request, 'planner/subject_form.html', {'form': form, 'title': 'Edit subject'})

@login_required
def subject_delete(request, pk):
    subject = get_object_or_404(Subject, pk=pk, owner=request.user)
    if request.method == 'POST':
        subject.delete()
        return redirect('planner:subject_list')
    return render(request, 'planner/subject_confirm_delete.html', {'subject': subject})


@login_required
def task_list(request):
    tasks = Task.objects.filter(subject__owner=request.user).order_by('due_date')
    return render(request, 'planner/task_list.html', {'tasks': tasks})

@login_required
def task_detail(request, pk):
    task = get_object_or_404(Task, pk=pk, subject__owner=request.user)
    prefs = UserSettings.for_user(request.user)
    return render(request, 'planner/task_detail.html', {
        'task': task,
        'focus_minutes': prefs.focus_minutes,
        'focus_options': sorted({15, 25, 45, prefs.focus_minutes}),
        'saved_results': [r.as_dict() for r in task.ai_results.all()],
        'assistant_ready': assistant.is_configured(),
        'assistant_max_mb': assistant.MAX_FILE_BYTES // (1024 * 1024),
    })

@login_required
def task_create(request, subject_pk=None):
    initial_data = {}
    if subject_pk:
        subject = get_object_or_404(Subject, pk=subject_pk, owner=request.user)
        initial_data['subject'] = subject

    if request.method == 'POST':
        form = TaskForm(request.POST, user=request.user)
        if form.is_valid():
            form.save()
            return redirect('planner:task_list')
    else:
        form = TaskForm(initial=initial_data, user=request.user)

    return render(request, 'planner/task_form.html', {'form': form, 'title': 'Add a new task'})

@login_required
def task_update(request, pk):
    task = get_object_or_404(Task, pk=pk, subject__owner=request.user)
    if request.method == 'POST':
        form = TaskForm(request.POST, instance=task, user=request.user)
        if form.is_valid():
            form.save()
            return redirect('planner:task_detail', pk=task.pk)
    else:
        form = TaskForm(instance=task, user=request.user)
    return render(request, 'planner/task_form.html', {'form': form, 'title': 'Edit Task'})

@login_required
def task_delete(request, pk):
    task = get_object_or_404(Task, pk=pk, subject__owner=request.user)
    if request.method == 'POST':
        task.delete()
        if _is_ajax(request):
            return JsonResponse({'ok': True})
        return redirect('planner:task_list')
    return render(request, 'planner/task_confirm_delete.html', {'task': task})


@login_required
@require_POST
def task_set_status(request, pk):
    """Changes only the status of one task (used by the one-click buttons)."""
    task = get_object_or_404(Task, pk=pk, subject__owner=request.user)
    new_status = request.POST.get('status')

    if new_status not in Task.StatusChoices.values:
        if _is_ajax(request):
            return JsonResponse({'ok': False, 'error': 'Invalid status'}, status=400)
        return redirect('planner:task_detail', pk=task.pk)

    task.status = new_status
    task.save(update_fields=['status', 'updated_at'])

    if _is_ajax(request):
        return JsonResponse({'ok': True, 'status': task.status, 'label': task.get_status_display()})

    next_url = request.POST.get('next', '')
    if next_url and url_has_allowed_host_and_scheme(next_url, allowed_hosts={request.get_host()}):
        return redirect(next_url)
    return redirect('planner:task_detail', pk=task.pk)


# ---------------------------------------------------------------- task links

@login_required
@require_POST
def task_link_add(request, pk):
    task = get_object_or_404(Task, pk=pk, subject__owner=request.user)
    if task.links.count() >= MAX_LINKS_PER_TASK:
        messages.error(request, f'A task can have up to {MAX_LINKS_PER_TASK} links.')
        return redirect('planner:task_detail', pk=task.pk)

    form = TaskLinkForm(request.POST)
    if form.is_valid():
        link = form.save(commit=False)
        link.task = task
        link.save()
        messages.success(request, 'Link added.')
    else:
        problem = next(iter(form.errors.values()))[0]
        messages.error(request, f'Link not added. {problem}')
    return redirect('planner:task_detail', pk=task.pk)


@login_required
@require_POST
def task_link_delete(request, pk, link_pk):
    link = get_object_or_404(TaskLink, pk=link_pk, task__pk=pk,
                             task__subject__owner=request.user)
    link.delete()
    messages.success(request, 'Link removed.')
    return redirect('planner:task_detail', pk=pk)


# ---------------------------------------------------------------- study assistant

@login_required
@require_POST
def task_assistant(request, pk):
    task = get_object_or_404(Task, pk=pk, subject__owner=request.user)

    def fail(message, status=400):
        return JsonResponse({'ok': False, 'error': message}, status=status)

    if not assistant.is_configured():
        return fail('The study assistant is not set up on this server.', 503)

    mode = request.POST.get('mode', '')
    if mode not in assistant.MODES:
        return fail('Choose what you want the assistant to do.')

    question = request.POST.get('question', '').strip()
    if len(question) > assistant.MAX_QUESTION_CHARS:
        return fail(f'The question is too long (max {assistant.MAX_QUESTION_CHARS} characters).')
    if mode == 'ask' and not question:
        return fail('Type your question first.')

    upload = request.FILES.get('file')
    if upload is None and mode in assistant.FILE_REQUIRED:
        return fail('Attach a file first (PDF, DOCX, TXT or MD).')

    text, truncated, filename = '', False, ''
    try:
        if upload is not None:
            text, truncated = assistant.extract_text(upload)
            filename = upload.name.replace('\\', '/').split('/')[-1]
        assistant.use_quota(request.user.pk)
    except assistant.AssistantError as exc:
        return fail(exc.message, exc.status)

    try:
        result = assistant.run(mode, text=text, question=question, task_title=task.title)
    except assistant.AssistantError as exc:
        assistant.refund_quota(request.user.pk)
        return fail(exc.message, exc.status)

    content = {key: result[key] for key in ('text', 'quiz', 'keywords') if key in result}
    saved = AssistantResult.objects.create(
        task=task, mode=mode, filename=filename,
        question=question if mode == 'ask' else '',
        content=content, truncated=truncated,
    )
    # Keep the newest results only, so one task cannot grow without limit
    extra = list(task.ai_results.values_list('pk', flat=True)[MAX_SAVED_RESULTS_PER_TASK:])
    if extra:
        AssistantResult.objects.filter(pk__in=extra).delete()

    return JsonResponse({'ok': True, **saved.as_dict()})


@login_required
@require_POST
def task_ai_result_delete(request, pk, result_pk):
    result = get_object_or_404(AssistantResult, pk=result_pk, task__pk=pk,
                               task__subject__owner=request.user)
    result.delete()
    return JsonResponse({'ok': True})
