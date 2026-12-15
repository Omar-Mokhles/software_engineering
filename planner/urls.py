from django.urls import path
from . import views

app_name = 'planner'

urlpatterns = [
    
    # Main Dashboard 
    path('', views.home_view, name='home_view'),

    # Subject URLs
    path('subjects/', views.subject_list, name='subject_list'),
    path('subjects/new/', views.subject_create, name='subject_create'),
    path('subjects/<int:pk>/', views.subject_detail, name='subject_detail'),  
    path('subjects/<int:pk>/edit/', views.subject_update, name='subject_update'),
    path('subjects/<int:pk>/delete/', views.subject_delete, name='subject_delete'),
    path('subjects/<int:subject_pk>/tasks/new/', views.task_create, name='task_create_in_subject'),
    
    # Task URLs
    path('tasks/', views.task_list, name='task_list'),
    path('tasks/new/', views.task_create, name='task_create'),
    path('tasks/<int:pk>/', views.task_detail, name='task_detail'),
    path('tasks/<int:pk>/edit/', views.task_update, name='task_update'),
    path('tasks/<int:pk>/delete/', views.task_delete, name='task_delete'),
    path('tasks/<int:pk>/status/', views.task_set_status, name='task_set_status'),

    # Task links
    path('tasks/<int:pk>/links/add/', views.task_link_add, name='task_link_add'),
    path('tasks/<int:pk>/links/<int:link_pk>/delete/', views.task_link_delete, name='task_link_delete'),

    # Study assistant
    path('tasks/<int:pk>/assistant/', views.task_assistant, name='task_assistant'),
    path('tasks/<int:pk>/assistant/results/<int:result_pk>/delete/', views.task_ai_result_delete, name='task_ai_result_delete'),
]