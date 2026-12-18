"""The Àǹfààní backend: a FastAPI app.

Think of the API as a waiter: the website (customer) asks for something, the
waiter goes to the kitchen (database, AI) and brings back the answer.
Phase 0 has only one thing on the menu: "are you awake?" (/api/health).
"""

from typing import Literal

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.config import settings

app = FastAPI(title="Àǹfààní API", version="0.1.0")

# CORS = the browser's safety rule that stops random websites from calling our
# backend. We tell it: only the Àǹfààní website may call us.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)

# Every route starts with /api (AGENT_BRIEF.md Section 11).
api = APIRouter(prefix="/api")


class HealthResponse(BaseModel):
    """The exact shape of the health answer. FastAPI checks it for us."""

    status: Literal["ok"]


@api.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    """Public. Lets us (and later, hosting services) check the server is running."""
    return HealthResponse(status="ok")


app.include_router(api)
