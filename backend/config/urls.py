from django.http import JsonResponse
from django.urls import path
from django.views.decorators.http import require_safe


from planner.views import corridor_weather, route_analyses, route_options


@require_safe
def health(request):
    return JsonResponse({"status": "ok"})


urlpatterns = [
    path("api/health/", health, name="health"),
    path("api/route-options/", route_options, name="route-options"),
    path("api/route-analyses/", route_analyses, name="route-analyses"),
    path("api/corridor-weather/", corridor_weather, name="corridor-weather"),
]
