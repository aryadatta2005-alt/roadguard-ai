"""FastAPI application entrypoint for RoadGuard AI."""

from contextlib import asynccontextmanager
import logging
from typing import Optional

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse

from app.core.config import Settings, get_settings
from app.core.rate_limit import close_rate_limiter, init_rate_limiter
from app.db.session import init_db

logger = logging.getLogger("roadguard.api")


def _build_lifespan(explicit_settings: Optional[Settings]):
    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        """Ensure local storage directories, DB tables, and shared rate-limit resources are ready."""
        active_settings = explicit_settings or get_settings()
        active_settings.upload_dir.mkdir(parents=True, exist_ok=True)
        active_settings.annotated_dir.mkdir(parents=True, exist_ok=True)
        active_settings.models_dir.mkdir(parents=True, exist_ok=True)
        init_db()
        init_rate_limiter(active_settings)
        try:
            yield
        finally:
            close_rate_limiter()

    return lifespan


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    from app.api.routes import analytics, drive, health, inspections, reports

    active_settings = settings or get_settings()
    is_production = active_settings.is_production
    cors_origins = active_settings.cors_origin_list

    if is_production and (not cors_origins or any("*" in origin for origin in cors_origins)):
        raise ValueError("Wildcard or empty CORS origins are forbidden in production.")

    application = FastAPI(
        title=active_settings.app_name,
        version=active_settings.app_version,
        description="RoadGuard AI — Road Inspection and Damage Intelligence API",
        debug=False,
        docs_url=None if is_production else "/docs",
        redoc_url=None if is_production else "/redoc",
        openapi_url=None if is_production else "/openapi.json",
        lifespan=_build_lifespan(settings),
    )

    if settings is not None:
        application.dependency_overrides[get_settings] = lambda: active_settings

    application.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept"],
    )

    allowed_hosts = active_settings.allowed_host_list
    if allowed_hosts:
        if is_production and any("*" in host for host in allowed_hosts):
            raise ValueError("Wildcard ALLOWED_HOSTS entries are forbidden in production.")
        application.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)

    @application.middleware("http")
    async def add_security_headers(request: Request, call_next):
        """Attach defensive HTTP security headers to every API response."""
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), geolocation=(), microphone=()",
        )
        response.headers.setdefault("X-Permitted-Cross-Domain-Policies", "none")

        path = request.url.path
        if is_production or path not in ("/docs", "/redoc"):
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            )

        if (
            path.startswith(f"{active_settings.api_prefix}/")
            and path != f"{active_settings.api_prefix}/health"
        ):
            response.headers.setdefault("Cache-Control", "no-store")

        if is_production:
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )

        return response

    @application.exception_handler(Exception)
    async def handle_unexpected_exception(
        request: Request, exc: Exception
    ) -> JSONResponse:
        """Mask internal errors and stack traces from API clients."""
        logger.exception(
            "Unhandled API exception on %s %s (%s)",
            request.method,
            request.url.path,
            type(exc).__name__,
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "An unexpected internal server error occurred."},
        )

    application.include_router(health.router, prefix=active_settings.api_prefix)
    application.include_router(inspections.router, prefix=active_settings.api_prefix)
    application.include_router(drive.router, prefix=active_settings.api_prefix)
    application.include_router(analytics.router, prefix=active_settings.api_prefix)
    application.include_router(reports.router, prefix=active_settings.api_prefix)

    @application.get("/", tags=["root"])
    def read_root() -> dict:
        return {
            "service": active_settings.app_name,
            "version": active_settings.app_version,
            "health_endpoint": f"{active_settings.api_prefix}/health",
        }

    return application


app = create_app()
