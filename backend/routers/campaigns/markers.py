"""Import selected local legacy flags as private annotations, never as session facts."""
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...models.hosting import HostReceipt, HostSource, HostState
from ...services.campaigns.hosting import account, check_request, generation, lock_writes, target
from .hosting import Intent
from .stage import read_stage

router = APIRouter(prefix="/{campaign_id}/hosting/markers")


class Markers(Intent):
    revision: int
    module: str = Field(min_length=1,max_length=128)
    digest: str = Field(pattern="^[0-9a-f]{64}$")
    entries: list[str] = Field(min_length=1,max_length=500)


class Flag(BaseModel):
    module: str
    title: str
    digest: str
    entry: str
    name: str
    kind: str


class History(BaseModel):
    actor: str
    campaign_id: str
    generation: str
    revision: int
    markers: list[Flag]


@router.get("",openapi_extra=api_keys.EXCLUDED)
def history(campaign_id:str,response:Response,user:CurrentUser=Depends(get_current_user),db:Session=Depends(get_db))->History:
    response.headers["Cache-Control"]="private, no-store"
    owner=account(db,user,True).id
    target(db,owner,campaign_id,True)
    state=db.get(HostState,campaign_id)
    rows=db.query(HostReceipt).filter_by(actor=owner,campaign_id=campaign_id,action="markers").order_by(HostReceipt.created)
    return History(actor=owner,campaign_id=campaign_id,generation=generation(db),revision=state.revision if state else 0,
                   markers=[m for r in rows for m in r.result["markers"]])


@router.post("",openapi_extra=api_keys.EXCLUDED)
def keep(campaign_id:str,body:Markers,response:Response,user:CurrentUser=Depends(get_current_user),db:Session=Depends(get_db))->int:
    lock_writes(db)
    prior=history(campaign_id,response,user,db)
    receipt, fingerprint=check_request(db,user,body.model_dump(mode="json"),"markers",campaign_id)
    if receipt:
        return len(receipt.result["markers"])
    link=db.get(HostSource,(campaign_id,body.module))
    state=db.get(HostState,campaign_id)
    if not state or not link or link.digest!=body.digest or body.revision!=state.revision:
        raise HTTPException(409,"Recheck module and campaign")
    view=read_stage(campaign_id,response,user,db)
    module=next((m for m in view.modules if m.id==body.module),None)
    if not module:
        raise HTTPException(409,"Original unavailable")
    available={e.id:e for e in module.entries if e.kind in ("场景","事件") and e.name.strip()}
    known={(m.module,m.entry) for m in prior.markers}
    if not set(body.entries)<=available.keys():
        raise HTTPException(409,"Unknown legacy mark")
    new=[Flag(module=body.module,title=module.title,entry=k,digest=body.digest,name=available[k].name,
              kind=available[k].kind).model_dump() for k in dict.fromkeys(body.entries) if (body.module,k) not in known]
    if new:
        state.revision+=1
        db.add(HostReceipt(actor=user.id,request_id=str(body.request_id),action="markers",campaign_id=campaign_id,
                           fingerprint=fingerprint,result=dict(markers=new,request_id=str(body.request_id),
                           revision=state.revision,action="markers",session_id="",record_id=None)))
        db.commit()
    return len(new)
