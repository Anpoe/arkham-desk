"""An opt-in local endpoint sharing the existing app socket, never an extra listener."""

from ipaddress import ip_address
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...models import ApiKey
from ...services.campaigns.connection import enabled_owners, parse, resolve
from ...services.campaigns.hosting import account, lock_writes
from .core import _accepting_json, check_origin

router = APIRouter()
settings = APIRouter()


def local(request):
    try:
        return (request.client and ip_address(request.client.host).is_loopback
                and (request.url.hostname=="localhost" or ip_address(request.url.hostname).is_loopback)
                and not any(k in request.headers for k in ("forwarded","x-forwarded-for","x-forwarded-host")))
    except ValueError:
        return False


@settings.get("/hosting/local", openapi_extra=api_keys.EXCLUDED)
def status(request: Request, user: CurrentUser = Depends(get_current_user),
           db: Session = Depends(get_db)) -> dict:
    account(db, user, True)
    return dict(enabled=user.id in enabled_owners, available=bool(local(request) and api_keys.keys_enabled()))


@settings.post("/hosting/local", openapi_extra=api_keys.EXCLUDED)
def switch(request: Request, enabled: bool, user: CurrentUser = Depends(get_current_user),
           db: Session = Depends(get_db)) -> bool:
    lock_writes(db)
    account(db, user, True)
    if not local(request) or (enabled and not api_keys.keys_enabled()):
        raise HTTPException(403, "Use the local application")
    if enabled == (user.id in enabled_owners):
        return enabled
    # Invalidate every previously issued credential, including leftovers after restart.
    for row in db.query(ApiKey).filter_by(user_id=user.id):
        if parse(row.permissions):
            db.delete(row)
    db.commit()
    if enabled:
        enabled_owners.add(user.id)
    else:
        enabled_owners.discard(user.id)
    return enabled


class LocalReply(Response):
    async def __call__(self, scope, receive, send):
        from ...mcp_server.server import build_session_manager

        manager = build_session_manager()
        async with manager.run():
            await manager.handle_request(_accepting_json(scope), receive, send)


@router.post("/personal-mcp", include_in_schema=False)
def protocol(request: Request, db: Session = Depends(get_db)):
    if not enabled_owners or not local(request):
        raise HTTPException(404, "Disabled")
    check_origin(request)
    presented = request.headers.get("x-api-key")
    if not presented:
        raise HTTPException(401, "A dedicated key is required")
    principal = api_keys.authenticate(presented, request, check_route=False)
    if not parse(principal.permissions):
        raise HTTPException(403, "A dedicated key is required")
    resolve(db, principal.user_id, principal.id)
    db.rollback()
    from ...mcp_server.server import PRINCIPAL_STATE

    setattr(request.state, PRINCIPAL_STATE, principal)
    return LocalReply()
