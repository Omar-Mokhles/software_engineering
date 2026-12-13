from django.contrib import messages
from django.contrib.auth import login as auth_login, update_session_auth_hash
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import PasswordChangeForm, UserCreationForm
from django.shortcuts import render, redirect

from .forms import SettingsForm
from .models import UserSettings


def signup(request):
    if request.method == 'POST':
        form = UserCreationForm(request.POST)
        if form.is_valid():
            user = form.save()
            auth_login(request, user)
            return redirect('planner:home_view')
    else:
        form = UserCreationForm()
    return render(request, 'accounts/signup.html', {'form': form})


@login_required
def settings_view(request):
    """One page, two independent forms: study preferences and password."""
    prefs = UserSettings.for_user(request.user)
    prefs_form = SettingsForm(instance=prefs)
    password_form = PasswordChangeForm(request.user)

    if request.method == 'POST':
        if 'save_preferences' in request.POST:
            prefs_form = SettingsForm(request.POST, instance=prefs)
            if prefs_form.is_valid():
                prefs_form.save()
                messages.success(request, 'Preferences saved.')
                return redirect('accounts:settings')

        elif 'change_password' in request.POST:
            password_form = PasswordChangeForm(request.user, request.POST)
            if password_form.is_valid():
                user = password_form.save()
                update_session_auth_hash(request, user)   # keeps the user logged in
                messages.success(request, 'Password changed.')
                return redirect('accounts:settings')

    return render(request, 'accounts/settings.html', {
        'prefs_form': prefs_form,
        'password_form': password_form,
    })
