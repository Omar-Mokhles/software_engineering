from django import forms

from .models import UserSettings


class SettingsForm(forms.ModelForm):
    class Meta:
        model = UserSettings
        fields = ['focus_minutes', 'week_start']
